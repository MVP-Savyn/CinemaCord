use bytes::Bytes;
use futures_util::Stream;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncSeekExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{watch, Mutex as AsyncMutex};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::hls_store::{RamHlsStore, HLS_SEGMENT_SECONDS};
use crate::process_guard::ProcessGuard;
use crate::torrent::TorrentEngine;
use crate::types::{
    AudioTrackMeta, HlsSessionInfo, PipelineMode, ProbedMediaMeta, SubtitleTrackMeta,
};
use crate::utils::{
    canonical_language_name, get_data_dir, now_ms, resolve_language_name, shift_webvtt_timestamps,
};

const REMUX_MAX_BITRATE_BPS: u64 = 22_000_000;
const DIRECT_PLAY_MAX_BITRATE_BPS: u64 = 16_000_000;
const TARGET_TRANSCODE_KBPS: u64 = 7000;
const HLS_AHEAD_HIGH_SEC: f64 = 95.0;
const HLS_AHEAD_LOW_SEC: f64 = 75.0;
const PACED_KEEPALIVE_MS: u64 = 6_000;
const HLS_GOVERNOR_TICK_MS: u64 = 1_000;
const HLS_STALL_TIMEOUT_MS: u64 = 26_000;
const IDLE_PAUSE_STOP_MS: u64 = 300_000;

static BINARY_CACHE: Lazy<Mutex<HashMap<String, PathBuf>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static ENCODER_CACHE: Lazy<tokio::sync::OnceCell<String>> =
    Lazy::new(tokio::sync::OnceCell::new);
static ALLOW_HEVC_GLOBAL: AtomicBool = AtomicBool::new(true);

pub fn set_allow_hevc_passthrough(enabled: bool) {
    ALLOW_HEVC_GLOBAL.store(enabled, Ordering::Relaxed);
}

#[derive(Debug, Clone)]
pub enum MediaInputSource {
    Torrent { info_hash: String },
    LocalFile { path: PathBuf },
    HttpUrl { url: String, is_youtube: bool },
    DualHttpUrl { video_url: String, audio_url: String },
}

impl MediaInputSource {
    pub fn from_source_str(source_url: &str, info_hash: Option<&str>) -> Self {
        if let Some(ih) = info_hash.filter(|s| s.len() == 40) {
            if source_url.starts_with("torrent://") || source_url.is_empty() {
                return Self::Torrent {
                    info_hash: ih.to_lowercase(),
                };
            }
        }
        if let Some(rest) = source_url.strip_prefix("torrent://") {
            let hash = rest.split('/').next().unwrap_or("").to_lowercase();
            return Self::Torrent { info_hash: hash };
        }
        if source_url.starts_with("http://") || source_url.starts_with("https://") {
            Self::HttpUrl {
                url: source_url.to_string(),
                is_youtube: false,
            }
        } else {
            Self::LocalFile {
                path: PathBuf::from(source_url),
            }
        }
    }

    pub fn youtube_dual_url(video_url: String, audio_url: String) -> Self {
        Self::DualHttpUrl { video_url, audio_url }
    }

    pub fn youtube_single_url(url: String) -> Self {
        Self::HttpUrl {
            url,
            is_youtube: true,
        }
    }
}

pub async fn find_media_binary(name: &str) -> Option<PathBuf> {
    {
        let cache = BINARY_CACHE.lock().unwrap();
        if let Some(p) = cache.get(name) {
            if p.exists() {
                return Some(p.clone());
            }
        }
    }

    let exe = if cfg!(windows) {
        format!("{}.exe", name)
    } else {
        name.to_string()
    };

    let mut candidates = Vec::new();
    if cfg!(windows) {
        let local = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_default();
        candidates.push(local.join("Microsoft").join("WinGet").join("Links").join(&exe));
        candidates.push(local.join("Programs").join("ffmpeg").join("bin").join(&exe));
        candidates.push(PathBuf::from("C:\\ffmpeg\\bin").join(&exe));
        candidates.push(PathBuf::from("C:\\Program Files\\ffmpeg\\bin").join(&exe));
        candidates.push(local.join("Programs").join("StremioService").join(&exe));
    } else if cfg!(target_os = "macos") {
        candidates.push(PathBuf::from("/opt/homebrew/bin").join(&exe));
        candidates.push(PathBuf::from("/usr/local/bin").join(&exe));
    } else {
        candidates.push(PathBuf::from("/usr/bin").join(&exe));
        candidates.push(PathBuf::from("/usr/local/bin").join(&exe));
        if let Some(b) = directories::BaseDirs::new() {
            candidates.push(b.home_dir().join(".local").join("bin").join(&exe));
        }
    }

    for c in candidates {
        if c.exists() {
            let real = std::fs::canonicalize(&c).unwrap_or(c);
            BINARY_CACHE
                .lock()
                .unwrap()
                .insert(name.to_string(), real.clone());
            return Some(real);
        }
    }

    // Fallback to PATH (`where` / `which`)
    let lookup_cmd = if cfg!(windows) { "where" } else { "which" };
    let mut cmd = Command::new(lookup_cmd);
    cmd.arg(name)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    ProcessGuard::prepare_command(&mut cmd);
    if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(3), cmd.output()).await {
        if out.status.success() {
            let s = String::from_utf8_lossy(&out.stdout);
            if let Some(first) = s.lines().next().map(str::trim).filter(|l| !l.is_empty()) {
                let p = PathBuf::from(first);
                if p.exists() {
                    let real = std::fs::canonicalize(&p).unwrap_or(p);
                    BINARY_CACHE
                        .lock()
                        .unwrap()
                        .insert(name.to_string(), real.clone());
                    return Some(real);
                }
            }
        }
    }
    None
}

#[derive(Serialize, Deserialize)]
struct CachedEncoderFile {
    ffmpeg_path: String,
    ffmpeg_size: u64,
    encoder: String,
}

pub async fn probe_best_h264_encoder(guard: &Arc<ProcessGuard>) -> String {
    ENCODER_CACHE
        .get_or_init(|| async {
            let Some(ffmpeg) = find_media_binary("ffmpeg").await else {
                return "libx264".to_string();
            };
            let ff_str = ffmpeg.to_string_lossy().to_string();
            let ff_size = std::fs::metadata(&ffmpeg).map(|m| m.len()).unwrap_or(0);
            let cache_path = get_data_dir().join("encoder-cache.json");

            if let Ok(raw) = std::fs::read_to_string(&cache_path) {
                if let Ok(c) = serde_json::from_str::<CachedEncoderFile>(&raw) {
                    if c.ffmpeg_path == ff_str && c.ffmpeg_size == ff_size && !c.encoder.is_empty() {
                        return c.encoder;
                    }
                }
            }

            let candidates: &[&str] = if cfg!(target_os = "macos") {
                &["h264_videotoolbox"]
            } else if cfg!(target_os = "linux") {
                &["h264_nvenc", "h264_vaapi", "h264_qsv"]
            } else {
                &["h264_nvenc", "h264_qsv", "h264_amf"]
            };

            let mut chosen = "libx264".to_string();
            for enc in candidates {
                let mut cmd = Command::new(&ffmpeg);
                cmd.kill_on_drop(true);
                cmd.args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=256x144:d=0.1",
                    "-c:v",
                    enc,
                    "-frames:v",
                    "1",
                    "-f",
                    "null",
                    "-",
                ])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
                ProcessGuard::prepare_command(&mut cmd);
                if let Ok(mut child) = cmd.spawn() {
                    guard.assign_tokio_child(&child);
                    if let Ok(Ok(st)) = tokio::time::timeout(Duration::from_secs(4), child.wait()).await {
                        if st.success() {
                            chosen = (*enc).to_string();
                            break;
                        }
                    } else {
                        let _ = child.kill().await;
                    }
                }
            }

            let cache_obj = CachedEncoderFile {
                ffmpeg_path: ff_str,
                ffmpeg_size: ff_size,
                encoder: chosen.clone(),
            };
            if let Ok(json) = serde_json::to_string(&cache_obj) {
                let _ = std::fs::write(&cache_path, json);
            }
            info!("Probed best H.264 encoder: {}", chosen);
            chosen
        })
        .await
        .clone()
}

fn is_standard_8bit_yuv420(pix_fmt: Option<&str>, profile: Option<&str>) -> bool {
    let pf = pix_fmt.unwrap_or("").to_lowercase();
    let prof = profile.unwrap_or("").to_lowercase();
    for bad in ["10", "12", "16", "422", "444", "rgb", "gbr", "p010", "p016"] {
        if pf.contains(bad) {
            return false;
        }
    }
    for bad in ["high 10", "hi10", "4:2:2", "4:4:4", "main 10"] {
        if prof.contains(bad) {
            return false;
        }
    }
    true
}

fn parse_fps(raw: Option<&str>) -> f64 {
    let Some(s) = raw else { return 24.0 };
    if let Some((n, d)) = s.split_once('/') {
        if let (Ok(num), Ok(den)) = (n.parse::<f64>(), d.parse::<f64>()) {
            if num.is_finite() && den.is_finite() && den > 0.0 {
                return (num / den).clamp(12.0, 120.0);
            }
        }
    }
    s.parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(24.0)
}

fn is_text_sub_codec(codec: &str) -> bool {
    matches!(
        codec,
        "subrip" | "srt" | "ass" | "ssa" | "mov_text" | "webvtt" | "text" | "tx3g" | "microdvd" | "subviewer"
    )
}

