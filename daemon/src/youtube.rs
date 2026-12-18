use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tracing::{info, warn};

use crate::process_guard::ProcessGuard;
use crate::utils::{get_data_dir, now_ms};

static YOUTUBE_ID_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:youtube\.com/watch\?v=|youtu\.be/|youtube\.com/shorts/|youtube\.com/live/|music\.youtube\.com/watch\?v=)([A-Za-z0-9_-]{11})").unwrap()
});
static YOUTUBE_URL_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^https?://(?:www\.)?(?:youtube\.com|youtu\.be|music\.youtube\.com)/").unwrap()
});

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YouTubeSearchResult {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub duration: String,
    pub thumbnail: String,
    pub is_live: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YouTubeVideoInfo {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub duration: f64,
    pub thumbnail: String,
    pub is_live: bool,
    pub video_url: Option<String>,
    pub audio_url: Option<String>,
    pub single_url: Option<String>,
    pub subtitles: Vec<SubtitleInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleInfo {
    pub lang: String,
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct YtDlpSearchEntry {
    id: String,
    #[serde(default)]
    title: Option<String>,
    channel: Option<String>,
    uploader: Option<String>,
    duration: Option<f64>,
    thumbnail: Option<String>,
    thumbnails: Option<Vec<YtDlpThumbnail>>,
    is_live: Option<bool>,
    #[serde(rename = "live_status")]
    live_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct YtDlpThumbnail {
    url: String,
    width: Option<u32>,
    height: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct YtDlpVideoInfo {
    id: String,
    title: String,
    channel: Option<String>,
    uploader: Option<String>,
    duration: Option<f64>,
    thumbnail: Option<String>,
    thumbnails: Option<Vec<YtDlpThumbnail>>,
    is_live: Option<bool>,
    #[serde(rename = "live_status")]
    live_status: Option<String>,
    #[serde(rename = "requested_formats")]
    requested_formats: Option<Vec<YtDlpFormat>>,
    url: Option<String>,
    subtitles: Option<HashMap<String, Vec<YtDlpSubtitle>>>,
    automatic_captions: Option<HashMap<String, Vec<YtDlpSubtitle>>>,
    formats: Option<Vec<YtDlpFormat>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct YtDlpFormat {
    url: Option<String>,
    vcodec: Option<String>,
    acodec: Option<String>,
    ext: Option<String>,
    height: Option<u32>,
    #[serde(rename = "format_id")]
    format_id: Option<String>,
    protocol: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct YtDlpSubtitle {
    url: String,
    ext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YouTubeSearchResponse {
    pub results: Vec<YouTubeSearchResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YouTubeStartRequest {
    pub video_id: String,
    #[serde(default)]
    pub cookies_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YouTubeStartResponse {
    pub snapshot: crate::types::CinemaRoomSnapshot,
    pub host_secret: String,
    pub tunnel: Option<crate::types::TunnelState>,
}

#[derive(Debug, Clone)]
struct SearchCacheEntry {
    results: Vec<YouTubeSearchResult>,
    expires_at: Instant,
}

#[derive(Debug, Clone)]
struct ResolvedCacheEntry {
    video_info: YouTubeVideoInfo,
    expires_at: Instant,
}

pub struct YouTubeManager {
    guard: Arc<ProcessGuard>,
    http: reqwest::Client,
    binary_path: PathBuf,
    search_cache: Arc<Mutex<HashMap<String, SearchCacheEntry>>>,
    resolved_cache: Arc<Mutex<HashMap<String, ResolvedCacheEntry>>>,
}

impl YouTubeManager {
    pub fn new(guard: Arc<ProcessGuard>) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("CinemaCord/0.3")
            .timeout(Duration::from_secs(60))
            .build()
            .expect("youtube reqwest client");
        let binary_path = Self::ytdlp_binary_path();
        Self {
            guard,
            http,
            binary_path,
            search_cache: Arc::new(Mutex::new(HashMap::new())),
            resolved_cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn ytdlp_binary_path() -> PathBuf {
        let exe = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
        get_data_dir().join("bin").join(exe)
    }

    fn find_ytdlp_binary() -> Option<PathBuf> {
        let local = Self::ytdlp_binary_path();
        if local.exists() {
            return Some(local);
        }
        if let Some(parent) = get_data_dir().parent() {
            let exe = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };
            let sibling = parent.join("DiscordP2P").join("bin").join(exe);
            if sibling.exists() {
                return Some(sibling);
            }
        }
        None
    }

    fn download_url() -> String {
        if cfg!(windows) {
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe".to_string()
        } else if cfg!(target_os = "macos") {
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos".to_string()
        } else {
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux".to_string()
        }
    }

    pub async fn ensure_installed(&self) -> Result<PathBuf, String> {
        if let Some(existing) = Self::find_ytdlp_binary() {
            return Ok(existing);
        }
        let dest = Self::ytdlp_binary_path();
        if let Some(p) = dest.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        let url = Self::download_url();
        info!("Downloading yt-dlp from {}", url);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar yt-dlp: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} descargando yt-dlp", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo yt-dlp: {}", e))?;

        let tmp = dest.with_extension("tmp");
        tokio::fs::write(&tmp, &bytes)
            .await
            .map_err(|e| e.to_string())?;
        let _ = tokio::fs::remove_file(&dest).await;
        tokio::fs::rename(&tmp, &dest)
            .await
            .map_err(|e| e.to_string())?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dest, std::fs::Permissions::from_mode(0o755));
        }

        Ok(dest)
    }

    fn clean_search_cache(&self) {
        let now = Instant::now();
        if let Ok(mut cache) = self.search_cache.lock() {
            cache.retain(|_, v| v.expires_at > now);
        }
    }

    fn clean_resolved_cache(&self) {
        let now = Instant::now();
        if let Ok(mut cache) = self.resolved_cache.lock() {
            cache.retain(|_, v| v.expires_at > now);
        }
    }

    pub async fn search(&self, query: &str) -> Result<Vec<YouTubeSearchResult>, String> {
        let trimmed = query.trim();
        let cache_key = if trimmed.is_empty() || trimmed == "__trending__" {
            "__trending__".to_string()
        } else {
            trimmed.to_lowercase()
        };
        self.clean_search_cache();

        if let Ok(cache) = self.search_cache.lock() {
            if let Some(entry) = cache.get(&cache_key) {
                if entry.expires_at > Instant::now() {
                    return Ok(entry.results.clone());
                }
            }
        }

        let results = self.search_with_retry(query).await?;

        if let Ok(mut cache) = self.search_cache.lock() {
            cache.insert(
                cache_key,
                SearchCacheEntry {
                    results: results.clone(),
                    expires_at: Instant::now() + Duration::from_secs(300), // 5 min TTL
                },
            );
        }

        Ok(results)
    }

    async fn search_with_retry(&self, query: &str) -> Result<Vec<YouTubeSearchResult>, String> {
        let max_attempts = 2;
        let mut last_err = String::new();

        for attempt in 1..=max_attempts {
            match self.run_innertube_search(query).await {
                Ok(results) => return Ok(results),
                Err(e) => {
                    last_err = e.clone();
                    let is_transient = is_transient_error(&e);
                    if !is_transient || attempt == max_attempts {
                        break;
                    }
                    warn!("YouTube InnerTube search attempt {}/{} failed: {}", attempt, max_attempts, e);
                    tokio::time::sleep(Duration::from_millis(300 * attempt as u64)).await;
                }
            }
        }

        Err(format!("No se pudo buscar en YouTube tras {} intentos: {}", max_attempts, last_err))
    }

    async fn innertube_post(&self, endpoint: &str, body: serde_json::Value) -> Result<serde_json::Value, String> {
        let url = format!("https://www.youtube.com/youtubei/v1/{}?prettyPrint=false", endpoint);
        let resp = self
            .http
            .post(&url)
            .header("Content-Type", "application/json")
            .header("Origin", "https://www.youtube.com")
            .header("Referer", "https://www.youtube.com/")
            .header("X-YouTube-Client-Name", "1")
            .header("X-YouTube-Client-Version", "2.20241126.01.00")
            .timeout(Duration::from_secs(12))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("network error contacting YouTube: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("YouTube HTTP {}", resp.status()));
        }

        resp.json::<serde_json::Value>()
            .await
            .map_err(|e| format!("Invalid YouTube JSON: {}", e))
    }

    async fn run_innertube_search(&self, query: &str) -> Result<Vec<YouTubeSearchResult>, String> {
        let trimmed = query.trim();
        let client_ctx = serde_json::json!({
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20241126.01.00",
                "hl": "es",
                "gl": "ES"
            }
        });

        // 1. Direct YouTube URL -> oEmbed lookup (fast, exact single video card)
        if let Some(video_id) = extract_video_id_from_url(trimmed) {
            let oembed_url = format!(
                "https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={}&format=json",
                video_id
            );
            if let Ok(resp) = self.http.get(&oembed_url).timeout(Duration::from_secs(10)).send().await {
                if resp.status().is_success() {
                    if let Ok(val) = resp.json::<serde_json::Value>().await {
                        let title = val.get("title").and_then(|v| v.as_str()).unwrap_or("YouTube Video").to_string();
                        let channel = val.get("author_name").and_then(|v| v.as_str()).unwrap_or("YouTube").to_string();
                        let thumbnail = val
                            .get("thumbnail_url")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id));
                        return Ok(vec![YouTubeSearchResult {
                            id: video_id,
                            title,
                            channel,
                            duration: "URL".to_string(),
                            thumbnail,
                            is_live: false,
                        }]);
                    }
                }
            }
        }

        // 2. Empty / "__trending__" -> YouTube Home/Explore feed via InnerTube browse
        if trimmed.is_empty() || trimmed == "__trending__" {
            let mut results = Vec::new();
            let mut seen = HashSet::new();
            for browse_id in ["FEwhat_to_watch", "FEtrending"] {
                let payload = serde_json::json!({
                    "context": client_ctx,
                    "browseId": browse_id
                });
                if let Ok(json) = self.innertube_post("browse", payload).await {
                    collect_innertube_videos(&json, &mut results, &mut seen, 24);
                    if !results.is_empty() {
                        break;
                    }
                }
            }
            return Ok(results);
        }

        // 3. Standard YouTube search (exact same backend as youtube.com/results)
        let payload = serde_json::json!({
            "context": client_ctx,
            "query": trimmed
        });
        let json = self.innertube_post("search", payload).await?;
        let mut results = Vec::new();
        let mut seen = HashSet::new();
        collect_innertube_videos(&json, &mut results, &mut seen, 24);
        Ok(results)
    }

    pub async fn resolve_video(&self, video_id: &str, cookies_path: Option<&str>) -> Result<YouTubeVideoInfo, String> {
        let cache_key = format!("{}:{}", video_id, cookies_path.unwrap_or(""));
        self.clean_resolved_cache();

        if let Ok(cache) = self.resolved_cache.lock() {
            if let Some(entry) = cache.get(&cache_key) {
                if entry.expires_at > Instant::now() {
                    return Ok(entry.video_info.clone());
                }
            }
        }

        let video_info = self.resolve_with_retry(video_id, cookies_path).await?;

        if let Ok(mut cache) = self.resolved_cache.lock() {
            cache.insert(
                cache_key,
                ResolvedCacheEntry {
                    video_info: video_info.clone(),
                    expires_at: Instant::now() + Duration::from_secs(1800), // 30 min TTL
                },
            );
        }

        Ok(video_info)
    }

    async fn resolve_with_retry(&self, video_id: &str, cookies_path: Option<&str>) -> Result<YouTubeVideoInfo, String> {
        let bin = self.ensure_installed().await?;
        let max_attempts = 4;
        let mut last_err = String::new();

        for attempt in 1..=max_attempts {
            match self.run_yt_dlp_resolve(&bin, video_id, cookies_path).await {
                Ok(info) => return Ok(info),
                Err(e) => {
                    last_err = e.clone();
                    let is_transient = is_transient_error(&e);
                    if !is_transient || attempt == max_attempts {
                        break;
                    }
                    warn!("YouTube resolve attempt {}/{} failed (transient): {}", attempt, max_attempts, e);
                    tokio::time::sleep(Duration::from_millis(500 * attempt as u64)).await;
                }
            }
        }

        Err(format!("No se pudo obtener el vídeo tras {} intentos: {}", max_attempts, last_err))
    }

    async fn run_yt_dlp_resolve(&self, bin: &Path, video_id: &str, cookies_path: Option<&str>) -> Result<YouTubeVideoInfo, String> {
        let url = format!("https://youtube.com/watch?v={}", video_id);

        let mut cmd = Command::new(bin);
        let mut args: Vec<String> = vec![
            "-j".to_string(),
            "-f".to_string(),
            "bestvideo[ext=mp4][vcodec^=avc1][height<=1080]+bestaudio[ext=m4a][acodec^=mp4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best".to_string(),
            "--skip-download".to_string(),
            "--no-warnings".to_string(),
            "--ignore-config".to_string(),
            "--socket-timeout".to_string(),
            "15".to_string(),
            "--retries".to_string(),
            "2".to_string(),
        ];

        // Add cookies if provided (Netscape format from Electron partition)
        if let Some(cp) = cookies_path {
            args.push("--cookies".to_string());
            args.push(cp.to_string());
        }

        args.push(url);
        cmd.args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
        crate::process_guard::ProcessGuard::prepare_command(&mut cmd);

        let mut child = cmd.spawn().map_err(|e| format!("No se pudo lanzar yt-dlp: {}", e))?;
        self.guard.assign_tokio_child(&child);

        let stdout = child.stdout.take().ok_or("No stdout from yt-dlp")?;
        let stderr = child.stderr.take().ok_or("No stderr from yt-dlp")?;

        let mut json_output = String::new();
        let mut stderr_output = String::new();

        let (stdout_result, stderr_result) = tokio::join!(
            async {
                let mut reader = BufReader::new(stdout).lines();
                let mut output = String::new();
                while let Ok(Some(line)) = reader.next_line().await {
                    output.push_str(&line);
                    output.push('\n');
                }
                output
            },
            async {
                let mut reader = BufReader::new(stderr).lines();
                let mut output = String::new();
                while let Ok(Some(line)) = reader.next_line().await {
                    output.push_str(&line);
                    output.push('\n');
                }
                output
            }
        );

        json_output = stdout_result;
        stderr_output = stderr_result;

        let status = tokio::time::timeout(Duration::from_secs(60), child.wait()).await;

        match status {
            Ok(Ok(st)) if st.success() => {
                let info: YtDlpVideoInfo = serde_json::from_str(json_output.trim())
                    .map_err(|e| format!("JSON inválido de yt-dlp: {}", e))?;

                if info.is_live.unwrap_or(false) || info.live_status.as_deref() == Some("is_live") {
                    return Err("youtube_live".to_string());
                }

                let (video_url, audio_url, single_url) = if let Some(rf) = info.requested_formats {
                    if rf.len() >= 2 {
                        let video_url = rf[0].url.clone();
                        let audio_url = rf[1].url.clone();
                        (video_url, audio_url, None)
                    } else {
                        (None, None, info.url.clone())
                    }
                } else {
                    (None, None, info.url.clone())
                };

                if video_url.is_none() && audio_url.is_none() && single_url.is_none() {
                    return Err("No se pudo extraer URLs de vídeo/audio".to_string());
                }

                let thumbnail = info.thumbnails
                    .and_then(|t| t.into_iter().max_by_key(|th| th.width.unwrap_or(0) * th.height.unwrap_or(0)))
                    .map(|th| th.url)
                    .or(info.thumbnail)
                    .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id));

                let subtitles = extract_subtitles(&info.subtitles, &info.automatic_captions);

                Ok(YouTubeVideoInfo {
                    id: info.id,
                    title: info.title,
                    channel: info.channel.or(info.uploader).unwrap_or_default(),
                    duration: info.duration.unwrap_or(0.0),
                    thumbnail,
                    is_live: false,
                    video_url,
                    audio_url,
                    single_url,
                    subtitles,
                })
            }
            Ok(Ok(st)) => {
                let code = st.code().unwrap_or(-1);
                if code == 1 {
                    if stderr_output.contains("Private video") || stderr_output.contains("Sign in to confirm your age") || stderr_output.contains("Video unavailable") {
                        return Err("youtube_private".to_string());
                    }
                    if stderr_output.contains("live") || stderr_output.contains("Live") {
                        return Err("youtube_live".to_string());
                    }
                }
                Err(format!("yt-dlp resolve failed (exit {}): {}", code, stderr_output.trim()))
            }
            Ok(Err(e)) => Err(format!("Error ejecutando yt-dlp: {}", e)),
            Err(_) => Err("Tiempo de espera agotado resolviendo vídeo de YouTube".to_string()),
        }
    }
}

