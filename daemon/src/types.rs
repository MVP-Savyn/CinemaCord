use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MediaType {
    Movie,
    Series,
}

impl Default for MediaType {
    fn default() -> Self {
        Self::Movie
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StremioAddonManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    pub transport_url: String,
    #[serde(default)]
    pub resources: Vec<serde_json::Value>,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalogs: Option<Vec<serde_json::Value>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StremioCatalogItem {
    pub id: String,
    #[serde(rename = "type")]
    pub media_type: MediaType,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_info: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imdb_rating: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genres: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StremioVideoEpisode {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub season: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub episode: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub released: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overview: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StremioMetaDetail {
    pub id: String,
    #[serde(rename = "type")]
    pub media_type: MediaType,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_info: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imdb_rating: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genres: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cast: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub director: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub videos: Option<Vec<StremioVideoEpisode>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamBehaviorHints {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub binge_group: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub not_web_ready: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proxy_headers: Option<StreamProxyHeaders>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamProxyHeaders {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StremioStreamItem {
    #[serde(default)]
    pub addon_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_idx: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sources: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub behavior_hints: Option<StreamBehaviorHints>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StremioSubtitleItem {
    pub id: String,
    pub url: String,
    pub lang: String,
    pub label: String,
    pub addon_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StremioServerStatus {
    pub running: bool,
    pub base_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub addons_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logged_in_email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackMeta {
    pub index: usize,
    pub stream_index: usize,
    pub label: String,
    pub language: String,
    pub language_name: String,
    pub codec: String,
    pub channels: u32,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrackMeta {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<usize>,
    pub label: String,
    pub language: String,
    pub language_name: String,
    pub origin: String, // "embedded" | "stremio" | "external"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub addon_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direct_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbedMediaMeta {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub bitrate_bps: u64,
    pub video_codec: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_pix_fmt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format_name: Option<String>,
    pub fps: f64,
    pub audio_tracks: Vec<AudioTrackMeta>,
    pub subtitle_tracks: Vec<SubtitleTrackMeta>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ending_start_sec: Option<f64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum PipelineMode {
    #[serde(rename = "direct-play")]
    DirectPlay,
    #[serde(rename = "remux")]
    Remux,
    #[serde(rename = "transcode-1080p")]
    Transcode1080p,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
pub enum StreamShareMode {
    #[default]
    #[serde(rename = "tunnel")]
    Tunnel,
    #[serde(rename = "torrent-direct")]
    TorrentDirect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HlsSessionInfo {
    pub epoch: u32,
    pub mode: PipelineMode,
    pub encoder: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_audio_index: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_pix_fmt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direct_media_url: Option<String>,
    pub start_offset_sec: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_available_sec: Option<f64>,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub bitrate_bps: u64,
    pub audio_tracks: Vec<AudioTrackMeta>,
    pub subtitle_tracks: Vec<SubtitleTrackMeta>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ending_start_sec: Option<f64>,
    pub ready: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NextEpisodeInfo {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imdb_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub series_name: Option<String>,
    pub season: u32,
    pub episode: u32,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stremio_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CinemaMediaInfo {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type", default)]
    pub media_type: MediaType,
    #[serde(default)]
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_label: Option<String>,
    #[serde(default)]
    pub source_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub magnet_uri: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_idx: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trackers: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_episode: Option<NextEpisodeInfo>,
    #[serde(default)]
    pub is_youtube_sync: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub youtube_video_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBarrierState {
    pub id: u64,
    pub target_sec: f64,
    pub epoch: u32,
    pub ready_count: usize,
    pub total_count: usize,
    pub resume_paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerProfile {
    pub viewer_id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    pub is_host: bool,
    #[serde(default)]
    pub can_control: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drift_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rtt_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_state: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamHealthInfo {
    pub status: String, // "ok" | "bad"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>, // "torrent_no_peers" | "torrent_slow" | "tunnel_crowded" | "buffer_low"
    pub buffer_ahead_sec: f64,
    pub torrent_peers: u32,
    pub torrent_speed_bps: u64,
    pub tunnel_viewers: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CinemaRoomSnapshot {
    pub token: String,
    pub room_code: String,
    pub public_url: Option<String>,
    pub local_url: String,
    pub host_name: String,
    pub stream_mode: StreamShareMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_mirror: Option<bool>,
    pub media: Option<CinemaMediaInfo>,
    pub hls: Option<HlsSessionInfo>,
    pub paused: bool,
    pub base_time_sec: f64,
    pub expected_time_sec: f64,
    pub playback_rate: f64,
    pub revision: u64,
    pub viewers: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewer_list: Option<Vec<ViewerProfile>>,
    pub allow_all_control: bool,
    #[serde(default)]
    pub privileged_viewer_ids: Vec<String>,
    pub p2p_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_barrier: Option<SyncBarrierState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub health: Option<StreamHealthInfo>,
    pub server_now_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelState {
    pub running: bool,
    pub public_url: Option<String>,
    pub status: String, // "stopped" | "starting" | "running" | "error"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub binary_installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>, // "quick" | "named"
}

impl Default for TunnelState {
    fn default() -> Self {
        Self {
            running: false,
            public_url: None,
            status: "stopped".to_string(),
            error: None,
            binary_installed: false,
            mode: Some("quick".to_string()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudflareAuthState {
    pub installed: bool,
    pub logged_in: bool,
    pub cert_path: Option<String>,
    pub pending: bool,
    pub login_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchTelemetry {
    pub active: bool,
    pub seq: u64,
    pub phase: String,
    pub phase_label: String,
    pub pct: u32,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo_url: Option<String>,
    pub is_torrent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_idx: Option<usize>,
    pub torrent_status: String, // "none" | "searching" | "downloading" | "stalled" | "direct"
    pub torrent_health_label: String,
    pub download_speed_bps: u64,
    pub upload_speed_bps: u64,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub peers: usize,
    pub unchoked: usize,
    pub queued: usize,
    pub seeds: usize,
    pub mode_label: String,
    pub tunnel_ready: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl LaunchTelemetry {
    pub fn idle(seq: u64) -> Self {
        Self {
            active: false,
            seq,
            phase: "idle".to_string(),
            phase_label: String::new(),
            pct: 0,
            title: String::new(),
            subtitle: None,
            logo_url: None,
            is_torrent: false,
            info_hash: None,
            file_idx: None,
            torrent_status: "none".to_string(),
            torrent_health_label: String::new(),
            download_speed_bps: 0,
            upload_speed_bps: 0,
            downloaded_bytes: 0,
            total_bytes: 0,
            peers: 0,
            unchoked: 0,
            queued: 0,
            seeds: 0,
            mode_label: String::new(),
            tunnel_ready: false,
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeOptionsPatch {
    pub allow_hevc_passthrough: Option<bool>,
    pub safe_https_only: Option<bool>,
    pub vpn_guard_torrents: Option<bool>,
    pub language_priority1: Option<String>,
    pub language_priority2: Option<String>,
    pub subtitle_priority1: Option<String>,
    pub subtitle_priority2: Option<String>,
    pub enable_p2p_swarm: Option<bool>,
    pub cloudflare_tunnel_name: Option<String>,
    pub cloudflare_hostname: Option<String>,
    pub stremio_server_url: Option<String>,
}