pub fn detect_ending_chapter_start_sec(chapters: &[serde_json::Value], duration: f64) -> Option<f64> {
    if !duration.is_finite() || duration < 90.0 || chapters.is_empty() {
        return None;
    }
    // Ending / credits chapters always start in the final portion of the video (last 30% or last 5 minutes)
    let min_start = (duration * 0.70).min((duration - 300.0).max(duration * 0.55));
    let max_start = duration - 12.0;
    if max_start <= min_start {
        return None;
    }

    let mut best: Option<f64> = None;
    for ch in chapters {
        let start = ch
            .get("start_time")
            .and_then(|v| v.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| v.as_f64()))?;
        if !start.is_finite() || start < min_start || start > max_start {
            continue;
        }
        let raw_title = ch
            .get("tags")
            .and_then(|t| t.get("title").or_else(|| t.get("TITLE")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_lowercase();
        if raw_title.is_empty() {
            continue;
        }
        if raw_title.contains("opening") || raw_title == "op" || raw_title.starts_with("op ") {
            continue;
        }
        let tokens: Vec<&str> = raw_title
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect();
        let is_ending = raw_title.contains("ending")
            || raw_title.contains("outro")
            || raw_title.contains("credit")
            || raw_title.contains("crédit")
            || raw_title.contains("closing")
            || raw_title.contains("staff roll")
            || raw_title.contains("next episode")
            || raw_title.contains("epilogue")
            || raw_title.contains("epílogo")
            || tokens.iter().any(|&tok| matches!(tok, "ed" | "end" | "ed1" | "ed2" | "preview" | "pv" | "next" | "coda"));
        if is_ending {
            best = Some(best.map_or(start, |prev| prev.min(start)));
        }
    }
    best
}

pub async fn probe_media_source(
    guard: &Arc<ProcessGuard>,
    input_url_or_path: &str,
    auth_token: Option<&str>,
    cancel: &CancellationToken,
) -> Result<ProbedMediaMeta, String> {
    let ffprobe = find_media_binary("ffprobe")
        .await
        .ok_or_else(|| "No se encontró ffprobe. Instala FFmpeg en el equipo.".to_string())?;

    let mut args: Vec<String> = vec![
        "-v".into(),
        "error".into(),
        "-probesize".into(),
        "3000000".into(),
        "-analyzeduration".into(),
        "3000000".into(),
        "-print_format".into(),
        "json".into(),
        "-show_format".into(),
        "-show_streams".into(),
        "-show_chapters".into(),
    ];
    if input_url_or_path.starts_with("http://") || input_url_or_path.starts_with("https://") {
        let is_googlevideo = input_url_or_path.contains("googlevideo.com");
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

        if is_googlevideo {
            // For googlevideo.com, use User-Agent and reconnect flags
            args.extend([
                "-user_agent".into(),
                ua.to_string(),
                "-reconnect".into(),
                "1".into(),
                "-reconnect_streamed".into(),
                "1".into(),
                "-reconnect_on_network_error".into(),
                "1".into(),
                "-reconnect_on_http_error".into(),
                "4xx,5xx".into(),
            ]);
        } else if let Some(tok) = auth_token {
            // For other HTTP sources (including paced endpoint), use auth token
            args.push("-headers".into());
            args.push(format!("X-CinemaCord-Token: {}\r\n", tok));
        }
        args.push("-rw_timeout".into());
        args.push("20000000".into());
    }
    args.push(input_url_or_path.to_string());

    let mut cmd = Command::new(&ffprobe);
    cmd.kill_on_drop(true);
    cmd.args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    ProcessGuard::prepare_command(&mut cmd);

    let child = cmd
        .spawn()
        .map_err(|e| format!("No se pudo lanzar ffprobe: {}", e))?;
    guard.assign_tokio_child(&child);

    let out = tokio::select! {
        _ = cancel.cancelled() => return Err("__CINEMACORD_CANCELLED__".to_string()),
        res = tokio::time::timeout(Duration::from_secs(28), child.wait_with_output()) => {
            match res {
                Ok(Ok(o)) => o,
                Ok(Err(e)) => return Err(format!("Error ejecutando ffprobe: {}", e)),
                Err(_) => return Err("Tiempo de espera agotado analizando el vídeo (ffprobe).".to_string()),
            }
        }
    };

    if !out.status.success() {
        let err_str = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("ffprobe falló: {}", err_str));
    }

    let json: serde_json::Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("JSON inválido de ffprobe: {}", e))?;

    let fmt = json.get("format");
    let duration = fmt
        .and_then(|f| f.get("duration"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0);
    let fmt_bitrate = fmt
        .and_then(|f| f.get("bit_rate"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let format_name = fmt
        .and_then(|f| f.get("format_name"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_lowercase());

    let streams = json
        .get("streams")
        .and_then(|s| s.as_array())
        .cloned()
        .unwrap_or_default();

    let mut width = 1920u32;
    let mut height = 1080u32;
    let mut video_codec = "h264".to_string();
    let mut video_profile: Option<String> = None;
    let mut video_pix_fmt: Option<String> = None;
    let mut fps = 24.0f64;
    let mut vid_bitrate = 0u64;
    let mut found_video = false;

    let mut audio_tracks = Vec::new();
    let mut subtitle_tracks = Vec::new();
    let mut audio_idx = 0usize;
    let mut sub_idx = 0usize;

    for s in &streams {
        let codec_type = s.get("codec_type").and_then(|v| v.as_str()).unwrap_or("");
        let codec_name = s
            .get("codec_name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase();
        let stream_index = s.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let tags = s.get("tags");
        let lang = tags
            .and_then(|t| t.get("language").or_else(|| t.get("LANGUAGE")))
            .and_then(|v| v.as_str())
            .unwrap_or("und")
            .to_string();
        let title = tags
            .and_then(|t| t.get("title").or_else(|| t.get("TITLE")))
            .and_then(|v| v.as_str())
            .map(|x| x.to_string());
        let is_default = s
            .get("disposition")
            .and_then(|d| d.get("default"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0)
            == 1;

        if codec_type == "video" && !found_video {
            let attached_pic = s
                .get("disposition")
                .and_then(|d| d.get("attached_pic"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                == 1;
            if attached_pic {
                continue;
            }
            found_video = true;
            width = s.get("width").and_then(|v| v.as_u64()).unwrap_or(1920) as u32;
            height = s.get("height").and_then(|v| v.as_u64()).unwrap_or(1080) as u32;
            video_codec = if codec_name.is_empty() {
                "h264".to_string()
            } else {
                codec_name
            };
            video_profile = s.get("profile").and_then(|v| v.as_str()).map(|x| x.to_string());
            video_pix_fmt = s.get("pix_fmt").and_then(|v| v.as_str()).map(|x| x.to_string());
            fps = parse_fps(
                s.get("avg_frame_rate")
                    .or_else(|| s.get("r_frame_rate"))
                    .and_then(|v| v.as_str()),
            );
            vid_bitrate = s
                .get("bit_rate")
                .and_then(|v| v.as_str())
                .and_then(|x| x.parse::<u64>().ok())
                .unwrap_or(0);
        } else if codec_type == "audio" {
            let channels = s.get("channels").and_then(|v| v.as_u64()).unwrap_or(2) as u32;
            let lang_name = resolve_language_name(Some(&lang), title.as_deref());
            let ch_label = if channels >= 6 {
                "5.1"
            } else if channels == 2 {
                "2.0"
            } else {
                ""
            };
            let label = match &title {
                Some(t) if !t.trim().is_empty() => format!("{} · {}", lang_name, t.trim()),
                _ if !ch_label.is_empty() => {
                    format!("{} ({} {})", lang_name, codec_name.to_uppercase(), ch_label)
                }
                _ => lang_name.clone(),
            };
            audio_tracks.push(AudioTrackMeta {
                index: audio_idx,
                stream_index,
                label,
                language: lang,
                language_name: lang_name,
                codec: codec_name,
                channels,
                is_default,
            });
            audio_idx += 1;
        } else if codec_type == "subtitle" {
            let current_sub_idx = sub_idx;
            sub_idx += 1;
            if !is_text_sub_codec(&codec_name) {
                continue;
            }
            let lang_name = resolve_language_name(Some(&lang), title.as_deref());
            let label = match &title {
                Some(t) if !t.trim().is_empty() => format!("{} · {}", lang_name, t.trim()),
                _ => lang_name.clone(),
            };
            subtitle_tracks.push(SubtitleTrackMeta {
                id: format!("emb_{}", current_sub_idx),
                index: Some(current_sub_idx),
                label,
                language: lang,
                language_name: lang_name,
                origin: "embedded".to_string(),
                addon_name: None,
                codec: Some(codec_name),
                is_default: Some(is_default),
                url: None,
                direct_url: None,
            });
        }
    }

    let chapters = json
        .get("chapters")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    let ending_start_sec = detect_ending_chapter_start_sec(&chapters, duration);

    Ok(ProbedMediaMeta {
        duration,
        width,
        height,
        bitrate_bps: if fmt_bitrate > 0 { fmt_bitrate } else { vid_bitrate },
        video_codec,
        video_profile,
        video_pix_fmt,
        format_name,
        fps,
        audio_tracks,
        subtitle_tracks,
        ending_start_sec,
    })
}

async fn probe_preceding_keyframe_sec(
    guard: &Arc<ProcessGuard>,
    input_url: &str,
    auth_token: Option<&str>,
    target_sec: f64,
    cancel: &CancellationToken,
) -> Option<f64> {
    if cancel.is_cancelled() || target_sec <= 0.5 {
        return None;
    }
    let ffprobe = find_media_binary("ffprobe").await?;
    let win_start = (target_sec - 16.0).max(0.0);
    let win_end = target_sec + 0.25;
    let mut args: Vec<String> = vec![
        "-v".into(),
        "error".into(),
        "-probesize".into(),
        "800000".into(),
        "-analyzeduration".into(),
        "500000".into(),
        "-read_intervals".into(),
        format!("{:.3}%{:.3}", win_start, win_end),
        "-select_streams".into(),
        "v:0".into(),
        "-show_entries".into(),
        "packet=pts_time,dts_time,flags".into(),
        "-of".into(),
        "csv=p=0".into(),
    ];
    if input_url.starts_with("http://") || input_url.starts_with("https://") {
        let is_googlevideo = input_url.contains("googlevideo.com");
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

        if is_googlevideo {
            args.extend([
                "-user_agent".into(),
                ua.to_string(),
                "-reconnect".into(),
                "1".into(),
                "-reconnect_streamed".into(),
                "1".into(),
                "-reconnect_on_network_error".into(),
                "1".into(),
                "-reconnect_on_http_error".into(),
                "4xx,5xx".into(),
            ]);
        } else if let Some(tok) = auth_token {
            args.push("-headers".into());
            args.push(format!("X-CinemaCord-Token: {}\r\n", tok));
        }
    }
    args.push(input_url.to_string());

    let mut cmd = Command::new(&ffprobe);
    cmd.kill_on_drop(true);
    cmd.args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    ProcessGuard::prepare_command(&mut cmd);

    let child = cmd.spawn().ok()?;
    guard.assign_tokio_child(&child);

    let out = tokio::select! {
        _ = cancel.cancelled() => return None,
        r = tokio::time::timeout(Duration::from_secs(4), child.wait_with_output()) => r.ok()?.ok()?,
    };

    let txt = String::from_utf8_lossy(&out.stdout);
    let mut best_kf: Option<f64> = None;
    for line in txt.lines() {
        let cols: Vec<&str> = line.trim().split(',').collect();
        if cols.len() < 3 {
            continue;
        }
        let flags = cols[2];
        if !flags.contains('K') {
            continue;
        }
        let t = cols[0]
            .parse::<f64>()
            .ok()
            .or_else(|| cols[1].parse::<f64>().ok());
        if let Some(ts) = t.filter(|v| v.is_finite() && *v <= target_sec + 0.15) {
            best_kf = Some(best_kf.map_or(ts, |prev| prev.max(ts)));
        }
    }
    best_kf
}

pub type CursorProvider = Arc<dyn Fn() -> (f64, bool) + Send + Sync>;
pub type StallHandler = Arc<dyn Fn(f64) + Send + Sync>;

pub struct SharedHlsPipeline {
    room_token: String,
    control_port: u16,
    auth_token: String,
    guard: Arc<ProcessGuard>,
    torrent_engine: Arc<TorrentEngine>,
    http: reqwest::Client,
    epoch: Arc<AtomicU32>,
    ram_cap_bytes: u64,
    store: RwLock<Option<Arc<RamHlsStore>>>,
    source: RwLock<Option<MediaInputSource>>,
    source_url_raw: RwLock<Option<String>>,
    meta: RwLock<Option<ProbedMediaMeta>>,
    session_info: RwLock<Option<HlsSessionInfo>>,
    extra_subtitles: RwLock<Vec<SubtitleTrackMeta>>,
    lang_priorities: RwLock<(String, String)>,
    selected_audio_idx: RwLock<usize>,
    force_compat_h264: AtomicBool,
    suspended_idle_paused: AtomicBool,
    pace_tx: watch::Sender<bool>,
    pace_rx: watch::Receiver<bool>,
    proc_lock: AsyncMutex<()>,
    ffmpeg_child: AsyncMutex<Option<Child>>,
    active_cancel: Mutex<Option<CancellationToken>>,
    governor_cancel: Mutex<Option<CancellationToken>>,
    cursor_provider: RwLock<Option<CursorProvider>>,
    stall_handler: RwLock<Option<StallHandler>>,
    stderr_tail: Arc<Mutex<Vec<String>>>,
}

impl SharedHlsPipeline {
    pub fn new(
        room_token: String,
        control_port: u16,
        auth_token: String,
        guard: Arc<ProcessGuard>,
        torrent_engine: Arc<TorrentEngine>,
        http: reqwest::Client,
    ) -> Self {
        let (pace_tx, pace_rx) = watch::channel(false);
        Self {
            room_token,
            control_port,
            auth_token,
            guard,
            torrent_engine,
            http,
            epoch: Arc::new(AtomicU32::new(0)),
            ram_cap_bytes: RamHlsStore::recommended_ram_cap_bytes(),
            store: RwLock::new(None),
            source: RwLock::new(None),
            source_url_raw: RwLock::new(None),
            meta: RwLock::new(None),
            session_info: RwLock::new(None),
            extra_subtitles: RwLock::new(Vec::new()),
            lang_priorities: RwLock::new(("Español".to_string(), "English".to_string())),
            selected_audio_idx: RwLock::new(0),
            force_compat_h264: AtomicBool::new(false),
            suspended_idle_paused: AtomicBool::new(false),
            pace_tx,
            pace_rx,
            proc_lock: AsyncMutex::new(()),
            ffmpeg_child: AsyncMutex::new(None),
            active_cancel: Mutex::new(None),
            governor_cancel: Mutex::new(None),
            cursor_provider: RwLock::new(None),
            stall_handler: RwLock::new(None),
            stderr_tail: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub fn set_language_priorities(&self, p1: &str, p2: &str) {
        if let Ok(mut g) = self.lang_priorities.write() {
            g.0 = if p1.trim().is_empty() { "Español".to_string() } else { p1.trim().to_string() };
            g.1 = if p2.trim().is_empty() { "English".to_string() } else { p2.trim().to_string() };
        }
    }

    pub fn set_cursor_provider(&self, f: CursorProvider) {
        if let Ok(mut g) = self.cursor_provider.write() {
            *g = Some(f);
        }
    }

    pub fn set_stall_handler(&self, f: StallHandler) {
        if let Ok(mut g) = self.stall_handler.write() {
            *g = Some(f);
        }
    }

    pub fn set_extra_subtitles(&self, subs: Vec<SubtitleTrackMeta>) {
        if let Ok(mut g) = self.extra_subtitles.write() {
            *g = subs.clone();
        }
        if let (Ok(meta_g), Ok(mut info_g)) = (self.meta.read(), self.session_info.write()) {
            if let (Some(m), Some(info)) = (meta_g.as_ref(), info_g.as_mut()) {
                let mut combined = m.subtitle_tracks.clone();
                combined.extend(subs);
                info.subtitle_tracks = combined;
            }
        }
    }

    pub fn current_epoch(&self) -> u32 {
        self.epoch.load(Ordering::Relaxed)
    }

    pub fn get_store_for_epoch(&self, req_epoch: u32) -> Option<Arc<RamHlsStore>> {
        if req_epoch != self.current_epoch() {
            return None;
        }
        self.store.read().ok().and_then(|g| g.clone())
    }

    pub fn get_session_info(&self) -> Option<HlsSessionInfo> {
        let mut info = self.session_info.read().ok().and_then(|g| g.clone())?;
        if info.mode != PipelineMode::DirectPlay {
            if let Some(store) = self.store.read().ok().and_then(|g| g.clone()) {
                info.min_available_sec = Some(store.min_available_offset_sec());
            }
        }
        Some(info)
    }

    pub fn get_source(&self) -> Option<MediaInputSource> {
        self.source.read().ok().and_then(|g| g.clone())
    }

    pub fn get_source_url_raw(&self) -> Option<String> {
        self.source_url_raw.read().ok().and_then(|g| g.clone())
    }

    pub fn is_suspended_idle_paused(&self) -> bool {
        self.suspended_idle_paused.load(Ordering::Relaxed)
    }

    pub fn pace_receiver(&self) -> watch::Receiver<bool> {
        self.pace_rx.clone()
    }

    pub fn get_available_range_sec(&self) -> (f64, f64, bool) {
        if let Some(info) = self.get_session_info() {
            if info.mode == PipelineMode::DirectPlay {
                return (0.0, info.duration_sec.max(999_999.0), true);
            }
            if let Some(store) = self.store.read().ok().and_then(|g| g.clone()) {
                return (
                    store.min_available_offset_sec(),
                    store.generated_end_sec(),
                    store.has_playlist_ended(),
                );
            }
            return (info.start_offset_sec, info.start_offset_sec, false);
        }
        (0.0, 0.0, false)
    }

    fn pick_preferred_audio_index(&self, tracks: &[AudioTrackMeta]) -> usize {
        if tracks.is_empty() {
            return 0;
        }
        let (p1_raw, p2_raw) = self
            .lang_priorities
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| ("Español".into(), "English".into()));
        let p1 = canonical_language_name(Some(&p1_raw), None);
        let p2 = canonical_language_name(Some(&p2_raw), None);

        if !p1.is_empty() {
            if let Some(t) = tracks.iter().find(|t| {
                canonical_language_name(Some(&t.language), Some(&t.label)) == p1
            }) {
                return t.index;
            }
        }
        if !p2.is_empty() {
            if let Some(t) = tracks.iter().find(|t| {
                canonical_language_name(Some(&t.language), Some(&t.label)) == p2
            }) {
                return t.index;
            }
        }
        tracks[0].index
    }

    fn choose_mode(&self, meta: &ProbedMediaMeta, source: &MediaInputSource) -> PipelineMode {
        if self.force_compat_h264.load(Ordering::Relaxed) {
            return PipelineMode::Transcode1080p;
        }

        // YouTube sources MUST use HLS pipeline (NOT DirectPlay) because:
        // 1. P2P WebRTC Swarm in watch/player.js only works over HLS segments (.m4s)
        // 2. DirectPlay would saturate host's Cloudflare tunnel for all guests
        // 3. Subtitles (CC) only work with HLS pipeline
        let is_youtube = matches!(source, MediaInputSource::DualHttpUrl { .. } | MediaInputSource::HttpUrl { is_youtube: true, .. });
        if is_youtube {
            // Check if video/audio codecs are compatible with remux (H.264/AAC)
            // If VP9/Opus or other non-standard codecs, force transcode to H.264/AAC
            let vc = meta.video_codec.as_str();
            let ac = meta.audio_tracks.first().map(|a| a.codec.as_str()).unwrap_or("");
            let is_h264 = matches!(vc, "h264" | "avc1");
            let is_aac = matches!(ac, "aac" | "mp4a");
            let is_8bit = is_standard_8bit_yuv420(
                meta.video_pix_fmt.as_deref(),
                meta.video_profile.as_deref(),
            );
            let bitrate_ok = meta.bitrate_bps == 0 || meta.bitrate_bps <= REMUX_MAX_BITRATE_BPS;

            if is_h264 && is_aac && is_8bit && bitrate_ok {
                return PipelineMode::Remux;
            } else {
                // Force transcode for VP9, Opus, HEVC, or high bitrate
                return PipelineMode::Transcode1080p;
            }
        }

        let vc = meta.video_codec.as_str();
        let is_8bit = is_standard_8bit_yuv420(
            meta.video_pix_fmt.as_deref(),
            meta.video_profile.as_deref(),
        );
        let fmt = meta.format_name.as_deref().unwrap_or("");
        let is_mp4_webm = fmt.contains("mp4") || fmt.contains("mov") || fmt.contains("webm");
        let direct_video_ok = matches!(vc, "h264" | "avc1" | "vp8" | "vp9") && is_8bit;
        let single_compatible_audio = meta.audio_tracks.len() <= 1
            && meta
                .audio_tracks
                .first()
                .map_or(true, |a| matches!(a.codec.as_str(), "aac" | "mp3" | "opus" | "vorbis") && a.channels <= 2);
        let bitrate_ok_direct = meta.bitrate_bps == 0 || meta.bitrate_bps <= DIRECT_PLAY_MAX_BITRATE_BPS;

        // Direct Play (0 FFmpeg) for browser-native MP4/WebM with <=1 compatible audio & no embedded subs to burn/extract
        if is_mp4_webm
            && direct_video_ok
            && single_compatible_audio
            && bitrate_ok_direct
            && meta.subtitle_tracks.is_empty()
            && !matches!(source, MediaInputSource::Torrent { .. })
        {
            return PipelineMode::DirectPlay;
        }

        let is_h264 = matches!(vc, "h264" | "avc1") && is_8bit;
        let is_hevc = matches!(vc, "hevc" | "h265") && ALLOW_HEVC_GLOBAL.load(Ordering::Relaxed);
        let bitrate_ok_remux = meta.bitrate_bps == 0 || meta.bitrate_bps <= REMUX_MAX_BITRATE_BPS;
        if (is_h264 || is_hevc) && bitrate_ok_remux {
            return PipelineMode::Remux;
        }

        PipelineMode::Transcode1080p
    }

    fn paced_input_url(&self, epoch: u32) -> String {
        format!(
            "http://127.0.0.1:{}/internal/pace/{}/{}",
            self.control_port, self.room_token, epoch
        )
    }

    fn ingest_base_url(&self, epoch: u32) -> String {
        format!(
            "http://127.0.0.1:{}/internal/hls/{}/{}",
            self.control_port, self.room_token, epoch
        )
    }

    fn sub_ingest_url(&self, epoch: u32, sub_idx: usize) -> String {
        format!(
            "http://127.0.0.1:{}/internal/sub/{}/{}/{}",
            self.control_port, self.room_token, epoch, sub_idx
        )
    }

    pub async fn start(
        self: &Arc<Self>,
        source: MediaInputSource,
        source_url_raw: String,
        start_offset_sec: f64,
        cancel: &CancellationToken,
    ) -> Result<HlsSessionInfo, String> {
        *self.source.write().unwrap() = Some(source.clone());
        *self.source_url_raw.write().unwrap() = Some(source_url_raw);
        self.force_compat_h264.store(false, Ordering::Relaxed);
        self.suspended_idle_paused.store(false, Ordering::Relaxed);

        let probe_epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        // Probe directly through local file path if local, else through our internal pace endpoint
        let (probe_target, probe_tok) = match &source {
            MediaInputSource::LocalFile { path } => (path.to_string_lossy().into_owned(), None),
            _ => (self.paced_input_url(probe_epoch), Some(self.auth_token.as_str())),
        };

        let meta = probe_media_source(&self.guard, &probe_target, probe_tok, cancel).await?;
        let chosen_audio = self.pick_preferred_audio_index(&meta.audio_tracks);
        *self.selected_audio_idx.write().unwrap() = chosen_audio;
        *self.meta.write().unwrap() = Some(meta.clone());

        self.launch_epoch(start_offset_sec.max(0.0), false, cancel)
            .await
    }

    pub async fn seek(
        self: &Arc<Self>,
        target_sec: f64,
        cancel: &CancellationToken,
    ) -> Result<HlsSessionInfo, String> {
        self.suspended_idle_paused.store(false, Ordering::Relaxed);
        self.launch_epoch(target_sec.max(0.0), true, cancel).await
    }

    pub async fn switch_audio(
        self: &Arc<Self>,
        audio_index: usize,
        resume_sec: f64,
        cancel: &CancellationToken,
    ) -> Result<HlsSessionInfo, String> {
        *self.selected_audio_idx.write().unwrap() = audio_index;
        self.launch_epoch(resume_sec.max(0.0), true, cancel).await
    }

    pub async fn force_compat_transcode(
        self: &Arc<Self>,
        resume_sec: f64,
        cancel: &CancellationToken,
    ) -> Result<HlsSessionInfo, String> {
        self.force_compat_h264.store(true, Ordering::Relaxed);
        self.launch_epoch(resume_sec.max(0.0), true, cancel).await
    }

    async fn launch_epoch(
        self: &Arc<Self>,
        start_offset_sec: f64,
        is_seek: bool,
        external_cancel: &CancellationToken,
    ) -> Result<HlsSessionInfo, String> {
        let meta = self
            .meta
            .read()
            .unwrap()
            .clone()
            .ok_or_else(|| "No hay metadatos de vídeo cargados.".to_string())?;
        let source = self
            .source
            .read()
            .unwrap()
            .clone()
            .ok_or_else(|| "No hay fuente activa.".to_string())?;

        // Bump epoch FIRST so any earlier in-flight seek, governor, ffprobe, or librqbit stream is instantly invalidated
        let current_epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        let spawn_cancel = external_cancel.child_token();
        {
            let _proc_guard = self.proc_lock.lock().await;
            if self.current_epoch() != current_epoch || spawn_cancel.is_cancelled() {
                return Err("__CINEMACORD_CANCELLED__".to_string());
            }
            self.stop_process_and_governor().await;
            *self.active_cancel.lock().unwrap() = Some(spawn_cancel.clone());
        }

        let mode = self.choose_mode(&meta, &source);
        if mode == PipelineMode::DirectPlay {
            let extra = self.extra_subtitles.read().unwrap().clone();
            let mut subs = meta.subtitle_tracks.clone();
            subs.extend(extra);
            let info = HlsSessionInfo {
                epoch: current_epoch,
                mode: PipelineMode::DirectPlay,
                encoder: "direct".to_string(),
                active_audio_index: Some(*self.selected_audio_idx.read().unwrap()),
                video_codec: Some(meta.video_codec.clone()),
                video_profile: meta.video_profile.clone(),
                video_pix_fmt: meta.video_pix_fmt.clone(),
                direct_media_url: Some(format!("/media/{}/{}/stream", self.room_token, current_epoch)),
                start_offset_sec: 0.0,
                min_available_sec: None,
                duration_sec: meta.duration,
                width: meta.width,
                height: meta.height,
                bitrate_bps: meta.bitrate_bps,
                audio_tracks: meta.audio_tracks.clone(),
                subtitle_tracks: subs,
                ending_start_sec: meta.ending_start_sec,
                ready: true,
                error: None,
            };
            *self.session_info.write().unwrap() = Some(info.clone());
            return Ok(info);
        }

        let ffmpeg = find_media_binary("ffmpeg")
            .await
            .ok_or_else(|| "No se encontró ffmpeg. Instala FFmpeg en el equipo.".to_string())?;

        let encoder = if mode == PipelineMode::Remux {
            "copy".to_string()
        } else {
            probe_best_h264_encoder(&self.guard).await
        };

        let mut attempts: Vec<(&str, bool)> = Vec::new();
        if mode == PipelineMode::Remux {
            attempts.push(("copy", false));
        } else if encoder == "h264_nvenc" {
            attempts.push(("h264_nvenc", true));
            attempts.push(("h264_nvenc", false));
            attempts.push(("libx264", false));
        } else if encoder != "libx264" {
            attempts.push((encoder.as_str(), false));
            attempts.push(("libx264", false));
        } else {
            attempts.push(("libx264", false));
        }

        let mut last_err = String::from("Error iniciando FFmpeg");
        for (enc, cuda_hw) in attempts {
            if spawn_cancel.is_cancelled() || self.current_epoch() != current_epoch {
                return Err("__CINEMACORD_CANCELLED__".to_string());
            }
            match self
                .run_hls_ffmpeg(
                    &ffmpeg,
                    &meta,
                    &source,
                    start_offset_sec,
                    current_epoch,
                    mode,
                    enc,
                    cuda_hw,
                    is_seek,
                    &spawn_cancel,
                )
                .await
            {
                Ok(info) => return Ok(info),
                Err(e) => {
                    if spawn_cancel.is_cancelled() || self.current_epoch() != current_epoch {
                        return Err("__CINEMACORD_CANCELLED__".to_string());
                    }
                    warn!("FFmpeg attempt enc={} cuda={} failed: {}", enc, cuda_hw, e);
                    last_err = e;
                }
            }
        }
        Err(last_err)
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_hls_ffmpeg(
        self: &Arc<Self>,
        ffmpeg: &Path,
        meta: &ProbedMediaMeta,
        source: &MediaInputSource,
        start_offset_sec: f64,
        current_epoch: u32,
        mode: PipelineMode,
        encoder: &str,
        use_cuda_hw: bool,
        is_seek: bool,
        cancel: &CancellationToken,
    ) -> Result<HlsSessionInfo, String> {
        let paced_url = self.paced_input_url(current_epoch);
        let mut effective_start_sec = start_offset_sec;

        // For YouTube DualHttpUrl, we use direct URLs and probe them for keyframes
        // For other sources, use the paced endpoint
        let is_youtube_dual = matches!(source, MediaInputSource::DualHttpUrl { .. });
        let probe_url = if is_youtube_dual {
            if let MediaInputSource::DualHttpUrl { video_url, .. } = source {
                video_url.clone()
            } else {
                paced_url.clone()
            }
        } else {
            paced_url.clone()
        };

        if mode == PipelineMode::Remux && start_offset_sec > 0.5 {
            if let Some(kf) = probe_preceding_keyframe_sec(
                &self.guard,
                &probe_url,
                Some(&self.auth_token),
                start_offset_sec,
                cancel,
            )
            .await
            {
                effective_start_sec = kf;
            }
            if cancel.is_cancelled() || self.current_epoch() != current_epoch {
                return Err("__CINEMACORD_CANCELLED__".to_string());
            }
        }

        let store = Arc::new(RamHlsStore::new(
            current_epoch,
            effective_start_sec,
            meta.duration,
            self.ram_cap_bytes,
        ));

        let selected_idx = *self.selected_audio_idx.read().unwrap();
        let chosen_audio = meta
            .audio_tracks
            .iter()
            .find(|t| t.index == selected_idx)
            .or_else(|| meta.audio_tracks.iter().find(|t| t.is_default))
            .or_else(|| meta.audio_tracks.first())
            .cloned();
        if let Some(a) = &chosen_audio {
            *self.selected_audio_idx.write().unwrap() = a.index;
        }

        let auth_hdr = format!("X-CinemaCord-Token: {}\r\n", self.auth_token);
        let mut args: Vec<String> = vec![
            "-hide_banner".into(),
            "-loglevel".into(),
            "warning".into(),
            "-fflags".into(),
            "+discardcorrupt+fastseek".into(),
            "-avoid_negative_ts".into(),
            "make_zero".into(),
            "-headers".into(),
            auth_hdr.clone(),
            "-seekable".into(),
            "1".into(),
            "-rw_timeout".into(),
            "45000000".into(),
            "-reconnect".into(),
            "1".into(),
            "-reconnect_streamed".into(),
            "1".into(),
            "-reconnect_on_network_error".into(),
            "1".into(),
            "-reconnect_on_http_error".into(),
            "4xx,5xx".into(),
            "-reconnect_delay_max".into(),
            "2".into(),
        ];

        // Handle input arguments based on source type
        let (input_args, video_map, audio_map) = match source {
            MediaInputSource::DualHttpUrl { video_url, audio_url } => {
                // For YouTube dual URL: two inputs with -ss before each, map video from input 0, audio from input 1
                let mut input_args = Vec::new();

                // Add googlevideo.com specific headers for both video and audio URLs
                // These must be set before each -i for the respective input
                let is_googlevideo = video_url.contains("googlevideo.com") || audio_url.contains("googlevideo.com");
                let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

                if effective_start_sec > 0.5 {
                    if mode == PipelineMode::Remux {
                        input_args.push("-noaccurate_seek".into());
                        let target = if effective_start_sec < start_offset_sec {
                            effective_start_sec + 0.04
                        } else {
                            effective_start_sec
                        };
                        // -ss before BOTH inputs
                        input_args.push("-ss".into());
                        input_args.push(format!("{:.3}", target));
                    } else {
                        input_args.push("-ss".into());
                        input_args.push(format!("{:.3}", effective_start_sec));
                    }
                }
                input_args.extend([
                    "-analyzeduration".into(),
                    if is_seek { "400000" } else { "800000" }.into(),
                    "-probesize".into(),
                    if is_seek { "500000" } else { "1000000" }.into(),
                ]);
                if mode == PipelineMode::Transcode1080p && use_cuda_hw {
                    input_args.extend([
                        "-hwaccel".into(),
                        "cuda".into(),
                        "-hwaccel_output_format".into(),
                        "cuda".into(),
                    ]);
                }
                // Input 0: video - add headers before -i for googlevideo.com
                if is_googlevideo {
                    input_args.extend([
                        "-user_agent".into(),
                        ua.to_string(),
                        "-reconnect".into(),
                        "1".into(),
                        "-reconnect_streamed".into(),
                        "1".into(),
                        "-reconnect_on_network_error".into(),
                        "1".into(),
                        "-reconnect_on_http_error".into(),
                        "4xx,5xx".into(),
                    ]);
                }
                input_args.extend(["-i".into(), video_url.clone()]);
                // -ss before second input
                if effective_start_sec > 0.5 {
                    if mode == PipelineMode::Remux {
                        input_args.push("-noaccurate_seek".into());
                        let target = if effective_start_sec < start_offset_sec {
                            effective_start_sec + 0.04
                        } else {
                            effective_start_sec
                        };
                        input_args.push("-ss".into());
                        input_args.push(format!("{:.3}", target));
                    } else {
                        input_args.push("-ss".into());
                        input_args.push(format!("{:.3}", effective_start_sec));
                    }
                }
                input_args.extend([
                    "-analyzeduration".into(),
                    if is_seek { "400000" } else { "800000" }.into(),
                    "-probesize".into(),
                    if is_seek { "500000" } else { "1000000" }.into(),
                ]);
                // Input 1: audio - add headers before -i for googlevideo.com
                if is_googlevideo {
                    input_args.extend([
                        "-user_agent".into(),
                        ua.to_string(),
                        "-reconnect".into(),
                        "1".into(),
                        "-reconnect_streamed".into(),
                        "1".into(),
                        "-reconnect_on_network_error".into(),
                        "1".into(),
                        "-reconnect_on_http_error".into(),
                        "4xx,5xx".into(),
                    ]);
                }
                input_args.extend(["-i".into(), audio_url.clone()]);

                (input_args, "0:v:0".to_string(), "1:a:0".to_string())
            }
            _ => {
                // Standard single input (Torrent, LocalFile, HttpUrl)
                let mut input_args = Vec::new();
                if effective_start_sec > 0.5 {
                    if mode == PipelineMode::Remux {
                        input_args.push("-noaccurate_seek".into());
                        let target = if effective_start_sec < start_offset_sec {
                            effective_start_sec + 0.04
                        } else {
                            effective_start_sec
                        };
                        input_args.push("-ss".into());
                        input_args.push(format!("{:.3}", target));
                    } else {
                        input_args.push("-ss".into());
                        input_args.push(format!("{:.3}", effective_start_sec));
                    }
                }
                input_args.extend([
                    "-analyzeduration".into(),
                    if is_seek { "400000" } else { "800000" }.into(),
                    "-probesize".into(),
                    if is_seek { "500000" } else { "1000000" }.into(),
                ]);
                if mode == PipelineMode::Transcode1080p && use_cuda_hw {
                    input_args.extend([
                        "-hwaccel".into(),
                        "cuda".into(),
                        "-hwaccel_output_format".into(),
                        "cuda".into(),
                    ]);
                }
                // Add the input URL (paced endpoint for single input)
                input_args.extend(["-i".into(), paced_url.clone()]);
                let audio_index = chosen_audio.as_ref().map(|a| a.index).unwrap_or(0);
                (input_args, "0:v:0".to_string(), format!("0:a:{}", audio_index))
            }
        };

        args.extend(input_args);
        // Map video and audio from appropriate inputs
        args.extend(["-map".into(), video_map]);
        args.extend(["-map".into(), audio_map]);

        // Handle audio encoding for dual URL case - after "-map 0:v:0 -map 1:a:0", audio is output stream a:0
        let audio_codec_arg = if is_youtube_dual {
            // For dual URL, audio from input 1 becomes output stream a:0 (second mapped stream)
            if chosen_audio.as_ref().map(|a| a.codec == "aac" && a.channels <= 2).unwrap_or(false) {
                vec!["-c:a:0".into(), "copy".into()]
            } else {
                vec![
                    "-c:a:0".into(),
                    "aac".into(),
                    "-filter:a:0".into(),
                    "aresample=async=1".into(),
                    "-ar:a:0".into(),
                    "48000".into(),
                    "-ac:a:0".into(),
                    "2".into(),
                    "-b:a:0".into(),
                    "192k".into(),
                ]
            }
        } else {
            // Standard single input
            if let Some(a) = &chosen_audio {
                if a.codec == "aac" && a.channels <= 2 {
                    vec!["-c:a:0".into(), "copy".into()]
                } else {
                    vec![
                        "-c:a:0".into(),
                        "aac".into(),
                        "-filter:a:0".into(),
                        "aresample=async=1".into(),
                        "-ar:a:0".into(),
                        "48000".into(),
                        "-ac:a:0".into(),
                        "2".into(),
                        "-b:a:0".into(),
                        "192k".into(),
                    ]
                }
            } else {
                vec![]
            }
        };

        args.extend(audio_codec_arg);

        if mode == PipelineMode::Remux {
            args.extend(["-c:v".into(), "copy".into()]);
            if matches!(meta.video_codec.as_str(), "hevc" | "h265") {
                args.extend(["-tag:v".into(), "hvc1".into()]);
            }
        } else {
            let needs_scale = meta.height > 1080;
            let safe_fps = if meta.fps > 5.0 && meta.fps <= 120.0 {
                meta.fps
            } else {
                24.0
            };
            let gop = ((safe_fps * HLS_SEGMENT_SECONDS).round() as u32).clamp(48, 120);
            if use_cuda_hw {
                args.extend([
                    "-vf".into(),
                    if needs_scale {
                        "scale_cuda=-2:1080:format=nv12"
                    } else {
                        "scale_cuda=format=nv12"
                    }
                    .into(),
                ]);
            } else {
                args.extend([
                    "-vf".into(),
                    if needs_scale {
                        "scale=-2:'min(1080,trunc(ih/2)*2)':flags=bilinear,format=yuv420p"
                    } else {
                        "scale='trunc(iw/2)*2':'trunc(ih/2)*2':flags=bilinear,format=yuv420p"
                    }
                    .into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }

            args.extend(["-c:v".into(), encoder.into()]);
            match encoder {
                "h264_nvenc" => args.extend([
                    "-preset".into(),
                    "p4".into(),
                    "-tune".into(),
                    "hq".into(),
                    "-profile:v".into(),
                    "high".into(),
                    "-rc".into(),
                    "vbr".into(),
                    "-cq".into(),
                    "21".into(),
                ]),
                "h264_qsv" => args.extend([
                    "-preset".into(),
                    "veryfast".into(),
                    "-profile:v".into(),
                    "high".into(),
                    "-global_quality".into(),
                    "22".into(),
                ]),
                "h264_amf" => args.extend([
                    "-quality".into(),
                    "balanced".into(),
                    "-profile:v".into(),
                    "high".into(),
                    "-rc".into(),
                    "vbr_latency".into(),
                ]),
                "h264_videotoolbox" => args.extend([
                    "-profile:v".into(),
                    "high".into(),
                    "-realtime".into(),
                    "1".into(),
                    "-q:v".into(),
                    "65".into(),
                ]),
                "h264_vaapi" => args.extend([
                    "-profile:v".into(),
                    "high".into(),
                    "-qp".into(),
                    "22".into(),
                ]),
                _ => args.extend([
                    "-preset".into(),
                    "superfast".into(),
                    "-threads".into(),
                    "4".into(),
                    "-profile:v".into(),
                    "high".into(),
                    "-level:v".into(),
                    "4.1".into(),
                    "-crf".into(),
                    "22".into(),
                ]),
            }

            args.extend([
                "-b:v".into(),
                format!("{}k", TARGET_TRANSCODE_KBPS),
                "-maxrate".into(),
                format!("{}k", (TARGET_TRANSCODE_KBPS as f64 * 1.15).round() as u64),
                "-bufsize".into(),
                format!("{}k", TARGET_TRANSCODE_KBPS * 2),
                "-g".into(),
                gop.to_string(),
                "-keyint_min".into(),
                gop.to_string(),
                "-sc_threshold".into(),
                "0".into(),
                "-max_muxing_queue_size".into(),
                "1024".into(),
            ]);
        }

        let stream_map = if chosen_audio.is_some() {
            "v:0,a:0,name:video"
        } else {
            "v:0,name:video"
        };

        // Direct HTTP PUT ingestion straight into Rust's zero-copy RamHlsStore (0 bytes on SSD!)
        let base_ingest = self.ingest_base_url(current_epoch);
        let seg_pattern = format!("{}/%v/seg_%05d.m4s", base_ingest);
        let pl_pattern = format!("{}/%v/index.m3u8", base_ingest);

        args.extend([
            "-flush_packets".into(),
            "1".into(),
            "-muxdelay".into(),
            "0".into(),
            "-muxpreload".into(),
            "0".into(),
            "-max_delay".into(),
            "250000".into(),
            "-max_interleave_delta".into(),
            "500000".into(),
            "-f".into(),
            "hls".into(),
            "-hls_playlist_type".into(),
            "event".into(),
            "-hls_time".into(),
            format!("{}", HLS_SEGMENT_SECONDS as u32),
            "-hls_list_size".into(),
            "0".into(),
            "-hls_flags".into(),
            "independent_segments".into(),
            "-hls_segment_type".into(),
            "fmp4".into(),
            "-hls_fmp4_init_filename".into(),
            "init.mp4".into(),
            "-hls_segment_filename".into(),
            seg_pattern,
            "-master_pl_name".into(),
            "master.m3u8".into(),
            "-var_stream_map".into(),
            stream_map.into(),
            "-method".into(),
            "PUT".into(),
            "-http_persistent".into(),
            "1".into(),
            "-headers".into(),
            auth_hdr.clone(),
            pl_pattern,
        ]);

        // Side-tap embedded text subtitles directly into RAM via streaming HTTP POST (0 disk!)
        for st in meta
            .subtitle_tracks
            .iter()
            .filter(|s| s.origin == "embedded" && s.index.is_some())
            .take(12)
        {
            if let Some(sidx) = st.index {
                args.extend([
                    "-map".into(),
                    format!("0:s:{}?", sidx),
                    "-vn".into(),
                    "-an".into(),
                    "-c:s".into(),
                    "webvtt".into(),
                    "-flush_packets".into(),
                    "1".into(),
                    "-f".into(),
                    "webvtt".into(),
                    "-method".into(),
                    "POST".into(),
                    "-chunked_post".into(),
                    "1".into(),
                    "-headers".into(),
                    auth_hdr.clone(),
                    self.sub_ingest_url(current_epoch, sidx),
                ]);
            }
        }

        let mut cmd = Command::new(ffmpeg);
        cmd.kill_on_drop(true);
        cmd.args(&args)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped());
        ProcessGuard::prepare_command(&mut cmd);

        // Atomically verify epoch ownership, swap store, kill any prior attempt's FFmpeg, and spawn the new child
        let info_out = {
            let _proc_guard = self.proc_lock.lock().await;
            if cancel.is_cancelled() || self.current_epoch() != current_epoch {
                return Err("__CINEMACORD_CANCELLED__".to_string());
            }
            if let Some(c) = self.governor_cancel.lock().unwrap().take() {
                c.cancel();
            }
            self.kill_ffmpeg_only().await;
            let _ = self.pace_tx.send(false);
            *self.store.write().unwrap() = Some(store.clone());

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("No se pudo arrancar FFmpeg: {}", e))?;
            self.guard.assign_tokio_child(&child);

            self.stderr_tail.lock().unwrap().clear();
            if let Some(stderr) = child.stderr.take() {
                let tail = self.stderr_tail.clone();
                tokio::spawn(async move {
                    let mut lines = BufReader::new(stderr).lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        let trimmed = line.trim().to_string();
                        if !trimmed.is_empty() {
                            let mut g = tail.lock().unwrap();
                            g.push(trimmed);
                            if g.len() > 25 {
                                g.remove(0);
                            }
                        }
                    }
                });
            }

            *self.ffmpeg_child.lock().await = Some(child);

            let extra_subs = self.extra_subtitles.read().unwrap().clone();
            let mut all_subs = meta.subtitle_tracks.clone();
            all_subs.extend(extra_subs);

            let out_w = if mode == PipelineMode::Transcode1080p && meta.height > 1080 {
                ((meta.width as f64 / meta.height as f64) * 1080.0).round() as u32
            } else {
                meta.width
            };
            let out_h = if mode == PipelineMode::Transcode1080p && meta.height > 1080 {
                1080
            } else {
                meta.height
            };

            let info = HlsSessionInfo {
                epoch: current_epoch,
                mode,
                encoder: encoder.to_string(),
                active_audio_index: Some(*self.selected_audio_idx.read().unwrap()),
                video_codec: Some(if mode == PipelineMode::Transcode1080p {
                    "h264".to_string()
                } else {
                    meta.video_codec.clone()
                }),
                video_profile: if mode == PipelineMode::Transcode1080p {
                    Some("high".to_string())
                } else {
                    meta.video_profile.clone()
                },
                video_pix_fmt: if mode == PipelineMode::Transcode1080p {
                    Some("yuv420p".to_string())
                } else {
                    meta.video_pix_fmt.clone()
                },
                direct_media_url: None,
                start_offset_sec: effective_start_sec,
                min_available_sec: Some(effective_start_sec),
                duration_sec: meta.duration,
                width: out_w,
                height: out_h,
                bitrate_bps: if mode == PipelineMode::Transcode1080p {
                    TARGET_TRANSCODE_KBPS * 1000
                } else {
                    meta.bitrate_bps
                },
                audio_tracks: meta.audio_tracks.clone(),
                subtitle_tracks: all_subs,
                ending_start_sec: meta.ending_start_sec,
                ready: false,
                error: None,
            };
            *self.session_info.write().unwrap() = Some(info.clone());
            self.start_governor(store.clone(), current_epoch, effective_start_sec);
            info
        };
        let mut info = info_out;

        // Wait event-driven (zero 60ms disk polling!) for first segments to land in RamHlsStore
        let min_segs = if start_offset_sec > 0.5 { 3 } else { 2 };
        let timeout_ms = if start_offset_sec > 0.5 { 24_000 } else { 20_000 };
        let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms);

        loop {
            if cancel.is_cancelled() || self.current_epoch() != current_epoch {
                // CRITICAL: only stop if THIS epoch is still the active one; never assassinate a newer seek's FFmpeg!
                self.stop_if_epoch(current_epoch).await;
                return Err("__CINEMACORD_CANCELLED__".to_string());
            }
            if store.has_master_and_segments(min_segs) {
                break;
            }
            // Check if FFmpeg exited prematurely
            {
                let mut child_g = self.ffmpeg_child.lock().await;
                if self.current_epoch() != current_epoch {
                    return Err("__CINEMACORD_CANCELLED__".to_string());
                }
                if let Some(c) = child_g.as_mut() {
                    if let Ok(Some(st)) = c.try_wait() {
                        *child_g = None;
                        if !store.has_master_and_segments(1) {
                            let msg = self
                                .stderr_tail
                                .lock()
                                .unwrap()
                                .iter()
                                .rev()
                                .take(3)
                                .cloned()
                                .collect::<Vec<_>>()
                                .into_iter()
                                .rev()
                                .collect::<Vec<_>>()
                                .join(" | ");
                            return Err(if msg.is_empty() {
                                format!("FFmpeg salió con código {:?}", st.code())
                            } else {
                                msg
                            });
                        }
                        break;
                    }
                }
            }

            let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
            if rem.is_zero() {
                self.stop_if_epoch(current_epoch).await;
                return Err("Tiempo de espera agotado generando el primer segmento HLS.".to_string());
            }
            tokio::select! {
                _ = cancel.cancelled() => {
                    self.stop_if_epoch(current_epoch).await;
                    return Err("__CINEMACORD_CANCELLED__".to_string());
                }
                _ = store.notify.notified() => {}
                _ = tokio::time::sleep(rem.min(Duration::from_millis(250))) => {}
            }
        }

        if self.current_epoch() != current_epoch || cancel.is_cancelled() {
            return Err("__CINEMACORD_CANCELLED__".to_string());
        }
        info.ready = true;
        *self.session_info.write().unwrap() = Some(info.clone());
        Ok(info)
    }

    fn start_governor(
        self: &Arc<Self>,
        store: Arc<RamHlsStore>,
        expected_epoch: u32,
        start_offset_sec: f64,
    ) {
        let cancel = CancellationToken::new();
        if let Some(prev) = self.governor_cancel.lock().unwrap().replace(cancel.clone()) {
            prev.cancel();
        }

        let this = Arc::clone(self);
        tokio::spawn(async move {
            let mut last_gen_end = start_offset_sec;
            let mut last_progress_ms = now_ms();
            let mut paused_since_ms = 0u64;
            let mut tick_count = 0u64;
            let mut interval = tokio::time::interval(Duration::from_millis(HLS_GOVERNOR_TICK_MS));

            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = interval.tick() => {}
                }
                if this.current_epoch() != expected_epoch {
                    break;
                }
                tick_count += 1;

                let (cursor_raw, paused) = this
                    .cursor_provider
                    .read()
                    .ok()
                    .and_then(|g| g.as_ref().map(|f| f()))
                    .unwrap_or((start_offset_sec, false));
                let cursor_sec = cursor_raw.max(start_offset_sec);
                let gen_end = store.generated_end_sec();
                let dur = this
                    .meta
                    .read()
                    .ok()
                    .and_then(|g| g.as_ref().map(|m| m.duration))
                    .unwrap_or(0.0);
                let ended = store.has_playlist_ended() && (dur <= 0.0 || gen_end >= dur - 15.0);
                let ahead_sec = gen_end - cursor_sec;
                let ram_bytes = store.total_ram_bytes();

                if gen_end > last_gen_end + 0.5 {
                    last_gen_end = gen_end;
                    last_progress_ms = now_ms();
                } else if ahead_sec >= 35.0 {
                    last_progress_ms = now_ms();
                }

                // Adaptive hysteresis pacing (time + RAM budget)
                let ready = this
                    .session_info
                    .read()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.ready))
                    .unwrap_or(false);
                let ram_high = store.max_ram_bytes * 78 / 100;
                let ram_low = store.max_ram_bytes * 60 / 100;
                let cur_throttled = *this.pace_rx.borrow();

                let next_throttled = if !ready || ended {
                    false
                } else if cur_throttled {
                    let below_time = ahead_sec < HLS_AHEAD_LOW_SEC;
                    let below_ram = ram_bytes < ram_low || ahead_sec < 25.0;
                    !(below_time && below_ram)
                } else {
                    ahead_sec >= HLS_AHEAD_HIGH_SEC || (ram_bytes >= ram_high && ahead_sec >= 35.0)
                };
                if next_throttled != cur_throttled {
                    let _ = this.pace_tx.send(next_throttled);
                }

                if paused {
                    if paused_since_ms == 0 {
                        paused_since_ms = now_ms();
                    }
                    if now_ms().saturating_sub(paused_since_ms) >= IDLE_PAUSE_STOP_MS
                        && gen_end >= cursor_sec + 20.0
                    {
                        let has_proc = this.ffmpeg_child.lock().await.is_some();
                        if has_proc {
                            this.suspended_idle_paused.store(true, Ordering::Relaxed);
                            this.kill_ffmpeg_only().await;
                        }
                    }
                } else {
                    paused_since_ms = 0;
                    let has_proc = {
                        let mut g = this.ffmpeg_child.lock().await;
                        if let Some(c) = g.as_mut() {
                            if let Ok(Some(st)) = c.try_wait() {
                                *g = None;
                                if !ended && (dur <= 0.0 || gen_end < dur - 15.0) {
                                    let tail = this
                                        .stderr_tail
                                        .lock()
                                        .map(|t| t.iter().rev().take(4).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" | "))
                                        .unwrap_or_default();
                                    warn!(
                                        "FFmpeg exited early: code={:?} gen_end={:.1}s/{:.1}s tail={}",
                                        st.code(),
                                        gen_end,
                                        dur,
                                        tail
                                    );
                                }
                                false
                            } else {
                                true
                            }
                        } else {
                            false
                        }
                    };
                    let stalled_ms = now_ms().saturating_sub(last_progress_ms);
                    let near_end = dur > 0.0 && gen_end >= dur - 6.0;
                    let hung_or_died =
                        (!has_proc && ahead_sec < 22.0) || (stalled_ms >= HLS_STALL_TIMEOUT_MS && ahead_sec < 12.0);
                    if (ready || (!has_proc && stalled_ms >= 10_000))
                        && !ended
                        && !near_end
                        && !this.suspended_idle_paused.load(Ordering::Relaxed)
                        && hung_or_died
                    {
                        if let Some(handler) = this.stall_handler.read().ok().and_then(|g| g.clone()) {
                            let resume_at = (cursor_sec.min(gen_end) - 1.0).max(start_offset_sec);
                            handler(resume_at);
                            break;
                        }
                    }
                }

                if tick_count % 2 == 0 {
                    store.prune_old_segments(cursor_sec);
                }
            }
        });
    }

    pub async fn extract_embedded_subtitle_vtt(&self, sub_idx: usize) -> Result<String, String> {
        let offset = self
            .session_info
            .read()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.start_offset_sec))
            .unwrap_or(0.0);

        if let Some(store) = self.store.read().ok().and_then(|g| g.clone()) {
            for _ in 0..8 {
                if let Some(raw) = store.read_live_sub_vtt(sub_idx) {
                    return Ok(shift_webvtt_timestamps(&raw, offset));
                }
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
        }
        // Return valid empty VTT so player polls live cues cleanly without opening a second torrent reader
        Ok("WEBVTT\n\n".to_string())
    }

    async fn kill_ffmpeg_only(&self) {
        let _ = self.pace_tx.send(false);
        if let Some(mut c) = self.ffmpeg_child.lock().await.take() {
            if let Some(pid) = c.id() {
                ProcessGuard::force_kill_pid(pid);
            }
            let _ = c.kill().await;
        }
    }

    async fn stop_process_and_governor(&self) {
        if let Some(c) = self.governor_cancel.lock().unwrap().take() {
            c.cancel();
        }
        if let Some(c) = self.active_cancel.lock().unwrap().take() {
            c.cancel();
        }
        self.kill_ffmpeg_only().await;
    }

    async fn stop_if_epoch(&self, expected_epoch: u32) {
        let _proc_guard = self.proc_lock.lock().await;
        if self.current_epoch() != expected_epoch {
            return;
        }
        self.stop_process_and_governor().await;
    }

    pub async fn stop(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        let _proc_guard = self.proc_lock.lock().await;
        self.stop_process_and_governor().await;
        if let Some(s) = self.store.write().unwrap().take() {
            s.clear();
        }
        *self.session_info.write().unwrap() = None;
        *self.source.write().unwrap() = None;
        *self.source_url_raw.write().unwrap() = None;
        *self.meta.write().unwrap() = None;
        self.force_compat_h264.store(false, Ordering::Relaxed);
        self.suspended_idle_paused.store(false, Ordering::Relaxed);
    }

    /// Serves a demand-paced HTTP Range response to FFmpeg (or Direct Play) from Torrent / Local / HTTP.
    pub async fn serve_source_range(
        &self,
        range_header: Option<&str>,
        is_head: bool,
        paced: bool,
        expected_epoch: Option<u32>,
    ) -> axum::response::Response {
        use axum::{
            body::Body,
            http::{header, StatusCode},
            response::Response,
        };

        let epoch_guard = expected_epoch.map(|e| (self.epoch.clone(), e));

        let Some(src) = self.get_source() else {
            return Response::builder()
                .status(StatusCode::NOT_FOUND)
                .body(Body::empty())
                .unwrap();
        };

        let is_small_probe = is_small_probe_range(range_header);

        match src {
            MediaInputSource::Torrent { info_hash } => {
                let (mut stream, file_len, filename) = match self.torrent_engine.open_file_stream(&info_hash).await {
                    Ok(v) => v,
                    Err(_) => {
                        return Response::builder()
                            .status(StatusCode::NOT_FOUND)
                            .body(Body::empty())
                            .unwrap();
                    }
                };
                let (status, start, end) = match parse_byte_range(range_header, file_len) {
                    Ok(v) => v,
                    Err(_) => {
                        return Response::builder()
                            .status(StatusCode::RANGE_NOT_SATISFIABLE)
                            .header(header::CONTENT_RANGE, format!("bytes */{}", file_len))
                            .body(Body::empty())
                            .unwrap();
                    }
                };
                let len = if file_len == 0 { 0 } else { end - start + 1 };
                let ct = guess_media_content_type(&filename);
                let mut b = Response::builder()
                    .status(status)
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::CONTENT_TYPE, ct)
                    .header(header::CONTENT_LENGTH, len)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
                if status == StatusCode::PARTIAL_CONTENT {
                    b = b.header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", start, end, file_len));
                }
                if is_head || len == 0 {
                    return b.body(Body::empty()).unwrap();
                }
                if start > 0 {
                    if stream.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                        return Response::builder()
                            .status(StatusCode::INTERNAL_SERVER_ERROR)
                            .body(Body::empty())
                            .unwrap();
                    }
                }
                let paced_stream = PacedAsyncReadStream::new(
                    stream,
                    len,
                    if paced && !is_small_probe {
                        Some(self.pace_receiver())
                    } else {
                        None
                    },
                    epoch_guard,
                );
                b.body(Body::from_stream(paced_stream)).unwrap()
            }
            MediaInputSource::LocalFile { path } => {
                let Ok(meta) = tokio::fs::metadata(&path).await else {
                    return Response::builder()
                        .status(StatusCode::NOT_FOUND)
                        .body(Body::empty())
                        .unwrap();
                };
                if !meta.is_file() {
                    return Response::builder()
                        .status(StatusCode::NOT_FOUND)
                        .body(Body::empty())
                        .unwrap();
                }
                let file_len = meta.len();
                let (status, start, end) = match parse_byte_range(range_header, file_len) {
                    Ok(v) => v,
                    Err(_) => {
                        return Response::builder()
                            .status(StatusCode::RANGE_NOT_SATISFIABLE)
                            .header(header::CONTENT_RANGE, format!("bytes */{}", file_len))
                            .body(Body::empty())
                            .unwrap();
                    }
                };
                let len = if file_len == 0 { 0 } else { end - start + 1 };
                let ct = guess_media_content_type(&path.to_string_lossy());
                let mut b = Response::builder()
                    .status(status)
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::CONTENT_TYPE, ct)
                    .header(header::CONTENT_LENGTH, len)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
                if status == StatusCode::PARTIAL_CONTENT {
                    b = b.header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", start, end, file_len));
                }
                if is_head || len == 0 {
                    return b.body(Body::empty()).unwrap();
                }
                let Ok(mut file) = tokio::fs::File::open(&path).await else {
                    return Response::builder()
                        .status(StatusCode::NOT_FOUND)
                        .body(Body::empty())
                        .unwrap();
                };
                if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                    return Response::builder()
                        .status(StatusCode::INTERNAL_SERVER_ERROR)
                        .body(Body::empty())
                        .unwrap();
                }
                let paced_stream = PacedAsyncReadStream::new(
                    file,
                    len,
                    if paced && !is_small_probe {
                        Some(self.pace_receiver())
                    } else {
                        None
                    },
                    epoch_guard,
                );
                b.body(Body::from_stream(paced_stream)).unwrap()
            }
            MediaInputSource::HttpUrl { url, is_youtube: _ } => {
                let mut req = if is_head {
                    self.http.head(&url)
                } else {
                    self.http.get(&url)
                };
                // Add User-Agent for googlevideo.com (YouTube) URLs
                if url.contains("googlevideo.com") {
                    req = req.header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
                }
                if let Some(rh) = range_header {
                    req = req.header("Range", rh);
                }
                let Ok(up) = req.timeout(Duration::from_secs(30)).send().await else {
                    return Response::builder()
                        .status(StatusCode::BAD_GATEWAY)
                        .body(Body::empty())
                        .unwrap();
                };
                let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::OK);
                let mut b = Response::builder()
                    .status(status)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(header::CACHE_CONTROL, "no-store");
                for h in [
                    header::CONTENT_TYPE,
                    header::CONTENT_LENGTH,
                    header::CONTENT_RANGE,
                    header::ACCEPT_RANGES,
                    header::ETAG,
                    header::LAST_MODIFIED,
                ] {
                    if let Some(v) = up.headers().get(&h) {
                        b = b.header(h, v);
                    }
                }
                if up.headers().get(header::ACCEPT_RANGES).is_none() {
                    b = b.header(header::ACCEPT_RANGES, "bytes");
                }
                if is_head {
                    return b.body(Body::empty()).unwrap();
                }
                let byte_stream = up.bytes_stream();
                if paced && !is_small_probe {
                    let pace_rx = self.pace_receiver();
                    let s = async_stream_paced_http(byte_stream, pace_rx, epoch_guard);
                    b.body(Body::from_stream(s)).unwrap()
                } else {
                    b.body(Body::from_stream(byte_stream)).unwrap()
                }
            }
            MediaInputSource::DualHttpUrl { .. } => {
                // Dual HTTP URLs (YouTube) require FFmpeg to combine video+audio.
                // They should not be accessed directly via /media - use HLS instead.
                return Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(Body::from("Dual HTTP URLs require HLS pipeline. Use /hls endpoint."))
                    .unwrap();
            }
        }
    }
}

