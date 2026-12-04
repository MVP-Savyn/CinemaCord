use once_cell::sync::Lazy;
use regex::Regex;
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
static LOGIN_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?i)https://dash\.cloudflare\.com/(?:argotunnel|login)[^\s"'<>]*"#).unwrap());
static NAMED_TUNNEL_READY_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(Registered tunnel connection|Connection [0-9a-f-]+ registered|INF\s+Registered tunnel connection)")
        .unwrap()
});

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
    state: Mutex<TunnelState>,
    child: AsyncMutex<Option<Child>>,
    start_lock: AsyncMutex<()>,
    generation: Mutex<u64>,
    named_cfg: Mutex<NamedConfig>,
    login: AsyncMutex<LoginState>,
}

impl TunnelManager {
    pub fn new(guard: Arc<ProcessGuard>) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("CinemaCord/0.3")
            .timeout(Duration::from_secs(60))
            .build()
            .expect("tunnel reqwest client");
        let installed = Self::find_cloudflared_binary().is_some();
        Self {
            guard,
            http,
            state: Mutex::new(TunnelState {
                binary_installed: installed,
                ..Default::default()
            }),
            child: AsyncMutex::new(None),
            start_lock: AsyncMutex::new(()),
            generation: Mutex::new(0),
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
        let local = Self::cloudflared_binary_path();
        if local.exists() {
            return Some(local);
        }
        // Reuse DiscordP2P's cloudflared if present
        if let Some(parent) = get_data_dir().parent() {
            let exe = if cfg!(windows) {
                "cloudflared.exe"
            } else {
                "cloudflared"
            };
            let sibling = parent.join("DiscordP2P").join("bin").join(exe);
            if sibling.exists() {
                return Some(sibling);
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
        self.state
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    pub async fn start_tunnel(&self, local_media_port: u16) -> TunnelState {
        let _guard_lock = self.start_lock.lock().await;
        {
            let s = self.get_state();
            if s.running && s.public_url.is_some() {
                return s;
            }
        }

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

        let gen = {
            let mut g = self.generation.lock().unwrap();
            *g += 1;
            *g
        };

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

        let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(4);
        let named_host_for_task = named_host.clone();

        let spawn_reader = |stream: Box<dyn tokio::io::AsyncRead + Unpin + Send>,
                            tx: tokio::sync::mpsc::Sender<String>,
                            use_named: bool,
                            named_host: String| {
            tokio::spawn(async move {
                let mut reader = BufReader::new(stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if use_named {
                        if NAMED_TUNNEL_READY_RE.is_match(&line) {
                            let _ = tx.send(format!("https://{}", named_host)).await;
                        }
                    } else if let Some(m) = QUICK_TUNNEL_URL_RE.find(&line) {
                        let _ = tx.send(m.as_str().to_string()).await;
                    }
                }
            });
        };

        if let Some(err_s) = stderr {
            spawn_reader(Box::new(err_s), tx.clone(), use_named, named_host_for_task.clone());
        }
        if let Some(out_s) = stdout {
            spawn_reader(Box::new(out_s), tx, use_named, named_host_for_task);
        }

        let res = tokio::time::timeout(Duration::from_secs(24), rx.recv()).await;
        let current_gen = *self.generation.lock().unwrap();
        if current_gen != gen {
            return self.get_state();
        }

        match res {
            Ok(Some(public_url)) => {
                info!("Cloudflare Tunnel ready ({}): {}", mode, public_url);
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