fn format_duration(seconds: u64) -> String {
    let h = seconds / 3600;
    let m = (seconds % 3600) / 60;
    let s = seconds % 60;
    if h > 0 {
        format!("{}:{:02}:{:02}", h, m, s)
    } else {
        format!("{}:{:02}", m, s)
    }
}

fn extract_video_id_from_url(url: &str) -> Option<String> {
    YOUTUBE_ID_RE.captures(url).and_then(|cap| cap.get(1).map(|m| m.as_str().to_string()))
}

fn extract_subtitles(
    subs: &Option<HashMap<String, Vec<YtDlpSubtitle>>>,
    auto_caps: &Option<HashMap<String, Vec<YtDlpSubtitle>>>,
) -> Vec<SubtitleInfo> {
    let mut result = Vec::new();
    let priority_langs = ["es", "en", "es-419", "en-US", "en-GB"];

    for map in [subs, auto_caps] {
        if let Some(m) = map {
            for lang in &priority_langs {
                if let Some(list) = m.get(*lang) {
                    for sub in list {
                        if sub.ext == "vtt" || sub.ext == "srv3" || sub.ext == "srv2" || sub.ext == "srv1" {
                            result.push(SubtitleInfo {
                                lang: lang.to_string(),
                                label: if lang.starts_with("es") { "Español" } else { "English" }.to_string(),
                                url: sub.url.clone(),
                            });
                        }
                    }
                }
            }
        }
    }
    result
}