fn guess_media_content_type(name: &str) -> &'static str {
    let l = name.to_lowercase();
    if l.ends_with(".mp4") || l.ends_with(".m4v") {
        "video/mp4"
    } else if l.ends_with(".webm") {
        "video/webm"
    } else if l.ends_with(".mkv") {
        "video/x-matroska"
    } else {
        "application/octet-stream"
    }
}

fn is_small_probe_range(range_header: Option<&str>) -> bool {
    let Some(rh) = range_header else { return false };
    let Some(rest) = rh.strip_prefix("bytes=") else { return false };
    let Some((s, e)) = rest.split_once('-') else { return false };
    let (Ok(start), Ok(end)) = (s.trim().parse::<u64>(), e.trim().parse::<u64>()) else {
        return false;
    };
    end >= start && (end - start + 1) <= 4 * 1024 * 1024
}

fn parse_byte_range(
    range_header: Option<&str>,
    file_len: u64,
) -> Result<(axum::http::StatusCode, u64, u64), ()> {
    use axum::http::StatusCode;
    if file_len == 0 {
        return Ok((StatusCode::OK, 0, 0));
    }
    let Some(rh) = range_header else {
        return Ok((StatusCode::OK, 0, file_len - 1));
    };
    let Some(rest) = rh.trim().strip_prefix("bytes=") else {
        return Ok((StatusCode::OK, 0, file_len - 1));
    };
    let first_range = rest.split(',').next().unwrap_or("").trim();
    let Some((raw_start, raw_end)) = first_range.split_once('-') else {
        return Ok((StatusCode::OK, 0, file_len - 1));
    };
    let (start, end) = if raw_start.is_empty() && !raw_end.is_empty() {
        let suffix = raw_end.parse::<u64>().map_err(|_| ())?;
        (file_len.saturating_sub(suffix), file_len - 1)
    } else {
        let s = raw_start.parse::<u64>().map_err(|_| ())?;
        let e = if raw_end.is_empty() {
            file_len - 1
        } else {
            raw_end.parse::<u64>().map_err(|_| ())?.min(file_len - 1)
        };
        (s, e)
    };
    if start >= file_len || end < start {
        return Err(());
    }
    Ok((StatusCode::PARTIAL_CONTENT, start, end))
}

