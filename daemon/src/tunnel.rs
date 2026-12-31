use once_cell::sync::Lazy;
use regex::Regex;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex as AsyncMutex;
use tracing::{info, warn};

use crate::process_guard::ProcessGuard;
use crate::types::{CloudflareAuthState, TunnelState};
use crate::utils::{get_data_dir, now_ms};

static QUICK_TUNNEL_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)https://[a-z0-9-]+\.trycloudflare\.com\b").unwrap());
static LHR_TUNNEL_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)https://[a-z0-9-]+\.lhr\.life\b").unwrap());
static LOGIN_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?i)https://dash\.cloudflare\.com/(?:argotunnel|login)[^\s"'<>]*"#).unwrap());
static NAMED_TUNNEL_READY_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(Registered tunnel connection|Connection [0-9a-f-]+ registered|INF\s+Registered tunnel connection)")
        .unwrap()
});

pub fn is_valid_lhr_tunnel_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("https://") else {
        return false;
    };
    let Some(sub) = rest.strip_suffix(".lhr.life") else {
        return false;
    };
    !sub.is_empty() && !matches!(sub, "admin" | "www" | "api" | "localhost")
}

fn detect_tunnel_fatal_error(line: &str) -> Option<String> {
    let lower = line.to_ascii_lowercase();
    if lower.contains("status 429") || lower.contains("too many requests") || lower.contains("rate limit") {
        return Some(
            "Cloudflare limitó temporalmente los túneles gratuitos (HTTP 429). Usando túnel de respaldo automático…"
                .to_string(),
        );
    }
    None
}