fn is_transient_error(err: &str) -> bool {
    let lower = err.to_lowercase();
    !lower.contains("youtube_private")
        && !lower.contains("youtube_live")
        && !lower.contains("video unavailable")
        && !lower.contains("private video")
        && !lower.contains("sign in to confirm your age")
        && !lower.contains("age-restricted")
        && !lower.contains("video is private")
        && !lower.contains("video has been removed")
        && !lower.contains("video not found")
        && (lower.contains("timeout")
            || lower.contains("network")
            || lower.contains("connection")
            || lower.contains("dns")
            || lower.contains("500")
            || lower.contains("502")
            || lower.contains("503")
            || lower.contains("504")
            || lower.contains("temporary")
            || lower.contains("transient")
            || lower.contains("retry"))
}

fn extract_innertube_text(val: Option<&serde_json::Value>) -> Option<String> {
    let v = val?;
    if let Some(s) = v.get("simpleText").and_then(|t| t.as_str()) {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(runs) = v.get("runs").and_then(|r| r.as_array()) {
        let joined: String = runs
            .iter()
            .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
            .collect();
        let trimmed = joined.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(s) = v.get("content").and_then(|t| t.as_str()) {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

fn is_innertube_live(obj: &serde_json::Value) -> bool {
    if let Some(badges) = obj.get("badges").and_then(|b| b.as_array()) {
        for b in badges {
            let style = b.pointer("/metadataBadgeRenderer/style").and_then(|s| s.as_str()).unwrap_or("");
            let label = b.pointer("/metadataBadgeRenderer/label").and_then(|s| s.as_str()).unwrap_or("");
            if style.contains("LIVE") || label.eq_ignore_ascii_case("LIVE") || label.eq_ignore_ascii_case("EN DIRECTO") {
                return true;
            }
        }
    }
    if let Some(overlays) = obj.get("thumbnailOverlays").and_then(|o| o.as_array()) {
        for o in overlays {
            let style = o.pointer("/thumbnailOverlayTimeStatusRenderer/style").and_then(|s| s.as_str()).unwrap_or("");
            if style == "LIVE" {
                return true;
            }
        }
    }
    false
}

fn parse_innertube_video_renderer(obj: &serde_json::Value) -> Option<YouTubeSearchResult> {
    let id = obj.get("videoId").and_then(|v| v.as_str())?.trim().to_string();
    if id.len() != 11 {
        return None;
    }
    if is_innertube_live(obj) {
        return None;
    }

    let title = extract_innertube_text(obj.get("title"))?;
    let channel = extract_innertube_text(
        obj.get("ownerText")
            .or_else(|| obj.get("shortBylineText"))
            .or_else(|| obj.get("longBylineText")),
    )
    .unwrap_or_else(|| "YouTube".to_string());

    let duration = extract_innertube_text(obj.get("lengthText"))
        .or_else(|| {
            obj.get("thumbnailOverlays")
                .and_then(|o| o.as_array())
                .and_then(|arr| {
                    arr.iter().find_map(|o| {
                        extract_innertube_text(o.pointer("/thumbnailOverlayTimeStatusRenderer/text"))
                    })
                })
        })
        .unwrap_or_else(|| "Vídeo".to_string());

    let thumbnail = obj
        .pointer("/thumbnail/thumbnails")
        .and_then(|t| t.as_array())
        .and_then(|arr| arr.last())
        .and_then(|th| th.get("url"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", id));

    Some(YouTubeSearchResult {
        id,
        title,
        channel,
        duration,
        thumbnail,
        is_live: false,
    })
}

fn collect_innertube_videos(
    val: &serde_json::Value,
    out: &mut Vec<YouTubeSearchResult>,
    seen: &mut HashSet<String>,
    limit: usize,
) {
    if out.len() >= limit {
        return;
    }
    match val {
        serde_json::Value::Object(map) => {
            for key in ["videoRenderer", "gridVideoRenderer", "videoWithContextRenderer"] {
                if let Some(renderer) = map.get(key) {
                    if let Some(item) = parse_innertube_video_renderer(renderer) {
                        if seen.insert(item.id.clone()) {
                            out.push(item);
                            if out.len() >= limit {
                                return;
                            }
                        }
                    }
                }
            }
            // Newer YouTube home feed uses lockupViewModel
            if let Some(lockup) = map.get("lockupViewModel") {
                if let Some(id) = lockup.get("contentId").and_then(|v| v.as_str()) {
                    if id.len() == 11 && seen.insert(id.to_string()) {
                        let title = lockup
                            .pointer("/metadata/lockupMetadataViewModel/title/content")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        if !title.is_empty() {
                            let channel = lockup
                                .pointer("/metadata/lockupMetadataViewModel/metadata/contentMetadataViewModel/metadataRows/0/metadataParts/0/text/content")
                                .and_then(|v| v.as_str())
                                .unwrap_or("YouTube")
                                .to_string();
                            let thumbnail = lockup
                                .pointer("/contentImage/thumbnailViewModel/image/sources")
                                .and_then(|s| s.as_array())
                                .and_then(|arr| arr.last())
                                .and_then(|th| th.get("url"))
                                .and_then(|u| u.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", id));
                            let duration = lockup
                                .pointer("/contentImage/thumbnailViewModel/overlays/0/thumbnailOverlayBadgeViewModel/thumbnailBadges/0/thumbnailBadgeViewModel/text")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Vídeo")
                                .to_string();
                            if !duration.eq_ignore_ascii_case("LIVE") && !duration.eq_ignore_ascii_case("EN DIRECTO") {
                                out.push(YouTubeSearchResult {
                                    id: id.to_string(),
                                    title,
                                    channel,
                                    duration,
                                    thumbnail,
                                    is_live: false,
                                });
                                if out.len() >= limit {
                                    return;
                                }
                            }
                        }
                    }
                }
            }
            for v in map.values() {
                collect_innertube_videos(v, out, seen, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                collect_innertube_videos(v, out, seen, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}