/// Async stream over any `AsyncRead` (librqbit `FileStream` or `tokio::fs::File`) with
/// hysteresis demand-pacing and 6s keepalive drip so FFmpeg's 45s `rw_timeout` never triggers.
struct PacedAsyncReadStream<R: AsyncRead + Unpin + Send + 'static> {
    reader: R,
    remaining: u64,
    pace_rx: Option<watch::Receiver<bool>>,
    epoch_guard: Option<(Arc<AtomicU32>, u32)>,
    last_drip: Instant,
    sleep: Option<Pin<Box<tokio::time::Sleep>>>,
    buf: Vec<u8>,
}

impl<R: AsyncRead + Unpin + Send + 'static> PacedAsyncReadStream<R> {
    fn new(
        reader: R,
        remaining: u64,
        pace_rx: Option<watch::Receiver<bool>>,
        epoch_guard: Option<(Arc<AtomicU32>, u32)>,
    ) -> Self {
        Self {
            reader,
            remaining,
            pace_rx,
            epoch_guard,
            last_drip: Instant::now(),
            sleep: None,
            buf: vec![0u8; 256 * 1024],
        }
    }
}

impl<R: AsyncRead + Unpin + Send + 'static> Stream for PacedAsyncReadStream<R> {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.remaining == 0 {
            return Poll::Ready(None);
        }
        if let Some((ref atom, expected)) = self.epoch_guard {
            if atom.load(Ordering::Relaxed) != expected {
                self.remaining = 0;
                return Poll::Ready(None);
            }
        }

        if let Some(rx) = &self.pace_rx {
            let throttled = *rx.borrow();
            if throttled && self.last_drip.elapsed() < Duration::from_millis(PACED_KEEPALIVE_MS) {
                let wait_for = Duration::from_millis(250);
                if self.sleep.is_none() {
                    self.sleep = Some(Box::pin(tokio::time::sleep(wait_for)));
                }
                if let Some(sl) = self.sleep.as_mut() {
                    match sl.as_mut().poll(cx) {
                        Poll::Pending => return Poll::Pending,
                        Poll::Ready(()) => {
                            self.sleep = None;
                            if let Some((ref atom, expected)) = self.epoch_guard {
                                if atom.load(Ordering::Relaxed) != expected {
                                    self.remaining = 0;
                                    return Poll::Ready(None);
                                }
                            }
                            // Re-check throttle state immediately
                            if *self.pace_rx.as_ref().unwrap().borrow()
                                && self.last_drip.elapsed() < Duration::from_millis(PACED_KEEPALIVE_MS)
                            {
                                let mut next_sl = Box::pin(tokio::time::sleep(wait_for));
                                let _ = next_sl.as_mut().poll(cx);
                                self.sleep = Some(next_sl);
                                return Poll::Pending;
                            }
                        }
                    }
                }
            } else {
                self.sleep = None;
            }
        }

        let to_read = (self.remaining as usize).min(self.buf.len());
        let this = self.get_mut();
        let mut read_buf = tokio::io::ReadBuf::new(&mut this.buf[..to_read]);
        match Pin::new(&mut this.reader).poll_read(cx, &mut read_buf) {
            Poll::Pending => Poll::Pending,
            Poll::Ready(Err(e)) => Poll::Ready(Some(Err(e))),
            Poll::Ready(Ok(())) => {
                let n = read_buf.filled().len();
                if n == 0 {
                    this.remaining = 0;
                    Poll::Ready(None)
                } else {
                    this.remaining = this.remaining.saturating_sub(n as u64);
                    this.last_drip = Instant::now();
                    Poll::Ready(Some(Ok(Bytes::copy_from_slice(&this.buf[..n]))))
                }
            }
        }
    }
}