fn find_ssh_binary() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "ssh.exe" } else { "ssh" };
    if let Ok(path_env) = std::env::var("PATH") {
        let sep = if cfg!(windows) { ';' } else { ':' };
        for dir in path_env.split(sep) {
            let trimmed = dir.trim();
            if trimmed.is_empty() {
                continue;
            }
            let candidate = PathBuf::from(trimmed).join(exe);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    #[cfg(windows)]
    {
        for p in [
            r"C:\Windows\System32\OpenSSH\ssh.exe",
            r"C:\Program Files\Git\usr\bin\ssh.exe",
            r"C:\Program Files (x86)\Git\usr\bin\ssh.exe",
        ] {
            let candidate = PathBuf::from(p);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    #[cfg(not(windows))]
    {
        for p in ["/usr/bin/ssh", "/usr/local/bin/ssh", "/opt/homebrew/bin/ssh"] {
            let candidate = PathBuf::from(p);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    None
}

async fn verify_https_health(public_url: &str, max_wait: Duration) -> bool {
    let client = match reqwest::Client::builder()
        .user_agent("CinemaCord/0.4")
        .timeout(Duration::from_secs(4))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    let health_url = format!("{}/health", public_url.trim_end_matches('/'));
    let deadline = tokio::time::Instant::now() + max_wait;
    while tokio::time::Instant::now() < deadline {
        if let Ok(resp) = client.get(&health_url).send().await {
            if resp.status().is_success() {
                info!("Fallback tunnel edge health verified: {}", health_url);
                return true;
            }
        }
        tokio::time::sleep(Duration::from_millis(450)).await;
    }
    false
}

pub fn is_valid_quick_tunnel_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("https://") else {
        return false;
    };
    let Some(sub) = rest.strip_suffix(".trycloudflare.com") else {
        return false;
    };
    if sub.is_empty() || !sub.contains('-') {
        // Real quick tunnels are always multi-word hyphenated subdomains (e.g. foo-bar-baz-qux.trycloudflare.com).
        // Rejects reserved hosts like api.trycloudflare.com, www.trycloudflare.com, etc.
        return false;
    }
    !matches!(
        sub,
        "api"
            | "www"
            | "update"
            | "argotunnel"
            | "tunnel"
            | "status"
            | "docs"
            | "developers"
            | "dash"
            | "try"
            | "cftunnel"
            | "cloudflared"
    )
}

fn parse_doh_ipv4(body: &str) -> Option<IpAddr> {
    let json = serde_json::from_str::<serde_json::Value>(body).ok()?;
    let status = json.get("Status").and_then(|v| v.as_u64()).unwrap_or(99);
    if status != 0 {
        return None;
    }
    let answers = json.get("Answer").and_then(|v| v.as_array())?;
    for ans in answers {
        let rr_type = ans.get("type").and_then(|v| v.as_u64()).unwrap_or(0);
        if rr_type != 1 {
            continue;
        }
        if let Some(ip_str) = ans.get("data").and_then(|v| v.as_str()) {
            if let Ok(ip) = ip_str.trim().parse::<IpAddr>() {
                if ip.is_ipv4() {
                    return Some(ip);
                }
            }
        }
    }
    None
}

/// Verifies a new trycloudflare quick tunnel via an independent DoH resolver (`dns.google`) first
/// (so we never poison `1.1.1.1` or the OS DNS cache with a premature NXDOMAIN),
/// then checks `/health` by pinning the resolved IPv4 with full TLS SNI before returning `true`.
async fn wait_for_tunnel_ready(public_url: &str, max_wait: Duration) -> bool {
    let host = public_url
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .trim();
    if host.is_empty() {
        return false;
    }

    let client = match reqwest::Client::builder()
        .user_agent("CinemaCord/0.4")
        .timeout(Duration::from_secs(3))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };

    // Initial grace period after QUIC registration so Cloudflare's authoritative DNS
    // publishes the subdomain before our first recursive lookup (SOA negative TTL is 60s!).
    tokio::time::sleep(Duration::from_millis(2000)).await;

    let deadline = tokio::time::Instant::now() + max_wait;
    let google_doh_url = format!("https://dns.google/resolve?name={}&type=A", host);
    let cf_doh_url = format!("https://1.1.1.1/dns-query?name={}&type=A", host);
    let mut resolved_ip: Option<IpAddr> = None;
    let mut google_failures: u32 = 0;

    while tokio::time::Instant::now() < deadline {
        let use_cf_fallback = google_failures >= 2;
        let query_url = if use_cf_fallback {
            &cf_doh_url
        } else {
            &google_doh_url
        };
        let mut req = client.get(query_url);
        if use_cf_fallback {
            req = req.header("accept", "application/dns-json");
        }

        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(body) = resp.text().await {
                    if let Some(ip) = parse_doh_ipv4(&body) {
                        resolved_ip = Some(ip);
                        break;
                    }
                }
                if !use_cf_fallback {
                    google_failures = 0;
                }
            }
            _ => {
                if !use_cf_fallback {
                    google_failures += 1;
                }
            }
        }

        let delay_ms = if use_cf_fallback { 2000 } else { 1500 };
        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
    }

    let Some(ip) = resolved_ip else {
        warn!("DoH did not resolve {} within {:?}", host, max_wait);
        return false;
    };

    let health_client = reqwest::Client::builder()
        .user_agent("CinemaCord/0.4")
        .timeout(Duration::from_secs(3))
        .resolve(host, SocketAddr::new(ip, 443))
        .build()
        .unwrap_or(client);

    let health_url = format!("{}/health", public_url.trim_end_matches('/'));
    while tokio::time::Instant::now() < deadline {
        if let Ok(resp) = health_client.get(&health_url).send().await {
            if resp.status().is_success() {
                info!("Tunnel edge health verified via {}: {}", ip, health_url);
                return true;
            }
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }

    warn!(
        "Tunnel DNS resolved to {} but /health did not respond 2xx within {:?}: {}",
        ip, max_wait, health_url
    );
    false
}

#[derive(Default)]
struct LoginState {
    child: Option<Child>,
    login_url: Option<String>,
    started_at_ms: u64,
    error: Option<String>,
}

#[derive(Default)]
struct NamedConfig {
    tunnel_name: String,
    hostname: String,
}

pub struct TunnelManager {
    guard: Arc<ProcessGuard>,
    http: reqwest::Client,
    state: Arc<Mutex<TunnelState>>,
    child: AsyncMutex<Option<Child>>,
    start_lock: AsyncMutex<()>,
    generation: Arc<Mutex<u64>>,
    named_cfg: Mutex<NamedConfig>,
    login: AsyncMutex<LoginState>,
}

impl TunnelManager {
    pub fn new(guard: Arc<ProcessGuard>) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("CinemaCord/0.4")
            .timeout(Duration::from_secs(60))
            .build()
            .expect("tunnel reqwest client");
        let installed = Self::find_cloudflared_binary().is_some();
        Self {
            guard,
            http,
            state: Arc::new(Mutex::new(TunnelState {
                binary_installed: installed,
                ..Default::default()
            })),
            child: AsyncMutex::new(None),
            start_lock: AsyncMutex::new(()),
            generation: Arc::new(Mutex::new(0)),
            named_cfg: Mutex::new(NamedConfig::default()),
            login: AsyncMutex::new(LoginState::default()),
        }
    }

    pub fn cloudflared_binary_path() -> PathBuf {
        let exe = if cfg!(windows) {
            "cloudflared.exe"
        } else {
            "cloudflared"
        };
        get_data_dir().join("bin").join(exe)
    }

    pub fn find_cloudflared_binary() -> Option<PathBuf> {
        let exe = if cfg!(windows) {
            "cloudflared.exe"
        } else {
            "cloudflared"
        };
        let local = Self::cloudflared_binary_path();
        if local.exists() {
            return Some(local);
        }

        // Reuse DiscordP2P or ScreenShareEnhanced cloudflared if present
        let mut bases: Vec<PathBuf> = Vec::new();
        #[cfg(windows)]
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
            bases.push(PathBuf::from(local_app));
        }
        #[cfg(target_os = "macos")]
        if let Some(home) = std::env::var_os("HOME") {
            bases.push(PathBuf::from(home).join("Library").join("Application Support"));
        }
        #[cfg(target_os = "linux")]
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
            bases.push(PathBuf::from(xdg));
        } else if let Some(home) = std::env::var_os("HOME") {
            bases.push(PathBuf::from(home).join(".local").join("share"));
        }
        if let Some(parent) = get_data_dir().parent() {
            bases.push(parent.to_path_buf());
        }
        for base in bases {
            for sibling_app in ["DiscordP2P", "ScreenShareEnhanced"] {
                let candidate = base.join(sibling_app).join("bin").join(exe);
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }

        // Also check system PATH
        if let Ok(path_env) = std::env::var("PATH") {
            let sep = if cfg!(windows) { ';' } else { ':' };
            for dir in path_env.split(sep) {
                let trimmed = dir.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let candidate = PathBuf::from(trimmed).join(exe);
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }

        None
    }

    fn download_url() -> String {
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "amd64"
        };
        if cfg!(windows) {
            format!(
                "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-{}.exe",
                arch
            )
        } else if cfg!(target_os = "macos") {
            format!(
                "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-{}.tgz",
                arch
            )
        } else {
            format!(
                "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-{}",
                arch
            )
        }
    }

    pub async fn ensure_installed(&self) -> Result<PathBuf, String> {
        if let Some(existing) = Self::find_cloudflared_binary() {
            if let Ok(mut s) = self.state.lock() {
                s.binary_installed = true;
            }
            return Ok(existing);
        }
        let dest = Self::cloudflared_binary_path();
        if let Some(p) = dest.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        let url = Self::download_url();
        info!("Downloading cloudflared from {}", url);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar cloudflared: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} descargando cloudflared", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo cloudflared: {}", e))?;

        if cfg!(target_os = "macos") {
            let tgz = dest.with_extension("tgz");
            tokio::fs::write(&tgz, &bytes)
                .await
                .map_err(|e| e.to_string())?;
            let dir = dest.parent().unwrap().to_path_buf();
            let mut cmd = Command::new("tar");
            cmd.args(["-xzf", &tgz.to_string_lossy(), "-C", &dir.to_string_lossy()]);
            ProcessGuard::prepare_command(&mut cmd);
            let status = cmd.status().await.map_err(|e| e.to_string())?;
            let _ = tokio::fs::remove_file(&tgz).await;
            if !status.success() || !dest.exists() {
                return Err("No se pudo extraer cloudflared .tgz en macOS.".to_string());
            }
        } else {
            let tmp = dest.with_extension("tmp");
            tokio::fs::write(&tmp, &bytes)
                .await
                .map_err(|e| e.to_string())?;
            let _ = tokio::fs::remove_file(&dest).await;
            tokio::fs::rename(&tmp, &dest)
                .await
                .map_err(|e| e.to_string())?;
        }

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dest, std::fs::Permissions::from_mode(0o755));
        }

        if let Ok(mut s) = self.state.lock() {
            s.binary_installed = true;
        }
        Ok(dest)
    }

    pub fn cert_path() -> PathBuf {
        let home = directories::BaseDirs::new()
            .map(|d| d.home_dir().to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."));
        home.join(".cloudflared").join("cert.pem")
    }

    pub fn is_logged_in() -> bool {
        Self::cert_path().exists()
    }

    pub fn set_named_config(&self, tunnel_name: &str, hostname: &str) {
        if let Ok(mut cfg) = self.named_cfg.lock() {
            cfg.tunnel_name = tunnel_name.trim().to_string();
            cfg.hostname = hostname
                .trim()
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .trim_end_matches('/')
                .to_string();
        }
    }

    pub fn is_using_named_tunnel(&self) -> bool {
        let (named_tunnel, named_host) = self
            .named_cfg
            .lock()
            .map(|c| (c.tunnel_name.clone(), c.hostname.clone()))
            .unwrap_or_default();
        Self::is_logged_in() && !named_tunnel.is_empty() && !named_host.is_empty()
    }

    pub async fn read_auth_state(&self) -> CloudflareAuthState {
        let installed = Self::find_cloudflared_binary().is_some();
        if Self::is_logged_in() {
            let mut l = self.login.lock().await;
            l.error = None;
            return CloudflareAuthState {
                installed,
                logged_in: true,
                cert_path: Some(Self::cert_path().to_string_lossy().into_owned()),
                pending: false,
                login_url: None,
                error: None,
            };
        }
        let mut l = self.login.lock().await;
        if l.child.is_some() && now_ms().saturating_sub(l.started_at_ms) > 6 * 60_000 {
            if let Some(mut c) = l.child.take() {
                let _ = c.kill().await;
            }
            l.error = Some("La autorización de Cloudflare caducó. Inténtalo de nuevo.".to_string());
        }
        CloudflareAuthState {
            installed,
            logged_in: false,
            cert_path: None,
            pending: l.child.is_some(),
            login_url: l.login_url.clone(),
            error: l.error.clone(),
        }
    }

    pub async fn start_login_flow(&self) -> serde_json::Value {
        if Self::is_logged_in() {
            return serde_json::json!({ "ok": true, "alreadyLoggedIn": true, "loginUrl": null });
        }
        let bin = match self.ensure_installed().await {
            Ok(b) => b,
            Err(e) => return serde_json::json!({ "ok": false, "error": e }),
        };

        let mut l = self.login.lock().await;
        if l.child.is_some() {
            return serde_json::json!({ "ok": true, "loginUrl": l.login_url });
        }

        let mut cmd = Command::new(&bin);
        cmd.args(["tunnel", "login"])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        ProcessGuard::prepare_command(&mut cmd);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return serde_json::json!({ "ok": false, "error": e.to_string() }),
        };
        self.guard.assign_tokio_child(&child);

        let stderr = child.stderr.take();
        let stdout = child.stdout.take();
        l.child = Some(child);
        l.started_at_ms = now_ms();
        l.login_url = None;
        l.error = None;
        drop(l);

        // Wait up to 8s to capture the Cloudflare login URL from stderr/stdout
        let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(4);
        if let Some(err_stream) = stderr {
            let tx2 = tx.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(err_stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if let Some(m) = LOGIN_URL_RE.find(&line) {
                        let _ = tx2.send(m.as_str().to_string()).await;
                    }
                }
            });
        }
        if let Some(out_stream) = stdout {
            tokio::spawn(async move {
                let mut reader = BufReader::new(out_stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if let Some(m) = LOGIN_URL_RE.find(&line) {
                        let _ = tx.send(m.as_str().to_string()).await;
                    }
                }
            });
        }

        let url = tokio::time::timeout(Duration::from_secs(8), rx.recv())
            .await
            .ok()
            .flatten();
        if let Some(u) = &url {
            let mut l = self.login.lock().await;
            l.login_url = Some(u.clone());
        }
        serde_json::json!({ "ok": true, "loginUrl": url })
    }

    pub fn get_state(&self) -> TunnelState {
        self.state.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// Starts (or reuses) a Quick Tunnel in the background with gentle retry backoff
    /// so the next playback begins instantly with an already-verified URL.
    pub fn ensure_prewarmed(self: &Arc<Self>, local_media_port: u16) {
        if self.is_using_named_tunnel() {
            return;
        }
        let cur = self.get_state();
        if (cur.running && cur.public_url.is_some()) || cur.status == "starting" {
            return;
        }
        let target_gen = *self.generation.lock().unwrap();
        if let Ok(mut s) = self.state.lock() {
            s.status = "starting".to_string();
            s.error = None;
            s.mode = Some("quick".to_string());
        }
        let mgr = self.clone();
        tokio::spawn(async move {
            let backoffs = [0u64];
            let mut last_cf_err = String::new();
            for (attempt, delay_s) in backoffs.into_iter().enumerate() {
                if delay_s > 0 {
                    tokio::time::sleep(Duration::from_secs(delay_s)).await;
                }
                if *mgr.generation.lock().unwrap() != target_gen {
                    return;
                }
                let _lock = mgr.start_lock.lock().await;
                if *mgr.generation.lock().unwrap() != target_gen {
                    return;
                }
                let st = mgr.get_state();
                if st.running && st.public_url.is_some() {
                    return;
                }
                let out = mgr.start_tunnel_locked(local_media_port, target_gen).await;
                if out.running && out.public_url.is_some() {
                    return;
                }
                last_cf_err = out.error.clone().unwrap_or_default();
                warn!(
                    "Warm tunnel attempt {}/{} failed: {:?}",
                    attempt + 1,
                    backoffs.len(),
                    out.error
                );
            }
            if *mgr.generation.lock().unwrap() != target_gen {
                return;
            }
            let _lock = mgr.start_lock.lock().await;
            if *mgr.generation.lock().unwrap() != target_gen {
                return;
            }
            let st = mgr.get_state();
            if st.running && st.public_url.is_some() {
                return;
            }
            info!("[localhost.run] Cloudflare tunnel unavailable; starting fallback SSH tunnel");
            let fb = mgr.start_localhost_run_locked(local_media_port, target_gen).await;
            if !fb.running && *mgr.generation.lock().unwrap() == target_gen {
                warn!("[localhost.run] Fallback SSH tunnel failed: {:?}", fb.error);
                let fb_err = fb.error.unwrap_or_default();
                let msg = if last_cf_err.is_empty() {
                    fb_err
                } else {
                    format!("{} | Respaldo localhost.run falló: {}", last_cf_err, fb_err)
                };
                if let Ok(mut s) = mgr.state.lock() {
                    if !s.running {
                        s.status = "error".to_string();
                        s.error = Some(msg);
                    }
                }
            }
        });
    }

    /// Destroys the currently used tunnel immediately (privacy: rotates public URL)
    /// and pre-warms a fresh verified Quick Tunnel in the background for the next session.
    pub fn rotate_in_background(self: &Arc<Self>, local_media_port: u16) {
        if self.is_using_named_tunnel() {
            let mgr = self.clone();
            tokio::spawn(async move {
                mgr.stop_tunnel().await;
            });
            return;
        }
        let had_tunnel = {
            let s = self.get_state();
            s.running || s.status == "starting" || s.public_url.is_some()
        };
        if !had_tunnel {
            return;
        }
        let my_gen = {
            let mut g = self.generation.lock().unwrap();
            *g += 1;
            *g
        };
        if let Ok(mut s) = self.state.lock() {
            s.running = false;
            s.public_url = None;
            s.status = "starting".to_string();
            s.error = None;
            s.mode = Some("quick".to_string());
        }
        let mgr = self.clone();
        tokio::spawn(async move {
            let backoffs = [0u64];
            let mut last_cf_err = String::new();
            for (attempt, delay_s) in backoffs.into_iter().enumerate() {
                if delay_s > 0 {
                    tokio::time::sleep(Duration::from_secs(delay_s)).await;
                }
                if *mgr.generation.lock().unwrap() != my_gen {
                    return;
                }
                let _lock = mgr.start_lock.lock().await;
                if *mgr.generation.lock().unwrap() != my_gen {
                    return;
                }
                if attempt == 0 {
                    info!("Rotating used Quick Tunnel in background for privacy & warm next start");
                    mgr.stop_child_only().await;
                }
                let out = mgr.start_tunnel_locked(local_media_port, my_gen).await;
                if out.running && out.public_url.is_some() {
                    return;
                }
                last_cf_err = out.error.clone().unwrap_or_default();
                warn!(
                    "Rotated warm tunnel attempt {}/{} failed: {:?}",
                    attempt + 1,
                    backoffs.len(),
                    out.error
                );
            }
            if *mgr.generation.lock().unwrap() != my_gen {
                return;
            }
            let _lock = mgr.start_lock.lock().await;
            if *mgr.generation.lock().unwrap() != my_gen {
                return;
            }
            let st = mgr.get_state();
            if st.running && st.public_url.is_some() {
                return;
            }
            info!("[localhost.run] Rotated Cloudflare tunnel unavailable; starting fallback SSH tunnel");
            let fb = mgr.start_localhost_run_locked(local_media_port, my_gen).await;
            if !fb.running && *mgr.generation.lock().unwrap() == my_gen {
                warn!("[localhost.run] Rotated fallback SSH tunnel failed: {:?}", fb.error);
                let fb_err = fb.error.unwrap_or_default();
                let msg = if last_cf_err.is_empty() {
                    fb_err
                } else {
                    format!("{} | Respaldo localhost.run falló: {}", last_cf_err, fb_err)
                };
                if let Ok(mut s) = mgr.state.lock() {
                    if !s.running {
                        s.status = "error".to_string();
                        s.error = Some(msg);
                    }
                }
            }
        });
    }

    pub async fn start_tunnel(&self, local_media_port: u16) -> TunnelState {
        let _guard_lock = self.start_lock.lock().await;
        {
            let s = self.get_state();
            if s.running && s.public_url.is_some() {
                return s;
            }
        }
        let gen = {
            let mut g = self.generation.lock().unwrap();
            *g += 1;
            *g
        };
        let st = self.start_tunnel_locked(local_media_port, gen).await;
        if st.running && st.public_url.is_some() {
            return st;
        }
        if !self.is_using_named_tunnel() && *self.generation.lock().unwrap() == gen {
            info!("Cloudflare Quick Tunnel failed ({:?}); trying localhost.run SSH fallback", st.error);
            let fb = self.start_localhost_run_locked(local_media_port, gen).await;
            if fb.running && fb.public_url.is_some() {
                return fb;
            }
            let combined = match (&st.error, &fb.error) {
                (Some(cf), Some(lh)) => format!("{} | Respaldo localhost.run falló: {}", cf, lh),
                (Some(cf), None) => cf.clone(),
                (None, Some(lh)) => lh.clone(),
                (None, None) => "No se pudo iniciar ningún túnel público.".to_string(),
            };
            let out = TunnelState {
                running: false,
                public_url: None,
                status: "error".to_string(),
                error: Some(combined),
                binary_installed: st.binary_installed,
                mode: Some("quick".to_string()),
            };
            if let Ok(mut s) = self.state.lock() {
                *s = out.clone();
            }
            return out;
        }
        st
    }

    async fn start_tunnel_locked(&self, local_media_port: u16, gen: u64) -> TunnelState {
        let bin = match self.ensure_installed().await {
            Ok(b) => b,
            Err(e) => {
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some(e),
                    binary_installed: false,
                    mode: Some("quick".to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                return st;
            }
        };

        self.stop_child_only().await;

        let (named_tunnel, named_host) = self
            .named_cfg
            .lock()
            .map(|c| (c.tunnel_name.clone(), c.hostname.clone()))
            .unwrap_or_default();

        let use_named = Self::is_logged_in() && !named_tunnel.is_empty() && !named_host.is_empty();
        let mode = if use_named { "named" } else { "quick" };

        if let Ok(mut s) = self.state.lock() {
            s.running = false;
            s.public_url = None;
            s.status = "starting".to_string();
            s.error = None;
            s.binary_installed = true;
            s.mode = Some(mode.to_string());
        }

        let origin = format!("http://127.0.0.1:{}", local_media_port);
        let args: Vec<String> = if use_named {
            // Ensure tunnel exists & DNS route is created (idempotent)
            let mut c1 = Command::new(&bin);
            c1.args(["tunnel", "create", &named_tunnel])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            ProcessGuard::prepare_command(&mut c1);
            let _ = tokio::time::timeout(Duration::from_secs(10), c1.status()).await;

            let mut c2 = Command::new(&bin);
            c2.args(["tunnel", "route", "dns", "--overwrite-dns", &named_tunnel, &named_host])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            ProcessGuard::prepare_command(&mut c2);
            let _ = tokio::time::timeout(Duration::from_secs(10), c2.status()).await;

            vec![
                "tunnel".into(),
                "--no-autoupdate".into(),
                "--url".into(),
                origin,
                "run".into(),
                named_tunnel.clone(),
            ]
        } else {
            vec![
                "tunnel".into(),
                "--no-autoupdate".into(),
                "--url".into(),
                origin,
            ]
        };

        let mut cmd = Command::new(&bin);
        cmd.args(&args)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        ProcessGuard::prepare_command(&mut cmd);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some(format!("No se pudo arrancar cloudflared: {}", e)),
                    binary_installed: true,
                    mode: Some(mode.to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                return st;
            }
        };
        self.guard.assign_tokio_child(&child);

        let stderr = child.stderr.take();
        let stdout = child.stdout.take();
        *self.child.lock().await = Some(child);

        let (url_tx, url_rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
        let url_tx = Arc::new(Mutex::new(Some(url_tx)));
        let (conn_tx, conn_rx) = tokio::sync::oneshot::channel::<()>();
        let conn_tx = Arc::new(Mutex::new(Some(conn_tx)));

        for (idx, stream_opt) in [
            stderr.map(|s| Box::new(BufReader::new(s)) as Box<dyn tokio::io::AsyncBufRead + Unpin + Send>),
            stdout.map(|s| Box::new(BufReader::new(s)) as Box<dyn tokio::io::AsyncBufRead + Unpin + Send>),
        ]
        .into_iter()
        .enumerate()
        {
            if let Some(reader) = stream_opt {
                let tx_clone = url_tx.clone();
                let conn_clone = conn_tx.clone();
                let state_watch = self.state.clone();
                let gen_watch = self.generation.clone();
                let named_host_for_task = named_host.clone();
                let is_stderr = idx == 0;
                tokio::spawn(async move {
                    let mut lines = reader.lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        let lower = line.to_ascii_lowercase();
                        if lower.contains("err ") || lower.contains("error") || lower.contains("failed") {
                            warn!("[cloudflared] {}", line);
                        }
                        if !use_named {
                            if let Some(fatal_msg) = detect_tunnel_fatal_error(&line) {
                                warn!("[cloudflared] Fatal tunnel error detected: {}", fatal_msg);
                                if let Ok(mut guard) = tx_clone.lock() {
                                    if let Some(tx) = guard.take() {
                                        let _ = tx.send(Err(fatal_msg));
                                    }
                                }
                                continue;
                            }
                        }
                        if lower.contains("registered tunnel connection") || NAMED_TUNNEL_READY_RE.is_match(&line) {
                            if let Ok(mut guard) = conn_clone.lock() {
                                if let Some(tx) = guard.take() {
                                    let _ = tx.send(());
                                }
                            }
                            if use_named {
                                if let Ok(mut guard) = tx_clone.lock() {
                                    if let Some(tx) = guard.take() {
                                        let _ = tx.send(Ok(format!("https://{}", named_host_for_task)));
                                    }
                                }
                            }
                        }
                        if !use_named {
                            for m in QUICK_TUNNEL_URL_RE.find_iter(&line) {
                                let candidate = m.as_str();
                                if !is_valid_quick_tunnel_url(candidate) {
                                    warn!("[cloudflared] Ignoring reserved/non-tunnel URL: {}", candidate);
                                    continue;
                                }
                                if let Ok(mut guard) = tx_clone.lock() {
                                    if let Some(tx) = guard.take() {
                                        let _ = tx.send(Ok(candidate.to_string()));
                                    }
                                }
                            }
                        }
                    }
                    // If the active cloudflared process exits unexpectedly, invalidate state
                    // so room creation never hands out a dead tunnel URL.
                    if is_stderr && *gen_watch.lock().unwrap() == gen {
                        if let Ok(mut s) = state_watch.lock() {
                            if s.running && s.public_url.is_some() {
                                warn!("[cloudflared] Tunnel exited unexpectedly; clearing URL");
                                s.running = false;
                                s.public_url = None;
                                s.status = "stopped".to_string();
                            }
                        }
                    }
                });
            }
        }

        let res = tokio::time::timeout(Duration::from_secs(24), url_rx).await;
        if *self.generation.lock().unwrap() != gen {
            return self.get_state();
        }

        match res {
            Ok(Ok(Ok(public_url))) => {
                if !use_named {
                    // Wait briefly for cloudflared edge QUIC registration + DoH propagation
                    // so Discord and browsers never cache a premature NXDOMAIN error.
                    let _ = tokio::time::timeout(Duration::from_secs(5), conn_rx).await;
                    if *self.generation.lock().unwrap() != gen {
                        return self.get_state();
                    }
                    let ready = wait_for_tunnel_ready(&public_url, Duration::from_secs(75)).await;
                    if *self.generation.lock().unwrap() != gen {
                        return self.get_state();
                    }
                    if !ready {
                        warn!(
                            "Quick tunnel {} did not verify via DoH/health within 75s; discarding so retry gets a fresh tunnel",
                            public_url
                        );
                        self.stop_child_only().await;
                        let st = TunnelState {
                            running: false,
                            public_url: None,
                            status: "error".to_string(),
                            error: Some("El túnel Cloudflare no completó la verificación DNS/health a tiempo; reintentando…".to_string()),
                            binary_installed: true,
                            mode: Some(mode.to_string()),
                        };
                        if let Ok(mut s) = self.state.lock() {
                            *s = st.clone();
                        }
                        return st;
                    }
                }
                info!("Cloudflare Tunnel ready ({}, verified=true): {}", mode, public_url);
                let st = TunnelState {
                    running: true,
                    public_url: Some(public_url),
                    status: "running".to_string(),
                    error: None,
                    binary_installed: true,
                    mode: Some(mode.to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                st
            }
            Ok(Ok(Err(msg))) => {
                warn!("Cloudflare Tunnel aborted early: {}", msg);
                self.stop_child_only().await;
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some(msg),
                    binary_installed: true,
                    mode: Some(mode.to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                st
            }
            _ => {
                warn!("Cloudflare Tunnel timed out waiting for public URL");
                self.stop_child_only().await;
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some("Tiempo de espera agotado iniciando el túnel de Cloudflare.".to_string()),
                    binary_installed: true,
                    mode: Some(mode.to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                st
            }
        }
    }

    async fn start_localhost_run_locked(&self, local_media_port: u16, gen: u64) -> TunnelState {
        self.stop_child_only().await;

        let ssh_bin = match find_ssh_binary() {
            Some(b) => {
                info!("[localhost.run] Using ssh binary: {:?}", b);
                b
            }
            None => {
                warn!("[localhost.run] No SSH binary found (OpenSSH / Git SSH)");
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some("No se encontró cliente SSH (OpenSSH o Git SSH) para el túnel de respaldo.".to_string()),
                    binary_installed: self.get_state().binary_installed,
                    mode: Some("localhost.run".to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                return st;
            }
        };

        if let Ok(mut s) = self.state.lock() {
            s.running = false;
            s.public_url = None;
            s.status = "starting".to_string();
            s.error = None;
            s.mode = Some("localhost.run".to_string());
        }

        let known_hosts = if cfg!(windows) { "NUL" } else { "/dev/null" };
        let forward = format!("80:127.0.0.1:{local_media_port}");
        let mut cmd = Command::new(&ssh_bin);
        cmd.args([
            "-T",
            "-o", "StrictHostKeyChecking=no",
            "-o", &format!("UserKnownHostsFile={known_hosts}"),
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            "-o", "ExitOnForwardFailure=yes",
            "-o", "ConnectTimeout=10",
            "-R", &forward,
            "nokey@localhost.run",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
        ProcessGuard::prepare_command(&mut cmd);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some(format!("No se pudo arrancar ssh para localhost.run: {}", e)),
                    binary_installed: self.get_state().binary_installed,
                    mode: Some("localhost.run".to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                return st;
            }
        };
        self.guard.assign_tokio_child(&child);

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        *self.child.lock().await = Some(child);

        let (url_tx, url_rx) = tokio::sync::oneshot::channel::<String>();
        let url_tx = Arc::new(Mutex::new(Some(url_tx)));

        for (idx, stream_opt) in [
            stdout.map(|s| Box::new(BufReader::new(s)) as Box<dyn tokio::io::AsyncBufRead + Unpin + Send>),
            stderr.map(|s| Box::new(BufReader::new(s)) as Box<dyn tokio::io::AsyncBufRead + Unpin + Send>),
        ]
        .into_iter()
        .enumerate()
        {
            if let Some(reader) = stream_opt {
                let tx_clone = url_tx.clone();
                let state_watch = self.state.clone();
                let gen_watch = self.generation.clone();
                let is_stdout = idx == 0;
                tokio::spawn(async move {
                    let mut lines = reader.lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        for m in LHR_TUNNEL_URL_RE.find_iter(&line) {
                            let candidate = m.as_str();
                            if !is_valid_lhr_tunnel_url(candidate) {
                                continue;
                            }
                            if let Ok(mut guard) = tx_clone.lock() {
                                if let Some(tx) = guard.take() {
                                    let _ = tx.send(candidate.to_string());
                                }
                            }
                        }
                    }
                    if is_stdout && *gen_watch.lock().unwrap() == gen {
                        if let Ok(mut s) = state_watch.lock() {
                            if s.running && s.public_url.is_some() {
                                warn!("[localhost.run] Fallback SSH tunnel exited unexpectedly; clearing URL");
                                s.running = false;
                                s.public_url = None;
                                s.status = "stopped".to_string();
                            }
                        }
                    }
                });
            }
        }

        match tokio::time::timeout(Duration::from_secs(18), url_rx).await {
            Ok(Ok(public_url)) => {
                if *self.generation.lock().unwrap() != gen {
                    return self.get_state();
                }
                let ok = verify_https_health(&public_url, Duration::from_secs(12)).await;
                if *self.generation.lock().unwrap() != gen {
                    return self.get_state();
                }
                if !ok {
                    warn!("[localhost.run] Health probe failed for {}; stopping", public_url);
                    self.stop_child_only().await;
                    let st = TunnelState {
                        running: false,
                        public_url: None,
                        status: "error".to_string(),
                        error: Some("El túnel de respaldo localhost.run no respondió a /health.".to_string()),
                        binary_installed: self.get_state().binary_installed,
                        mode: Some("localhost.run".to_string()),
                    };
                    if let Ok(mut s) = self.state.lock() {
                        *s = st.clone();
                    }
                    return st;
                }
                info!("Fallback SSH tunnel ready via localhost.run (verified=true): {}", public_url);
                let st = TunnelState {
                    running: true,
                    public_url: Some(public_url),
                    status: "running".to_string(),
                    error: None,
                    binary_installed: self.get_state().binary_installed,
                    mode: Some("localhost.run".to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                st
            }
            _ => {
                self.stop_child_only().await;
                let st = TunnelState {
                    running: false,
                    public_url: None,
                    status: "error".to_string(),
                    error: Some("Tiempo de espera agotado conectando a localhost.run.".to_string()),
                    binary_installed: self.get_state().binary_installed,
                    mode: Some("localhost.run".to_string()),
                };
                if let Ok(mut s) = self.state.lock() {
                    *s = st.clone();
                }
                st
            }
        }
    }

    async fn stop_child_only(&self) {
        if let Some(mut c) = self.child.lock().await.take() {
            if let Some(pid) = c.id() {
                ProcessGuard::force_kill_pid(pid);
            }
            let _ = c.kill().await;
        }
    }

    pub async fn stop_tunnel(&self) {
        {
            let mut g = self.generation.lock().unwrap();
            *g += 1;
        }
        self.stop_child_only().await;
        if let Ok(mut s) = self.state.lock() {
            s.running = false;
            s.public_url = None;
            s.status = "stopped".to_string();
            s.error = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_api_and_reserved_trycloudflare_subdomains() {
        assert!(!is_valid_quick_tunnel_url("https://api.trycloudflare.com"));
        assert!(!is_valid_quick_tunnel_url("https://API.trycloudflare.com"));
        assert!(!is_valid_quick_tunnel_url("https://www.trycloudflare.com"));
        assert!(!is_valid_quick_tunnel_url("https://try.trycloudflare.com"));
        assert!(!is_valid_quick_tunnel_url("https://tunnel.trycloudflare.com"));
        assert!(is_valid_quick_tunnel_url("https://demand-gcc-happens-sat.trycloudflare.com"));
        assert!(is_valid_quick_tunnel_url("https://a-b-c.trycloudflare.com"));
    }

    #[test]
    fn extracts_real_tunnel_url_even_after_api_url_on_same_line() {
        let line = "err posting to https://api.trycloudflare.com/tunnel; assigned https://happy-gold-stream-test.trycloudflare.com";
        let found = QUICK_TUNNEL_URL_RE
            .find_iter(line)
            .map(|m| m.as_str())
            .find(|u| is_valid_quick_tunnel_url(u));
        assert_eq!(found, Some("https://happy-gold-stream-test.trycloudflare.com"));
    }

    #[test]
    fn parses_doh_ipv4_answer_and_rejects_nxdomain() {
        let ok_json = r#"{"Status":0,"Answer":[{"name":"a-b.trycloudflare.com.","type":1,"TTL":300,"data":"104.16.230.132"}]}"#;
        assert_eq!(parse_doh_ipv4(ok_json), Some("104.16.230.132".parse().unwrap()));

        let nxdomain = r#"{"Status":3,"Authority":[{"name":"trycloudflare.com.","type":6}]}"#;
        assert_eq!(parse_doh_ipv4(nxdomain), None);

        let no_a = r#"{"Status":0,"Answer":[{"name":"a-b.trycloudflare.com.","type":5,"data":"target.example."}]}"#;
        assert_eq!(parse_doh_ipv4(no_a), None);
    }

    #[test]
    fn validates_lhr_tunnel_urls_and_detects_429() {
        assert!(!is_valid_lhr_tunnel_url("https://admin.lhr.life"));
        assert!(!is_valid_lhr_tunnel_url("https://www.lhr.life"));
        assert!(!is_valid_lhr_tunnel_url("https://api.lhr.life"));
        assert!(is_valid_lhr_tunnel_url("https://abc123def.lhr.life"));

        assert!(detect_tunnel_fatal_error("ERR error status 429 Too Many Requests").is_some());
        assert!(detect_tunnel_fatal_error("rate limit exceeded").is_some());
        assert!(detect_tunnel_fatal_error("Registered tunnel connection").is_none());
    }
}