fn async_stream_paced_http<S>(
    inner: S,
    pace_rx: watch::Receiver<bool>,
    epoch_guard: Option<(Arc<AtomicU32>, u32)>,
) -> impl Stream<Item = Result<Bytes, reqwest::Error>>
where
    S: Stream<Item = Result<Bytes, reqwest::Error>> + Unpin + Send + 'static,
{
    use futures_util::StreamExt;
    futures_util::stream::unfold(
        (inner, pace_rx, epoch_guard, Instant::now()),
        |(mut stream, pace_rx, epoch_guard, mut last_drip)| async move {
            loop {
                if let Some((ref atom, expected)) = epoch_guard {
                    if atom.load(Ordering::Relaxed) != expected {
                        return None;
                    }
                }
                let throttled = *pace_rx.borrow();
                if !throttled || last_drip.elapsed() >= Duration::from_millis(PACED_KEEPALIVE_MS) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            let next = stream.next().await?;
            last_drip = Instant::now();
            Some((next, (stream, pace_rx, epoch_guard, last_drip)))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::detect_ending_chapter_start_sec;
    use serde_json::json;

    #[test]
    fn detects_anime_and_tv_ending_chapters() {
        let chs = vec![
            json!({ "start_time": "0.000", "tags": { "title": "OP" } }),
            json!({ "start_time": "90.000", "tags": { "title": "Part A" } }),
            json!({ "start_time": "1265.500", "tags": { "title": "ED" } }),
            json!({ "start_time": "1355.000", "tags": { "title": "Preview" } }),
        ];
        assert_eq!(detect_ending_chapter_start_sec(&chs, 1380.0), Some(1265.5));

        let no_ed = vec![
            json!({ "start_time": "0.000", "tags": { "title": "Chapter 1" } }),
            json!({ "start_time": "1200.000", "tags": { "title": "Chapter 2" } }),
        ];
        assert_eq!(detect_ending_chapter_start_sec(&no_ed, 1380.0), None);
    }
}
