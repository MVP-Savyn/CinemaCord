use dashmap::{DashMap, DashSet};
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tokio::sync::{broadcast, mpsc};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::hls_pipeline::{MediaInputSource, SharedHlsPipeline};
use crate::process_guard::ProcessGuard;
use crate::stremio::StremioClient;
use crate::torrent::TorrentEngine;
use crate::types::{
    CinemaMediaInfo, CinemaRoomSnapshot, LaunchTelemetry, MediaType, NextEpisodeInfo, PipelineMode,
    StreamHealthInfo, StreamShareMode, StremioStreamItem, StremioSubtitleItem, SubtitleTrackMeta,
    SyncBarrierState, ViewerProfile,
};
use crate::youtube::SubtitleInfo as YoutubeSubtitleInfo;
use crate::utils::{
    generate_room_code, generate_token, now_ms, sanitize_id, sanitize_viewer_avatar,
    sanitize_viewer_name,
};

#[derive(Debug, Clone)]
pub struct SseMessage {
    pub event: String,
    pub data: String,
}

#[derive(Clone)]
pub struct SseClientEntry {
    pub viewer_id: String,
    pub name: String,
    pub avatar: Option<String>,
    pub is_host: bool,
    pub last_drift_ms: Option<i64>,
    pub last_rtt_ms: Option<u32>,
    pub sync_state: Option<String>,
    pub last_sync_report_ms: u64,
    pub direct_tx: mpsc::Sender<SseMessage>,
}

struct SeekBarrierInternal {
    id: u64,
    target_sec: f64,
    epoch: u32,
    resume_paused: bool,
    expected_ids: HashSet<String>,
    ready_ids: HashSet<String>,
    cancel: CancellationToken,
}

struct RemoteHostSync {
    origin: String,
    token: String,
    viewer_id: String,
    viewer_name: String,
    cancel: CancellationToken,
    latest_remote_snap: Mutex<CinemaRoomSnapshot>,
    remote_clock_offset_ms: Mutex<i64>,
    seek_in_flight: AtomicBool,
    seek_queued: AtomicBool,
}

pub struct CinemaRoom {
    pub token: String,
    pub room_code: String,
    pub host_secret: String,
    pub host_name: RwLock<String>,
    pub stream_mode: RwLock<StreamShareMode>,
    pub is_mirror: bool,
    remote_host: Option<Arc<RemoteHostSync>>,
    pub media: RwLock<Option<CinemaMediaInfo>>,
    pub pipeline: Arc<SharedHlsPipeline>,
    pub paused: RwLock<bool>,
    pub base_time_sec: RwLock<f64>,
    pub playback_rate: RwLock<f64>,
    pub updated_at_ms: AtomicU64,
    pub host_buffering_until_ms: AtomicU64,
    pub revision: AtomicU64,
    pub allow_all_control: AtomicBool,
    pub privileged_viewers: DashSet<String>,
    pub p2p_enabled: AtomicBool,
    pub viewers_override: RwLock<Option<usize>>,
    pub viewer_list_override: RwLock<Option<Vec<ViewerProfile>>>,
    seek_barrier_seq: AtomicU64,
    seek_barrier: Mutex<Option<SeekBarrierInternal>>,
    seek_seq: AtomicU64,
    active_seek_cancel: Mutex<Option<CancellationToken>>,
    pending_seek_resume_paused: Mutex<Option<bool>>,
    pub clients: DashMap<String, SseClientEntry>,
    pub last_viewer_sync_bcast_ms: AtomicU64,
    pub external_sub_map: DashMap<String, String>,
    pub broadcast_tx: broadcast::Sender<SseMessage>,
}

impl CinemaRoom {
    pub fn compute_expected_time(&self) -> f64 {
        let base = *self.base_time_sec.read().unwrap();
        let paused = *self.paused.read().unwrap();
        let now = now_ms();
        if paused || self.host_buffering_until_ms.load(Ordering::Relaxed) > now {
            return base.max(0.0);
        }
        let elapsed_sec = now.saturating_sub(self.updated_at_ms.load(Ordering::Relaxed)) as f64 / 1000.0;
        let rate = *self.playback_rate.read().unwrap();
        let dur = self
            .pipeline
            .get_session_info()
            .map(|h| h.duration_sec)
            .unwrap_or(0.0);
        let raw = (base + elapsed_sec * rate).max(0.0);
        if dur > 0.0 {
            raw.min(dur)
        } else {
            raw
        }
    }

    pub fn broadcast(&self, event: &str, payload: &impl serde::Serialize) {
        if let Ok(data) = serde_json::to_string(payload) {
            let _ = self.broadcast_tx.send(SseMessage {
                event: event.to_string(),
                data,
            });
        }
    }

    pub fn viewer_profiles(&self) -> Vec<ViewerProfile> {
        if let Some(ov) = self.viewer_list_override.read().unwrap().clone() {
            return ov;
        }
        let allow_all = self.allow_all_control.load(Ordering::Relaxed);
        let now = now_ms();
        let mut list: Vec<ViewerProfile> = self
            .clients
            .iter()
            .map(|e| {
                let fresh = e.last_sync_report_ms > 0 && now.saturating_sub(e.last_sync_report_ms) <= 15_000;
                ViewerProfile {
                    viewer_id: e.viewer_id.clone(),
                    name: e.name.clone(),
                    avatar: e.avatar.clone(),
                    is_host: e.is_host,
                    can_control: e.is_host || allow_all || self.privileged_viewers.contains(&e.viewer_id),
                    drift_ms: if fresh { e.last_drift_ms } else { None },
                    rtt_ms: if fresh { e.last_rtt_ms } else { None },
                    sync_state: if fresh { e.sync_state.clone() } else { None },
                }
            })
            .collect();
        list.sort_by(|a, b| b.is_host.cmp(&a.is_host).then_with(|| a.name.cmp(&b.name)));
        list
    }

    pub fn get_barrier_state(&self) -> Option<SyncBarrierState> {
        let g = self.seek_barrier.lock().unwrap();
        g.as_ref().map(|b| SyncBarrierState {
            id: b.id,
            target_sec: b.target_sec,
            epoch: b.epoch,
            ready_count: b.ready_ids.len(),
            total_count: b.expected_ids.len(),
            resume_paused: b.resume_paused,
        })
    }
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RoomActionPayload {
    pub action: String,
    pub time_sec: Option<f64>,
    pub rate: Option<f64>,
    pub allow_all_control: Option<bool>,
    pub target_viewer_id: Option<String>,
    pub allow_control: Option<bool>,
    pub p2p_enabled: Option<bool>,
    pub audio_index: Option<usize>,
    pub paused: Option<bool>,
    pub buffering: Option<bool>,
    pub force_reanchor: Option<bool>,
    pub epoch: Option<u32>,
    pub barrier_id: Option<u64>,
    pub viewer_id: Option<String>,
    pub name: Option<String>,
    pub avatar: Option<String>,
    pub host_secret: Option<String>,
    pub rtt_ms: Option<u32>,
    pub sync_state: Option<String>,
}

pub struct CinemaRoomManager {
    rooms: DashMap<String, Arc<CinemaRoom>>,
    closed_reasons: DashMap<String, String>,
    active_room_token: RwLock<Option<String>>,
    media_port: AtomicU64,
    control_port: AtomicU64,
    auth_token: String,
    public_base_url: RwLock<Option<String>>,
    lang_priorities: RwLock<(String, String)>,
    default_p2p_swarm: AtomicBool,
    guard: Arc<ProcessGuard>,
    pub torrent_engine: Arc<TorrentEngine>,
    pub stremio: Arc<StremioClient>,
    telemetry: RwLock<LaunchTelemetry>,
    telemetry_seq: AtomicU64,
    active_launch_cancel: Mutex<Option<CancellationToken>>,
    remote_miss_streak: DashMap<String, u32>,
}

impl CinemaRoomManager {
    pub fn guard(&self) -> Arc<ProcessGuard> {
        self.guard.clone()
    }

    pub fn new(
        media_port: u16,
        control_port: u16,
        auth_token: String,
        guard: Arc<ProcessGuard>,
        torrent_engine: Arc<TorrentEngine>,
        stremio: Arc<StremioClient>,
    ) -> Self {
        Self {
            rooms: DashMap::new(),
            closed_reasons: DashMap::new(),
            active_room_token: RwLock::new(None),
            media_port: AtomicU64::new(media_port as u64),
            control_port: AtomicU64::new(control_port as u64),
            auth_token,
            public_base_url: RwLock::new(None),
            lang_priorities: RwLock::new(("Español".to_string(), "English".to_string())),
            default_p2p_swarm: AtomicBool::new(true),
            guard,
            torrent_engine,
            stremio,
            telemetry: RwLock::new(LaunchTelemetry::idle(0)),
            telemetry_seq: AtomicU64::new(0),
            active_launch_cancel: Mutex::new(None),
            remote_miss_streak: DashMap::new(),
        }
    }

    pub fn set_endpoints(&self, media_port: u16, public_url: Option<String>) {
        self.media_port.store(media_port as u64, Ordering::Relaxed);
        *self.public_base_url.write().unwrap() = public_url;
    }

    pub fn set_public_url(&self, public_url: Option<String>) {
        *self.public_base_url.write().unwrap() = public_url;
    }

    pub fn set_language_priorities(&self, p1: &str, p2: &str) {
        let a = if p1.trim().is_empty() { "Español".to_string() } else { p1.trim().to_string() };
        let b = if p2.trim().is_empty() { "English".to_string() } else { p2.trim().to_string() };
        *self.lang_priorities.write().unwrap() = (a.clone(), b.clone());
        for r in self.rooms.iter() {
            r.value().pipeline.set_language_priorities(&a, &b);
        }
    }

    pub fn set_default_p2p_swarm(&self, enabled: bool) {
        self.default_p2p_swarm.store(enabled, Ordering::Relaxed);
    }

    pub fn get_room(&self, token: &str) -> Option<Arc<CinemaRoom>> {
        self.rooms.get(token).map(|e| e.value().clone())
    }

    pub fn get_active_room(&self) -> Option<Arc<CinemaRoom>> {
        let tok = self.active_room_token.read().unwrap().clone()?;
        self.get_room(&tok)
    }

    pub fn get_closed_reason(&self, token: &str) -> Option<String> {
        self.closed_reasons.get(token).map(|e| e.value().clone())
    }

    pub fn update_telemetry(&self, mutator: impl FnOnce(&mut LaunchTelemetry)) {
        let seq = self.telemetry_seq.fetch_add(1, Ordering::SeqCst) + 1;
        if let Ok(mut t) = self.telemetry.write() {
            mutator(&mut t);
            t.seq = seq;
        }
    }

    pub fn get_telemetry(&self) -> LaunchTelemetry {
        let mut snap = self.telemetry.read().unwrap().clone();
        if snap.active && snap.is_torrent {
            if let Some(ih) = &snap.info_hash {
                if let Some(st) = self.torrent_engine.get_live_stats(ih) {
                    snap.download_speed_bps = st.download_speed_bps;
                    snap.upload_speed_bps = st.upload_speed_bps;
                    snap.downloaded_bytes = st.downloaded_bytes;
                    snap.total_bytes = st.total_bytes;
                    snap.peers = st.peers;
                    snap.unchoked = st.unchoked;
                    snap.queued = st.queued;
                    snap.seeds = st.seeds;
                    snap.torrent_status = if st.download_speed_bps > 0 || st.downloaded_bytes > 0 {
                        "downloading".to_string()
                    } else if st.peers > 0 {
                        "searching".to_string()
                    } else {
                        "searching".to_string()
                    };
                    snap.torrent_health_label = if st.peers > 0 {
                        format!("{} peers · Rust BT", st.peers)
                    } else {
                        "Buscando peers (DHT + trackers)...".to_string()
                    };
                }
            }
        }
        snap
    }

    pub fn begin_launch_token(&self) -> CancellationToken {
        let next = CancellationToken::new();
        if let Some(prev) = self.active_launch_cancel.lock().unwrap().replace(next.clone()) {
            prev.cancel();
        }
        next
    }

    pub fn cancel_launch(&self) {
        if let Some(prev) = self.active_launch_cancel.lock().unwrap().take() {
            prev.cancel();
        }
        self.update_telemetry(|t| {
            *t = LaunchTelemetry::idle(t.seq);
            t.phase = "cancelled".to_string();
        });
    }

    pub fn compute_room_health(&self, room: &Arc<CinemaRoom>) -> StreamHealthInfo {
        let sess = room.pipeline.get_session_info();
        let (_, max_sec, ended) = room.pipeline.get_available_range_sec();
        let cursor = room.compute_expected_time();
        let paused = *room.paused.read().unwrap();
        let hls_ready = sess.as_ref().map(|h| h.ready).unwrap_or(false);
        let is_direct = sess.as_ref().map(|h| h.mode == PipelineMode::DirectPlay).unwrap_or(false);
        let dur = sess.as_ref().map(|h| h.duration_sec).unwrap_or(0.0);
        let near_eof = ended || (dur > 5.0 && max_sec >= dur - 6.0);
        let buffer_ahead_sec = if is_direct || near_eof {
            999.0
        } else {
            (max_sec - cursor).max(0.0)
        };

        let mut is_torrent = false;
        let mut torrent_peers = 0u32;
        let mut torrent_speed_bps = 0u64;
        let mut torrent_done = false;
        if let Some(MediaInputSource::Torrent { info_hash }) = room.pipeline.get_source() {
            is_torrent = true;
            if let Some(st) = self.torrent_engine.get_live_stats(&info_hash) {
                torrent_peers = st.peers as u32;
                torrent_speed_bps = st.download_speed_bps;
                torrent_done = st.total_bytes > 0 && st.downloaded_bytes >= st.total_bytes;
            }
        }

        let stream_mode = *room.stream_mode.read().unwrap();
        let p2p_enabled = room.p2p_enabled.load(Ordering::Relaxed);
        let tunnel_viewers = if stream_mode == StreamShareMode::Tunnel && !room.is_mirror {
            room.clients.iter().filter(|e| !e.is_host).count()
        } else {
            0
        };
        let bitrate_bytes_per_sec = sess
            .as_ref()
            .map(|h| h.bitrate_bps / 8)
            .filter(|&b| b > 0)
            .unwrap_or(450_000);

        let mut status = "ok".to_string();
        let mut reason: Option<String> = None;

        if hls_ready && !paused && !near_eof && !is_direct {
            if is_torrent && !torrent_done && torrent_peers == 0 && buffer_ahead_sec < 22.0 {
                status = "bad".to_string();
                reason = Some("torrent_no_peers".to_string());
            } else if is_torrent
                && !torrent_done
                && buffer_ahead_sec < 14.0
                && torrent_speed_bps < (bitrate_bytes_per_sec * 75 / 100)
            {
                status = "bad".to_string();
                reason = Some("torrent_slow".to_string());
            } else if buffer_ahead_sec < 7.0 {
                status = "bad".to_string();
                reason = Some("buffer_low".to_string());
            }
        }

        // Flag tunnel saturation when many viewers pull video over the host's Cloudflare Tunnel
        let tunnel_threshold = if p2p_enabled { 4 } else { 3 };
        if status == "ok" && tunnel_viewers >= tunnel_threshold {
            status = "bad".to_string();
            reason = Some("tunnel_crowded".to_string());
        }

        StreamHealthInfo {
            status,
            reason,
            buffer_ahead_sec: if buffer_ahead_sec >= 900.0 { 999.0 } else { (buffer_ahead_sec * 10.0).round() / 10.0 },
            torrent_peers,
            torrent_speed_bps,
            tunnel_viewers,
        }
    }

    pub fn get_snapshot(&self, room: &Arc<CinemaRoom>) -> CinemaRoomSnapshot {
        let mport = self.media_port.load(Ordering::Relaxed);
        let local_url = format!("http://127.0.0.1:{}/cinema/{}", mport, room.token);
        let public_url = self
            .public_base_url
            .read()
            .unwrap()
            .as_ref()
            .map(|base| format!("{}/cinema/{}", base.trim_end_matches('/'), room.token));
        let viewer_list = room.viewer_profiles();
        let viewers = room
            .viewers_override
            .read()
            .unwrap()
            .unwrap_or_else(|| viewer_list.len().max(1));

        CinemaRoomSnapshot {
            token: room.token.clone(),
            room_code: room.room_code.clone(),
            public_url,
            local_url,
            host_name: room.host_name.read().unwrap().clone(),
            stream_mode: *room.stream_mode.read().unwrap(),
            is_mirror: if room.is_mirror { Some(true) } else { None },
            media: room.media.read().unwrap().clone(),
            hls: room.pipeline.get_session_info(),
            paused: *room.paused.read().unwrap(),
            base_time_sec: *room.base_time_sec.read().unwrap(),
            expected_time_sec: room.compute_expected_time(),
            playback_rate: *room.playback_rate.read().unwrap(),
            revision: room.revision.load(Ordering::Relaxed),
            viewers,
            viewer_list: Some(viewer_list),
            allow_all_control: room.allow_all_control.load(Ordering::Relaxed),
            privileged_viewer_ids: room.privileged_viewers.iter().map(|v| v.key().clone()).collect(),
            p2p_enabled: room.p2p_enabled.load(Ordering::Relaxed),
            sync_barrier: room.get_barrier_state(),
            health: Some(self.compute_room_health(room)),
            server_now_ms: now_ms(),
        }
    }

    pub async fn create_or_get_active_room(
        self: &Arc<Self>,
        host_name: &str,
        stream_mode: StreamShareMode,
    ) -> Arc<CinemaRoom> {
        if let Some(existing) = self.get_active_room() {
            if existing.is_mirror {
                self.close_room_by_token(&existing.token, "El host ha iniciado una nueva sala.")
                    .await;
            } else {
                *existing.stream_mode.write().unwrap() = stream_mode;
                *existing.host_name.write().unwrap() = sanitize_viewer_name(Some(host_name), "Host");
                return existing;
            }
        }

        let token = generate_token(10);
        let pipeline = Arc::new(SharedHlsPipeline::new(
            token.clone(),
            self.control_port.load(Ordering::Relaxed) as u16,
            self.auth_token.clone(),
            self.guard.clone(),
            self.torrent_engine.clone(),
            self.stremio.http_client().clone(),
        ));
        let (p1, p2) = self.lang_priorities.read().unwrap().clone();
        pipeline.set_language_priorities(&p1, &p2);

        let (broadcast_tx, _) = broadcast::channel(64);
        let room = Arc::new(CinemaRoom {
            token: token.clone(),
            room_code: generate_room_code(),
            host_secret: generate_token(16),
            host_name: RwLock::new(sanitize_viewer_name(Some(host_name), "Host")),
            stream_mode: RwLock::new(stream_mode),
            is_mirror: false,
            remote_host: None,
            media: RwLock::new(None),
            pipeline: pipeline.clone(),
            paused: RwLock::new(false),
            base_time_sec: RwLock::new(0.0),
            playback_rate: RwLock::new(1.0),
            updated_at_ms: AtomicU64::new(now_ms()),
            host_buffering_until_ms: AtomicU64::new(0),
            revision: AtomicU64::new(1),
            allow_all_control: AtomicBool::new(false),
            privileged_viewers: DashSet::new(),
            p2p_enabled: AtomicBool::new(self.default_p2p_swarm.load(Ordering::Relaxed)),
            viewers_override: RwLock::new(None),
            viewer_list_override: RwLock::new(None),
            seek_barrier_seq: AtomicU64::new(0),
            seek_barrier: Mutex::new(None),
            seek_seq: AtomicU64::new(0),
            active_seek_cancel: Mutex::new(None),
            pending_seek_resume_paused: Mutex::new(None),
            clients: DashMap::new(),
            last_viewer_sync_bcast_ms: AtomicU64::new(0),
            external_sub_map: DashMap::new(),
            broadcast_tx,
        });

        // Wire cursor provider & self-healing stall recovery
        let room_weak = Arc::downgrade(&room);
        pipeline.set_cursor_provider(Arc::new(move || {
            if let Some(r) = room_weak.upgrade() {
                (r.compute_expected_time(), *r.paused.read().unwrap())
            } else {
                (0.0, false)
            }
        }));

        let mgr_weak = Arc::downgrade(self);
        let tok_for_stall = token.clone();
        pipeline.set_stall_handler(Arc::new(move |resume_sec| {
            let Some(mgr) = mgr_weak.upgrade() else { return };
            let tok = tok_for_stall.clone();
            tokio::spawn(async move {
                let Some(room) = mgr.get_room(&tok) else { return };
                warn!("Auto-recovering stalled FFmpeg for room {} at {:.2}s", tok, resume_sec);
                let cancel = CancellationToken::new();
                if let Ok(info) = room.pipeline.seek(resume_sec, &cancel).await {
                    *room.base_time_sec.write().unwrap() = info.start_offset_sec.max(resume_sec);
                    room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                    room.revision.fetch_add(1, Ordering::SeqCst);
                    let snap = mgr.get_snapshot(&room);
                    room.broadcast("state", &snap);
                }
            });
        }));

        self.rooms.insert(token.clone(), room.clone());
        *self.active_room_token.write().unwrap() = Some(token);
        room
    }

    pub fn populate_external_subs(&self, room: &Arc<CinemaRoom>, subs: Vec<StremioSubtitleItem>) {
        room.external_sub_map.clear();
        let mut tracks = Vec::new();
        for (i, s) in subs.into_iter().take(60).enumerate() {
            let safe_id = format!("ext_{}", i);
            room.external_sub_map.insert(safe_id.clone(), s.url.clone());
            tracks.push(SubtitleTrackMeta {
                id: safe_id.clone(),
                index: None,
                label: s.label.clone(),
                language: s.lang.clone(),
                language_name: s.label,
                origin: "stremio".to_string(),
                addon_name: Some(s.addon_name),
                codec: Some("webvtt".to_string()),
                is_default: Some(false),
                url: Some(format!("/subs/{}/ext/{}.vtt", room.token, safe_id)),
                direct_url: Some(s.url),
            });
        }
        room.pipeline.set_extra_subtitles(tracks);
    }

    pub async fn start_media(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
        mut media: CinemaMediaInfo,
        stream: StremioStreamItem,
        cancel: &CancellationToken,
    ) -> Result<CinemaRoomSnapshot, String> {
        if cancel.is_cancelled() {
            return Err("__CINEMACORD_CANCELLED__".to_string());
        }

        // Drop previous torrent if switching media (drop RwLockReadGuard before await!)
        let prev_hash_opt = room
            .media
            .read()
            .unwrap()
            .as_ref()
            .and_then(|m| m.info_hash.clone());
        if let Some(prev_hash) = prev_hash_opt {
            let next_hash = stream.info_hash.as_deref().unwrap_or("").to_lowercase();
            if !prev_hash.is_empty() && prev_hash != next_hash {
                self.torrent_engine.drop_torrent(&prev_hash).await;
            }
        }

        let trackers: Vec<String> = stream.sources.clone().unwrap_or_default();
        let (input_source, source_url_raw, info_hash_opt, file_idx_opt, magnet_opt, filename_opt) =
            if let Some(ih) = stream.info_hash.as_deref().map(str::trim).filter(|s| s.len() == 40) {
                let hash = ih.to_lowercase();
                let display = media.filename.as_deref().or(Some(media.title.as_str()));
                let magnet = TorrentEngine::build_magnet_uri(&hash, display, Some(&trackers));
                self.update_telemetry(|t| {
                    t.phase = "torrent-connecting".to_string();
                    t.phase_label = "Conectando al enjambre BitTorrent nativo (Rust)...".to_string();
                    t.pct = 24;
                    t.is_torrent = true;
                    t.info_hash = Some(hash.clone());
                    t.file_idx = stream.file_idx;
                    t.torrent_status = "searching".to_string();
                });

                let entry = self
                    .torrent_engine
                    .open_torrent(&hash, stream.file_idx, Some(&trackers), display, cancel)
                    .await?;
                self.update_telemetry(|t| {
                    t.pct = 42;
                    t.phase_label = "Descargando cabecera del vídeo...".to_string();
                    t.file_idx = Some(entry.file_idx);
                    t.total_bytes = entry.file_len;
                });
                self.torrent_engine.warm_header(&hash, cancel).await?;
                (
                    MediaInputSource::Torrent { info_hash: hash.clone() },
                    format!("torrent://{}/{}", hash, entry.file_idx),
                    Some(hash),
                    Some(entry.file_idx),
                    Some(magnet),
                    Some(entry.filename),
                )
            } else if let Some(u) = stream.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let src = MediaInputSource::from_source_str(u, None);
                (src, u.to_string(), None, None, None, media.filename.clone())
            } else {
                return Err("El stream seleccionado no contiene URL ni infoHash.".to_string());
            };

        media.source_url = source_url_raw.clone();
        media.stream_label = stream.title.or(stream.name).or(Some(stream.addon_name));
        media.info_hash = info_hash_opt.clone();
        media.file_idx = file_idx_opt;
        media.magnet_uri = magnet_opt;
        media.trackers = if trackers.is_empty() { None } else { Some(trackers) };
        if media.filename.is_none() {
            media.filename = filename_opt;
        }
        *room.media.write().unwrap() = Some(media.clone());
        room.external_sub_map.clear();

        // Spawn parallel OpenSubtitles hash + subtitle addon fetch while FFmpeg probes & buffers!
        let stremio_for_subs = self.stremio.clone();
        let te_for_subs = self.torrent_engine.clone();
        let ih_for_subs = info_hash_opt.clone();
        let src_for_subs = source_url_raw.clone();
        let media_type = media.media_type.clone();
        let media_id = media.id.clone();
        let subs_handle = tokio::spawn(async move {
            if media_id.is_empty() || media_id == "direct" || media_id.starts_with("local:") {
                return Vec::new();
            }
            let hash_meta = stremio_for_subs
                .compute_opensubtitles_hash(&te_for_subs, ih_for_subs.as_deref(), &src_for_subs)
                .await;
            stremio_for_subs
                .get_subtitles_for_media(media_type, &media_id, &hash_meta)
                .await
        });

        self.update_telemetry(|t| {
            t.phase = "probing-media".to_string();
            t.phase_label = "Analizando pistas de vídeo, audio y subtítulos...".to_string();
            t.pct = 62;
        });

        let hls_info = room
            .pipeline
            .start(input_source, source_url_raw, 0.0, cancel)
            .await?;

        self.update_telemetry(|t| {
            t.phase = "preparing-pipeline".to_string();
            t.phase_label = "Buffer RAM HLS listo".to_string();
            t.pct = 88;
            t.mode_label = match hls_info.mode {
                PipelineMode::DirectPlay => "Direct Play · 0% CPU".to_string(),
                PipelineMode::Remux => "Remux RAM · 0% CPU vídeo".to_string(),
                PipelineMode::Transcode1080p => format!("Transcode 1080p ({})", hls_info.encoder),
            };
        });

        // Give subtitles up to 1.2s; if still running, attach asynchronously & push state update
        let room_for_late_subs = room.clone();
        let mgr_for_late_subs = Arc::clone(self);
        match tokio::time::timeout(Duration::from_millis(1200), subs_handle).await {
            Ok(Ok(subs)) if !subs.is_empty() => {
                self.populate_external_subs(room, subs);
            }
            Err(_) => {
                // Subtitle fetch timed out on quick race — not critical, already detached
            }
            _ => {}
        }
        let _ = (room_for_late_subs, mgr_for_late_subs);

        *room.paused.write().unwrap() = false;
        *room.base_time_sec.write().unwrap() = hls_info.start_offset_sec;
        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
        room.revision.fetch_add(1, Ordering::SeqCst);

        let snap = self.get_snapshot(room);
        room.broadcast("state", &snap);
        Ok(snap)
    }

    pub async fn start_direct_source(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
        title: &str,
        source_url: &str,
        cancel: &CancellationToken,
    ) -> Result<CinemaRoomSnapshot, String> {
        let media = CinemaMediaInfo {
            id: "direct".to_string(),
            media_type: MediaType::Movie,
            title: title.to_string(),
            source_url: source_url.to_string(),
            ..Default::default()
        };
        let stream = StremioStreamItem {
            addon_name: "Local".to_string(),
            url: Some(source_url.to_string()),
            ..Default::default()
        };
        self.start_media(room, media, stream, cancel).await
    }

    /// Start YouTube Watch Together in lightweight IFrame Sync mode (zero restreaming, zero yt-dlp/FFmpeg)
    pub async fn start_youtube_sync_media(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
        video_id: String,
        title: String,
        thumbnail: Option<String>,
    ) -> CinemaRoomSnapshot {
        room.pipeline.stop().await;
        room.external_sub_map.clear();
        let poster = thumbnail
            .filter(|s| !s.trim().is_empty())
            .or_else(|| Some(format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id)));
        let media = CinemaMediaInfo {
            id: format!("youtube:{}", video_id),
            media_type: MediaType::Movie,
            title: if title.trim().is_empty() {
                format!("YouTube ({})", video_id)
            } else {
                title
            },
            subtitle: Some("YouTube Watch Together".to_string()),
            poster,
            source_url: format!("https://www.youtube.com/watch?v={}", video_id),
            is_youtube_sync: true,
            youtube_video_id: Some(video_id),
            ..Default::default()
        };
        *room.media.write().unwrap() = Some(media);
        *room.paused.write().unwrap() = false;
        *room.base_time_sec.write().unwrap() = 0.0;
        *room.playback_rate.write().unwrap() = 1.0;
        room.host_buffering_until_ms.store(0, Ordering::Relaxed);
        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
        room.revision.fetch_add(1, Ordering::SeqCst);
        let snap = self.get_snapshot(room);
        room.broadcast("state", &snap);
        snap
    }

    /// Start YouTube media with dual video/audio URLs and subtitles
    pub async fn start_youtube_media(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
        media: CinemaMediaInfo,
        _stream: StremioStreamItem,
        input_source: MediaInputSource,
        subtitles: Vec<YoutubeSubtitleInfo>,
        cancel: &CancellationToken,
    ) -> Result<CinemaRoomSnapshot, String> {
        if cancel.is_cancelled() {
            return Err("__CINEMACORD_CANCELLED__".to_string());
        }

        *room.media.write().unwrap() = Some(media.clone());
        room.external_sub_map.clear();

        // Convert YouTube subtitles to StremioSubtitleItem and populate
        let stremio_subs: Vec<StremioSubtitleItem> = subtitles
            .into_iter()
            .enumerate()
            .map(|(i, s)| StremioSubtitleItem {
                id: format!("yt_{}", i),
                url: s.url,
                lang: s.lang,
                label: s.label,
                addon_name: "YouTube".to_string(),
            })
            .collect();
        if !stremio_subs.is_empty() {
            self.populate_external_subs(room, stremio_subs);
        }

        // Spawn parallel OpenSubtitles hash + subtitle addon fetch while FFmpeg probes & buffers!
        let stremio_for_subs = self.stremio.clone();
        let te_for_subs = self.torrent_engine.clone();
        let ih_for_subs = media.info_hash.clone();
        let src_for_subs = media.source_url.clone();
        let media_type = media.media_type.clone();
        let media_id = media.id.clone();
        let subs_handle = tokio::spawn(async move {
            if media_id.is_empty() || media_id == "direct" || media_id.starts_with("local:") || media_id.starts_with("youtube:") {
                return Vec::new();
            }
            let hash_meta = stremio_for_subs
                .compute_opensubtitles_hash(&te_for_subs, ih_for_subs.as_deref(), &src_for_subs)
                .await;
            stremio_for_subs
                .get_subtitles_for_media(media_type, &media_id, &hash_meta)
                .await
        });

        self.update_telemetry(|t| {
            t.phase = "probing-media".to_string();
            t.phase_label = "Analizando pistas de vídeo, audio y subtítulos...".to_string();
            t.pct = 62;
        });

        let hls_info = room
            .pipeline
            .start(input_source, media.source_url.clone(), 0.0, cancel)
            .await?;

        self.update_telemetry(|t| {
            t.phase = "preparing-pipeline".to_string();
            t.phase_label = "Buffer RAM HLS listo".to_string();
            t.pct = 88;
            t.mode_label = match hls_info.mode {
                PipelineMode::DirectPlay => "Direct Play · 0% CPU".to_string(),
                PipelineMode::Remux => "Remux RAM · 0% CPU vídeo".to_string(),
                PipelineMode::Transcode1080p => format!("Transcode 1080p ({})", hls_info.encoder),
            };
        });

        // Give subtitles up to 1.2s; if still running, attach asynchronously & push state update
        let room_for_late_subs = room.clone();
        let mgr_for_late_subs = Arc::clone(self);
        match tokio::time::timeout(Duration::from_millis(1200), subs_handle).await {
            Ok(Ok(subs)) if !subs.is_empty() => {
                self.populate_external_subs(room, subs);
            }
            Err(_) => {
                // Subtitle fetch timed out on quick race — not critical, already detached
            }
            _ => {}
        }
        let _ = (room_for_late_subs, mgr_for_late_subs);

        *room.paused.write().unwrap() = false;
        *room.base_time_sec.write().unwrap() = hls_info.start_offset_sec;
        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
        room.revision.fetch_add(1, Ordering::SeqCst);

        let snap = self.get_snapshot(room);
        room.broadcast("state", &snap);
        Ok(snap)
    }

    pub async fn apply_playback_action(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
        payload: RoomActionPayload,
    ) -> Result<CinemaRoomSnapshot, String> {
        match payload.action.as_str() {
            "play" => {
                let target = payload
                    .time_sec
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .unwrap_or_else(|| room.compute_expected_time());
                let needs_resume_ffmpeg = room.pipeline.is_suspended_idle_paused();
                if needs_resume_ffmpeg {
                    let cancel = CancellationToken::new();
                    let _ = room.pipeline.seek(target, &cancel).await?;
                }
                self.clear_seek_barrier(room);
                room.host_buffering_until_ms.store(0, Ordering::Relaxed);
                *room.paused.write().unwrap() = false;
                *room.base_time_sec.write().unwrap() = target;
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "pause" => {
                let target = payload
                    .time_sec
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .unwrap_or_else(|| room.compute_expected_time());
                self.clear_seek_barrier(room);
                room.host_buffering_until_ms.store(0, Ordering::Relaxed);
                *room.paused.write().unwrap() = true;
                *room.base_time_sec.write().unwrap() = target;
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "rate" => {
                let r = payload
                    .rate
                    .filter(|v| v.is_finite())
                    .unwrap_or(1.0)
                    .clamp(0.5, 2.0);
                let cur = room.compute_expected_time();
                *room.base_time_sec.write().unwrap() = cur;
                *room.playback_rate.write().unwrap() = r;
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "toggle_control" => {
                let next = payload
                    .allow_all_control
                    .unwrap_or(!room.allow_all_control.load(Ordering::Relaxed));
                room.allow_all_control.store(next, Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "set_viewer_control" => {
                if let Some(tid) = payload.target_viewer_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    let next = payload
                        .allow_control
                        .unwrap_or(!room.privileged_viewers.contains(tid));
                    if next {
                        room.privileged_viewers.insert(tid.to_string());
                    } else {
                        room.privileged_viewers.remove(tid);
                    }
                    room.revision.fetch_add(1, Ordering::SeqCst);
                    let snap = self.get_snapshot(room);
                    room.broadcast("state", &snap);
                    return Ok(snap);
                }
                Ok(self.get_snapshot(room))
            }
            "toggle_p2p" => {
                let next = payload
                    .p2p_enabled
                    .unwrap_or(!room.p2p_enabled.load(Ordering::Relaxed));
                room.p2p_enabled.store(next, Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "set_profile" => {
                if let Some(vid) = payload.viewer_id.as_deref() {
                    if let Some(mut c) = room.clients.get_mut(vid) {
                        if let Some(n) = payload.name.as_deref() {
                            c.name = sanitize_viewer_name(Some(n), &c.name);
                        }
                        if let Some(av) = sanitize_viewer_avatar(payload.avatar.as_deref()) {
                            c.avatar = Some(av);
                        }
                    }
                    let snap = self.get_snapshot(room);
                    room.broadcast("state", &snap);
                    return Ok(snap);
                }
                Ok(self.get_snapshot(room))
            }
            "host_tick" => {
                if let Some(t) = payload.time_sec.filter(|v| v.is_finite() && *v >= 0.0) {
                    let is_buffering = payload.buffering.unwrap_or(false);
                    *room.base_time_sec.write().unwrap() = t;
                    if is_buffering {
                        // Hold server clock & governor cursor at host's actual position while rebuffering
                        // so RAM pruning never deletes segments under a stalled host!
                        room.host_buffering_until_ms
                            .store(now_ms().saturating_add(12_000), Ordering::Relaxed);
                    } else {
                        room.host_buffering_until_ms.store(0, Ordering::Relaxed);
                        if let Some(p) = payload.paused {
                            *room.paused.write().unwrap() = p;
                        }
                    }
                    room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                    let now = now_ms();
                    let host_state = if is_buffering {
                        "buffering"
                    } else if *room.paused.read().unwrap() {
                        "paused"
                    } else {
                        "synced"
                    };
                    for mut c in room.clients.iter_mut() {
                        if c.is_host {
                            c.last_drift_ms = Some(0);
                            c.sync_state = Some(host_state.to_string());
                            c.last_sync_report_ms = now;
                        }
                    }
                    let snap = self.get_snapshot(room);
                    room.broadcast(
                        "tick",
                        &serde_json::json!({
                            "epoch": room.pipeline.current_epoch(),
                            "expectedTimeSec": snap.expected_time_sec,
                            "paused": snap.paused,
                            "playbackRate": snap.playback_rate,
                            "serverNowMs": snap.server_now_ms
                        }),
                    );
                    return Ok(snap);
                }
                Ok(self.get_snapshot(room))
            }
            "seek_ready" => {
                let bid = payload.barrier_id.unwrap_or(0);
                let vid = payload.viewer_id.unwrap_or_default();
                let mut should_release = false;
                if let Ok(mut g) = room.seek_barrier.lock() {
                    if let Some(b) = g.as_mut() {
                        if b.id == bid && !vid.is_empty() {
                            b.ready_ids.insert(vid);
                            should_release = b
                                .expected_ids
                                .iter()
                                .all(|id| b.ready_ids.contains(id) || !room.clients.contains_key(id));
                        }
                    }
                }
                if should_release {
                    self.release_seek_barrier(room, bid);
                } else {
                    let snap = self.get_snapshot(room);
                    room.broadcast("state", &snap);
                }
                Ok(self.get_snapshot(room))
            }
            "seek" => {
                let target = payload
                    .time_sec
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .unwrap_or(0.0);
                let force_reanchor = payload.force_reanchor.unwrap_or(false);
                room.host_buffering_until_ms.store(0, Ordering::Relaxed);
                let is_yt_sync = room
                    .media
                    .read()
                    .unwrap()
                    .as_ref()
                    .map(|m| m.is_youtube_sync)
                    .unwrap_or(false);
                if is_yt_sync {
                    *room.base_time_sec.write().unwrap() = target;
                    room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                    room.revision.fetch_add(1, Ordering::SeqCst);
                    let snap = self.get_snapshot(room);
                    room.broadcast("state", &snap);
                    return Ok(snap);
                }
                let was_paused = *room.paused.read().unwrap();
                let (min_sec, max_sec, ended) = room.pipeline.get_available_range_sec();
                let sess_info = room.pipeline.get_session_info();
                let hls_mode = sess_info.as_ref().map(|h| h.mode);
                let hls_ready = sess_info.as_ref().map(|h| h.ready).unwrap_or(false);
                let start_off = sess_info.as_ref().map(|h| h.start_offset_sec).unwrap_or(0.0);
                let has_pruned = min_sec > start_off + 0.5;
                // When segments have been pruned from RAM, leave a 4.5s safety cushion above min_sec
                // so hls.js never requests a pruned preceding segment for keyframe alignment.
                let safe_min = if has_pruned { min_sec + 4.5 } else { min_sec - 0.5 };
                let in_buffer = !force_reanchor
                    && hls_ready
                    && (hls_mode == Some(PipelineMode::DirectPlay)
                        || (!room.pipeline.is_suspended_idle_paused()
                            && target >= safe_min
                            && ((ended && target <= max_sec + 0.5)
                                || (!ended && target <= max_sec - 1.0))));

                if in_buffer {
                    // Cancel any stale out-of-buffer seek and restore paused state if a prior seek had paused it
                    room.seek_seq.fetch_add(1, Ordering::SeqCst);
                    if let Some(prev) = room.active_seek_cancel.lock().unwrap().take() {
                        prev.cancel();
                    }
                    self.clear_seek_barrier(room);
                    if let Some(rp) = room.pending_seek_resume_paused.lock().unwrap().take() {
                        *room.paused.write().unwrap() = rp;
                    }
                    *room.base_time_sec.write().unwrap() = target;
                    room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                    room.revision.fetch_add(1, Ordering::SeqCst);
                    let snap = self.get_snapshot(room);
                    room.broadcast("state", &snap);
                    return Ok(snap);
                }

                // Epoch seek (FFmpeg re-anchor + Sync Barrier for multi-viewer lockstep)
                let my_seek_seq = room.seek_seq.fetch_add(1, Ordering::SeqCst) + 1;
                let cancel = CancellationToken::new();
                if let Some(prev) = room.active_seek_cancel.lock().unwrap().replace(cancel.clone()) {
                    prev.cancel();
                }

                let resume_paused = room
                    .pending_seek_resume_paused
                    .lock()
                    .unwrap()
                    .unwrap_or(was_paused);
                *room.pending_seek_resume_paused.lock().unwrap() = Some(resume_paused);
                self.clear_seek_barrier(room);
                room.host_buffering_until_ms.store(0, Ordering::Relaxed);
                *room.paused.write().unwrap() = true;
                *room.base_time_sec.write().unwrap() = target;
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.broadcast("seeking", &serde_json::json!({ "targetSec": target }));

                let info = match room.pipeline.seek(target, &cancel).await {
                    Ok(v) => v,
                    Err(e) => {
                        if e == "__CINEMACORD_CANCELLED__"
                            || room.seek_seq.load(Ordering::SeqCst) != my_seek_seq
                        {
                            // Superseded by a newer seek — return cleanly without touching the newer seek's state
                            return Ok(self.get_snapshot(room));
                        }
                        *room.pending_seek_resume_paused.lock().unwrap() = None;
                        *room.paused.write().unwrap() = resume_paused;
                        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                        return Err(e);
                    }
                };
                if room.seek_seq.load(Ordering::SeqCst) != my_seek_seq {
                    return Ok(self.get_snapshot(room));
                }
                let effective_target = target.max(info.start_offset_sec);

                let expected_ids: HashSet<String> = room
                    .clients
                    .iter()
                    .map(|e| e.key().clone())
                    .collect();

                if expected_ids.len() > 1 && !resume_paused {
                    let bid = room.seek_barrier_seq.fetch_add(1, Ordering::SeqCst) + 1;
                    let b_cancel = CancellationToken::new();
                    *room.seek_barrier.lock().unwrap() = Some(SeekBarrierInternal {
                        id: bid,
                        target_sec: effective_target,
                        epoch: info.epoch,
                        resume_paused,
                        expected_ids,
                        ready_ids: HashSet::new(),
                        cancel: b_cancel.clone(),
                    });
                    *room.paused.write().unwrap() = true;
                    *room.base_time_sec.write().unwrap() = effective_target;
                    room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                    room.revision.fetch_add(1, Ordering::SeqCst);
                    let snap = self.get_snapshot(room);
                    room.broadcast("state", &snap);

                    // Safety timeout releases barrier after 6.5s even if a slow client doesn't ack
                    let mgr_c = Arc::clone(self);
                    let room_c = room.clone();
                    tokio::spawn(async move {
                        tokio::select! {
                            _ = b_cancel.cancelled() => {}
                            _ = tokio::time::sleep(Duration::from_millis(6500)) => {
                                mgr_c.release_seek_barrier(&room_c, bid);
                            }
                        }
                    });
                    return Ok(snap);
                }

                *room.pending_seek_resume_paused.lock().unwrap() = None;
                *room.paused.write().unwrap() = resume_paused;
                *room.base_time_sec.write().unwrap() = effective_target;
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "switch_audio" => {
                let idx = payload.audio_index.unwrap_or(0);
                let cur = room.compute_expected_time();
                room.broadcast("seeking", &serde_json::json!({ "targetSec": cur }));
                let cancel = CancellationToken::new();
                let info = room.pipeline.switch_audio(idx, cur, &cancel).await?;
                *room.base_time_sec.write().unwrap() = cur.max(info.start_offset_sec);
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            "compat_transcode" => {
                let cur = room.compute_expected_time();
                room.broadcast("seeking", &serde_json::json!({ "targetSec": cur }));
                let cancel = CancellationToken::new();
                let info = room.pipeline.force_compat_transcode(cur, &cancel).await?;
                *room.base_time_sec.write().unwrap() = cur.max(info.start_offset_sec);
                room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                room.revision.fetch_add(1, Ordering::SeqCst);
                let snap = self.get_snapshot(room);
                room.broadcast("state", &snap);
                Ok(snap)
            }
            other => Err(format!("Acción desconocida: {}", other)),
        }
    }

    fn clear_seek_barrier(&self, room: &Arc<CinemaRoom>) {
        if let Some(b) = room.seek_barrier.lock().unwrap().take() {
            b.cancel.cancel();
        }
    }

    fn release_seek_barrier(&self, room: &Arc<CinemaRoom>, barrier_id: u64) {
        let taken = {
            let mut g = room.seek_barrier.lock().unwrap();
            if g.as_ref().map(|b| b.id) == Some(barrier_id) {
                g.take()
            } else {
                None
            }
        };
        let Some(b) = taken else { return };
        b.cancel.cancel();
        *room.pending_seek_resume_paused.lock().unwrap() = None;
        *room.paused.write().unwrap() = b.resume_paused;
        *room.base_time_sec.write().unwrap() = b.target_sec;
        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
        room.revision.fetch_add(1, Ordering::SeqCst);
        let snap = self.get_snapshot(room);
        room.broadcast("state", &snap);
    }

    pub fn attach_sse_client(
        &self,
        room: &Arc<CinemaRoom>,
        viewer_id_raw: Option<&str>,
        name_raw: Option<&str>,
        avatar_raw: Option<&str>,
        is_host: bool,
    ) -> (
        String,
        broadcast::Receiver<SseMessage>,
        mpsc::Receiver<SseMessage>,
        CinemaRoomSnapshot,
    ) {
        let vid_clean = sanitize_id(viewer_id_raw, 48);
        let viewer_id = if vid_clean.is_empty() {
            format!("v_{}", now_ms())
        } else {
            vid_clean
        };
        let fallback_name = if is_host { "Host" } else { "Invitado" };
        let name = sanitize_viewer_name(name_raw, fallback_name);
        let avatar = sanitize_viewer_avatar(avatar_raw);

        let (direct_tx, direct_rx) = mpsc::channel(32);
        let bcast_rx = room.broadcast_tx.subscribe();

        room.clients.insert(
            viewer_id.clone(),
            SseClientEntry {
                viewer_id: viewer_id.clone(),
                name: name.clone(),
                avatar: avatar.clone(),
                is_host,
                last_drift_ms: if is_host { Some(0) } else { None },
                last_rtt_ms: None,
                sync_state: None,
                last_sync_report_ms: 0,
                direct_tx,
            },
        );

        let snap = self.get_snapshot(room);
        let peer_ids: Vec<String> = room
            .clients
            .iter()
            .map(|e| e.key().clone())
            .collect();
        room.broadcast(
            "peer_join",
            &serde_json::json!({
                "viewerId": viewer_id,
                "name": name,
                "avatar": avatar,
                "isHost": is_host,
                "viewers": snap.viewers,
                "viewerList": snap.viewer_list,
                "peers": peer_ids
            }),
        );
        (viewer_id, bcast_rx, direct_rx, snap)
    }

    pub fn detach_sse_client(&self, room: &Arc<CinemaRoom>, viewer_id: &str) {
        if room.clients.remove(viewer_id).is_some() {
            let snap = self.get_snapshot(room);
            let peer_ids: Vec<String> = room.clients.iter().map(|e| e.key().clone()).collect();
            room.broadcast(
                "peer_leave",
                &serde_json::json!({
                    "viewerId": viewer_id,
                    "viewers": snap.viewers,
                    "viewerList": snap.viewer_list,
                    "peers": peer_ids
                }),
            );
            // If a viewer left while a seek barrier was waiting on them, re-check barrier!
            let maybe_bid = room.seek_barrier.lock().unwrap().as_ref().and_then(|b| {
                let all_ready = b
                    .expected_ids
                    .iter()
                    .all(|id| b.ready_ids.contains(id) || !room.clients.contains_key(id));
                if all_ready { Some(b.id) } else { None }
            });
            if let Some(bid) = maybe_bid {
                self.release_seek_barrier(room, bid);
            }
        }
    }

    pub fn relay_signal(
        &self,
        room: &Arc<CinemaRoom>,
        from: &str,
        to: &str,
        signal: serde_json::Value,
    ) -> bool {
        if !room.p2p_enabled.load(Ordering::Relaxed) {
            return false;
        }
        let Some(target) = room.clients.get(to) else {
            return false;
        };
        let payload = serde_json::json!({
            "from": from,
            "to": to,
            "signal": signal
        });
        if let Ok(data) = serde_json::to_string(&payload) {
            return target
                .direct_tx
                .try_send(SseMessage {
                    event: "signal".to_string(),
                    data,
                })
                .is_ok();
        }
        false
    }

    /// Viewer Mirror mode (`torrent-direct`): viewer's local Rust daemon opens the same torrent
    /// natively via `librqbit` and mirrors the host's SSE clock/seeks with 0 upload load on the host!
    pub async fn start_viewer_mirror(
        self: &Arc<Self>,
        viewer_name: &str,
        host_room_url: &str,
        cancel: &CancellationToken,
    ) -> Result<CinemaRoomSnapshot, String> {
        let parsed = url::Url::parse(host_room_url)
            .map_err(|_| "Enlace de sala inválido.".to_string())?;
        let host_token = parsed
            .path()
            .strip_prefix("/cinema/")
            .and_then(|s| s.split('/').next())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Enlace de sala inválido.".to_string())?
            .to_string();
        let origin = parsed.origin().ascii_serialization();
        let state_url = format!("{}/api/room/{}/state", origin, host_token);

        let resp = self
            .stremio
            .http_client()
            .get(&state_url)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| format!("No se pudo conectar con la sala remota: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("La sala remota no está disponible (HTTP {}).", resp.status()));
        }
        let host_snap: CinemaRoomSnapshot = resp
            .json()
            .await
            .map_err(|_| "Respuesta inválida de la sala remota.".to_string())?;
        let remote_media = host_snap
            .media
            .clone()
            .ok_or_else(|| "La sala remota no tiene vídeo activo.".to_string())?;

        self.close_active_room("Cambiando a sala remota.").await;

        let local_token = generate_token(10);
        let pipeline = Arc::new(SharedHlsPipeline::new(
            local_token.clone(),
            self.control_port.load(Ordering::Relaxed) as u16,
            self.auth_token.clone(),
            self.guard.clone(),
            self.torrent_engine.clone(),
            self.stremio.http_client().clone(),
        ));
        let (p1, p2) = self.lang_priorities.read().unwrap().clone();
        pipeline.set_language_priorities(&p1, &p2);

        let remote_sync = Arc::new(RemoteHostSync {
            origin: origin.clone(),
            token: host_token.clone(),
            viewer_id: format!("v_plug_{}", generate_token(6)),
            viewer_name: sanitize_viewer_name(Some(viewer_name), "Espectador"),
            cancel: CancellationToken::new(),
            latest_remote_snap: Mutex::new(host_snap.clone()),
            remote_clock_offset_ms: Mutex::new(now_ms() as i64 - host_snap.server_now_ms as i64),
            seek_in_flight: AtomicBool::new(false),
            seek_queued: AtomicBool::new(false),
        });

        let (broadcast_tx, _) = broadcast::channel(64);
        let room = Arc::new(CinemaRoom {
            token: local_token.clone(),
            room_code: host_snap.room_code.clone(),
            host_secret: generate_token(16),
            host_name: RwLock::new(host_snap.host_name.clone()),
            stream_mode: RwLock::new(StreamShareMode::TorrentDirect),
            is_mirror: true,
            remote_host: Some(remote_sync.clone()),
            media: RwLock::new(Some(remote_media.clone())),
            pipeline: pipeline.clone(),
            paused: RwLock::new(host_snap.paused),
            base_time_sec: RwLock::new(host_snap.expected_time_sec),
            playback_rate: RwLock::new(host_snap.playback_rate),
            updated_at_ms: AtomicU64::new(now_ms()),
            host_buffering_until_ms: AtomicU64::new(0),
            revision: AtomicU64::new(1),
            allow_all_control: AtomicBool::new(host_snap.allow_all_control),
            privileged_viewers: {
                let s = DashSet::new();
                for id in &host_snap.privileged_viewer_ids {
                    s.insert(id.clone());
                }
                s
            },
            p2p_enabled: AtomicBool::new(false),
            viewers_override: RwLock::new(Some(host_snap.viewers)),
            viewer_list_override: RwLock::new(host_snap.viewer_list.clone()),
            seek_barrier_seq: AtomicU64::new(0),
            seek_barrier: Mutex::new(None),
            seek_seq: AtomicU64::new(0),
            active_seek_cancel: Mutex::new(None),
            pending_seek_resume_paused: Mutex::new(None),
            clients: DashMap::new(),
            last_viewer_sync_bcast_ms: AtomicU64::new(0),
            external_sub_map: DashMap::new(),
            broadcast_tx,
        });

        let room_weak = Arc::downgrade(&room);
        pipeline.set_cursor_provider(Arc::new(move || {
            if let Some(r) = room_weak.upgrade() {
                (r.compute_expected_time(), *r.paused.read().unwrap())
            } else {
                (0.0, false)
            }
        }));

        self.rooms.insert(local_token.clone(), room.clone());
        *self.active_room_token.write().unwrap() = Some(local_token.clone());

        let (input_src, raw_src) = if let Some(ih) = remote_media.info_hash.as_deref().filter(|s| s.len() == 40) {
            let entry = self
                .torrent_engine
                .open_torrent(
                    ih,
                    remote_media.file_idx,
                    remote_media.trackers.as_deref(),
                    remote_media.filename.as_deref(),
                    cancel,
                )
                .await?;
            self.torrent_engine.warm_header(ih, cancel).await?;
            (
                MediaInputSource::Torrent { info_hash: ih.to_lowercase() },
                format!("torrent://{}/{}", ih.to_lowercase(), entry.file_idx),
            )
        } else if remote_media.source_url.starts_with("http://") || remote_media.source_url.starts_with("https://") {
            (
                MediaInputSource::HttpUrl { url: remote_media.source_url.clone(), is_youtube: false },
                remote_media.source_url.clone(),
            )
        } else {
            self.close_room_by_token(&local_token, "Fuente remota no accesible.").await;
            return Err("El host no compartió un torrent ni URL directa accesible.".to_string());
        };

        let target_start = Self::compute_remote_expected(&remote_sync);
        let hls = pipeline
            .start(input_src, raw_src, target_start, cancel)
            .await?;

        let latest = remote_sync.latest_remote_snap.lock().unwrap().clone();
        *room.paused.write().unwrap() = latest.paused;
        *room.base_time_sec.write().unwrap() =
            hls.start_offset_sec.max(Self::compute_remote_expected(&remote_sync));
        *room.playback_rate.write().unwrap() = latest.playback_rate;
        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
        room.revision.fetch_add(1, Ordering::SeqCst);

        self.spawn_remote_sse_relay(room.clone());
        Ok(self.get_snapshot(&room))
    }

    fn compute_remote_expected(remote: &RemoteHostSync) -> f64 {
        let s = remote.latest_remote_snap.lock().unwrap().clone();
        if s.paused {
            return s.base_time_sec.max(0.0);
        }
        let offset = *remote.remote_clock_offset_ms.lock().unwrap();
        let remote_now_ms = (now_ms() as i64 - offset).max(0) as u64;
        let elapsed_sec = remote_now_ms.saturating_sub(s.server_now_ms) as f64 / 1000.0;
        (s.expected_time_sec + elapsed_sec * s.playback_rate).max(0.0)
    }

    fn spawn_remote_sse_relay(self: &Arc<Self>, room: Arc<CinemaRoom>) {
        let Some(remote) = room.remote_host.clone() else { return };
        let mgr = Arc::clone(self);
        tokio::spawn(async move {
            use futures_util::StreamExt;
            let sse_url = format!(
                "{}/api/room/{}/events?viewerId={}&name={}",
                remote.origin,
                remote.token,
                url::form_urlencoded::byte_serialize(remote.viewer_id.as_bytes()).collect::<String>(),
                url::form_urlencoded::byte_serialize(remote.viewer_name.as_bytes()).collect::<String>(),
            );

            while !remote.cancel.is_cancelled() && mgr.get_room(&room.token).is_some() {
                let req = mgr
                    .stremio
                    .http_client()
                    .get(&sse_url)
                    .header("Accept", "text/event-stream")
                    .send();
                let resp = tokio::select! {
                    _ = remote.cancel.cancelled() => return,
                    r = req => r,
                };
                if let Ok(r) = resp {
                    if r.status() == reqwest::StatusCode::NOT_FOUND
                        || r.status() == reqwest::StatusCode::GONE
                    {
                        let streak = {
                            let mut entry = mgr.remote_miss_streak.entry(room.token.clone()).or_insert(0);
                            *entry += 1;
                            *entry
                        };
                        if streak >= 2 {
                            mgr.close_room_by_token(&room.token, "El host ha terminado la sesión.")
                                .await;
                            return;
                        }
                    } else if r.status().is_success() {
                        mgr.remote_miss_streak.remove(&room.token);
                        let mut stream = r.bytes_stream();
                        let mut buf = String::new();
                        loop {
                            let next = tokio::select! {
                                _ = remote.cancel.cancelled() => return,
                                c = stream.next() => c,
                            };
                            let Some(Ok(chunk)) = next else { break };
                            buf.push_str(&String::from_utf8_lossy(&chunk));
                            while let Some(sep) = buf.find("\n\n").or_else(|| buf.find("\r\n\r\n")) {
                                let sep_len = if buf[sep..].starts_with("\r\n\r\n") { 4 } else { 2 };
                                let block = buf[..sep].to_string();
                                buf.drain(..sep + sep_len);
                                let mut ev_name = "message".to_string();
                                let mut data_lines = Vec::new();
                                for line in block.lines() {
                                    if let Some(rest) = line.strip_prefix("event:") {
                                        ev_name = rest.trim().to_string();
                                    } else if let Some(rest) = line.strip_prefix("data:") {
                                        data_lines.push(rest.trim_start());
                                    }
                                }
                                if data_lines.is_empty() {
                                    continue;
                                }
                                let raw_json = data_lines.join("\n");
                                let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw_json) else {
                                    continue;
                                };
                                if ev_name == "closed" {
                                    let reason = val
                                        .get("reason")
                                        .and_then(|s| s.as_str())
                                        .unwrap_or("El host ha terminado la sesión.");
                                    mgr.close_room_by_token(&room.token, reason).await;
                                    return;
                                } else if ev_name == "state" {
                                    if let Ok(rsnap) = serde_json::from_value::<CinemaRoomSnapshot>(val) {
                                        mgr.sync_mirror_state(&room, &remote, rsnap);
                                    }
                                } else if ev_name == "tick" {
                                    let exp = val.get("expectedTimeSec").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
                                    let paused = val.get("paused").and_then(|v| v.as_bool()).unwrap_or(false);
                                    let rate = val.get("playbackRate").and_then(|v| v.as_f64()).unwrap_or(1.0);
                                    {
                                        let mut ls = remote.latest_remote_snap.lock().unwrap();
                                        ls.paused = paused;
                                        ls.base_time_sec = exp;
                                        ls.expected_time_sec = exp;
                                        ls.playback_rate = rate;
                                        ls.server_now_ms = now_ms();
                                    }
                                    *remote.remote_clock_offset_ms.lock().unwrap() = 0;
                                    if !remote.seek_in_flight.load(Ordering::Relaxed) {
                                        *room.paused.write().unwrap() = paused;
                                        *room.base_time_sec.write().unwrap() = exp;
                                        *room.playback_rate.write().unwrap() = rate;
                                        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                                        let snap = mgr.get_snapshot(&room);
                                        room.broadcast(
                                            "tick",
                                            &serde_json::json!({
                                                "epoch": room.pipeline.current_epoch(),
                                                "expectedTimeSec": snap.expected_time_sec,
                                                "paused": snap.paused,
                                                "playbackRate": snap.playback_rate,
                                                "serverNowMs": snap.server_now_ms
                                            }),
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
                tokio::select! {
                    _ = remote.cancel.cancelled() => return,
                    _ = tokio::time::sleep(Duration::from_millis(1500)) => {}
                }
            }
        });
    }

    fn sync_mirror_state(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
        remote: &Arc<RemoteHostSync>,
        rsnap: CinemaRoomSnapshot,
    ) {
        {
            let mut off = remote.remote_clock_offset_ms.lock().unwrap();
            let sample = now_ms() as i64 - rsnap.server_now_ms as i64;
            *off = (*off + sample) / 2;
        }
        *remote.latest_remote_snap.lock().unwrap() = rsnap.clone();
        room.allow_all_control.store(rsnap.allow_all_control, Ordering::Relaxed);
        room.privileged_viewers.clear();
        for id in &rsnap.privileged_viewer_ids {
            room.privileged_viewers.insert(id.clone());
        }
        *room.playback_rate.write().unwrap() = rsnap.playback_rate;
        *room.viewers_override.write().unwrap() = Some(rsnap.viewers.max(1));
        if let Some(vl) = rsnap.viewer_list {
            *room.viewer_list_override.write().unwrap() = Some(vl);
        }

        let target = Self::compute_remote_expected(remote);
        let (min_s, max_s, ended) = room.pipeline.get_available_range_sec();
        let needs_seek = room.pipeline.is_suspended_idle_paused()
            || target < min_s - 0.5
            || (!ended && target > max_s + 2.5)
            || (ended && target > max_s + 0.5);

        if needs_seek {
            if remote.seek_in_flight.swap(true, Ordering::SeqCst) {
                remote.seek_queued.store(true, Ordering::Relaxed);
                return;
            }
            let mgr = Arc::clone(self);
            let room_c = room.clone();
            let remote_c = remote.clone();
            tokio::spawn(async move {
                loop {
                    remote_c.seek_queued.store(false, Ordering::Relaxed);
                    let t = Self::compute_remote_expected(&remote_c);
                    room_c.broadcast("seeking", &serde_json::json!({ "targetSec": t }));
                    if let Ok(info) = room_c.pipeline.seek(t, &remote_c.cancel).await {
                        let latest = remote_c.latest_remote_snap.lock().unwrap().clone();
                        *room_c.paused.write().unwrap() = latest.paused;
                        *room_c.base_time_sec.write().unwrap() =
                            info.start_offset_sec.max(Self::compute_remote_expected(&remote_c));
                        room_c.updated_at_ms.store(now_ms(), Ordering::Relaxed);
                        room_c.revision.fetch_add(1, Ordering::SeqCst);
                        let snap = mgr.get_snapshot(&room_c);
                        room_c.broadcast("state", &snap);
                    }
                    if !remote_c.seek_queued.load(Ordering::Relaxed) || remote_c.cancel.is_cancelled() {
                        break;
                    }
                }
                remote_c.seek_in_flight.store(false, Ordering::SeqCst);
            });
            return;
        }

        if remote.seek_in_flight.load(Ordering::Relaxed) {
            return;
        }
        *room.paused.write().unwrap() = rsnap.paused;
        *room.base_time_sec.write().unwrap() = target;
        room.updated_at_ms.store(now_ms(), Ordering::Relaxed);
        room.revision.fetch_add(1, Ordering::SeqCst);
        let snap = self.get_snapshot(room);
        room.broadcast("state", &snap);
    }

    /// Advances the active room to the next episode seamlessly if available inside the same season-pack
    /// torrent or local folder; otherwise signals the host to open Stremio Web directly on that episode.
    pub async fn try_advance_next_episode(
        self: &Arc<Self>,
        room: &Arc<CinemaRoom>,
    ) -> Result<serde_json::Value, String> {
        let current_media = room
            .media
            .read()
            .unwrap()
            .clone()
            .ok_or_else(|| "No hay contenido activo en la sala.".to_string())?;
        let next_ep = current_media
            .next_episode
            .clone()
            .ok_or_else(|| "No hay siguiente episodio disponible.".to_string())?;

        // Helper: resolve the FOLLOWING episode (after `next_ep`) so the button keeps working episode after episode!
        let following_ep = self
            .resolve_following_episode(&next_ep)
            .await;

        let series_name = next_ep
            .series_name
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                current_media
                    .title
                    .split(" · ")
                    .next()
                    .unwrap_or(&current_media.title)
                    .to_string()
            });
        let next_title = format!("{} · {}", series_name, next_ep.label);

        // Path A: Same multi-episode season-pack torrent (instant zero-leave episode transition!)
        if let Some(ih) = current_media.info_hash.as_deref().filter(|s| s.len() == 40) {
            if let Some((next_file_idx, next_filename)) = self.torrent_engine.find_episode_file_idx(
                ih,
                next_ep.season,
                next_ep.episode,
                current_media.file_idx,
            ) {
                let mut next_media = current_media.clone();
                next_media.id = next_ep.id.clone();
                next_media.media_type = MediaType::Series;
                next_media.title = next_title;
                next_media.subtitle = next_ep.title.clone();
                next_media.filename = Some(next_filename.clone());
                next_media.file_idx = Some(next_file_idx);
                next_media.next_episode = following_ep;

                let stream = StremioStreamItem {
                    addon_name: "Rust BT".to_string(),
                    info_hash: Some(ih.to_string()),
                    file_idx: Some(next_file_idx),
                    sources: current_media.trackers.clone(),
                    ..Default::default()
                };

                room.broadcast("seeking", &serde_json::json!({ "targetSec": 0.0, "clearCache": true }));
                let cancel = self.begin_launch_token();
                let snap = self.start_media(room, next_media, stream, &cancel).await?;
                return Ok(serde_json::json!({
                    "ok": true,
                    "mode": "switched",
                    "snapshot": snap
                }));
            }
        }

        // Path B: Local file in the same folder
        if let Some(lp) = next_ep.local_path.as_deref().filter(|p| std::path::Path::new(p).is_file()) {
            let mut next_media = current_media.clone();
            next_media.id = next_ep.id.clone();
            next_media.media_type = MediaType::Series;
            next_media.title = next_title;
            next_media.subtitle = next_ep.title.clone();
            next_media.source_url = lp.to_string();
            next_media.filename = std::path::Path::new(lp)
                .file_name()
                .map(|s| s.to_string_lossy().into_owned());
            next_media.next_episode = following_ep;

            let stream = StremioStreamItem {
                addon_name: "Local".to_string(),
                url: Some(lp.to_string()),
                ..Default::default()
            };

            room.broadcast("seeking", &serde_json::json!({ "targetSec": 0.0, "clearCache": true }));
            let cancel = self.begin_launch_token();
            let snap = self.start_media(room, next_media, stream, &cancel).await?;
            return Ok(serde_json::json!({
                "ok": true,
                "mode": "switched",
                "snapshot": snap
            }));
        }

        // Path C: Single-episode torrent / external stream -> open Stremio Web directly on the next episode!
        let stremio_url = next_ep.stremio_url.clone().or_else(|| {
            next_ep.imdb_id.as_deref().map(|imdb| {
                format!(
                    "https://web.stremio.com/#/detail/series/{}/{}",
                    url::form_urlencoded::byte_serialize(imdb.as_bytes()).collect::<String>(),
                    url::form_urlencoded::byte_serialize(next_ep.id.as_bytes()).collect::<String>()
                )
            })
        });
        Ok(serde_json::json!({
            "ok": true,
            "mode": "open_stremio",
            "stremioUrl": stremio_url,
            "nextEpisode": next_ep
        }))
    }

    async fn resolve_following_episode(&self, cur: &NextEpisodeInfo) -> Option<NextEpisodeInfo> {
        // 1. If local file, check sibling file in the same folder first
        let mut sibling_local: Option<(u32, u32, String)> = None;
        if let Some(lp) = cur.local_path.as_deref() {
            let p = std::path::Path::new(lp);
            if let Some(dir) = p.parent() {
                if let Ok(entries) = std::fs::read_dir(dir) {
                    let cur_canon = p.to_string_lossy().to_lowercase();
                    let next_candidates = [(cur.season, cur.episode + 1), (cur.season + 1, 1)];
                    let files: Vec<std::path::PathBuf> = entries
                        .flatten()
                        .map(|e| e.path())
                        .filter(|fp| fp.is_file() && fp.to_string_lossy().to_lowercase() != cur_canon)
                        .collect();
                    'outer: for (s, e) in next_candidates {
                        for fp in &files {
                            let name = fp.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                            let low = name.to_lowercase();
                            let is_vid = low.ends_with(".mkv") || low.ends_with(".mp4") || low.ends_with(".webm") || low.ends_with(".avi") || low.ends_with(".mov") || low.ends_with(".m4v");
                            if is_vid && crate::torrent::filename_matches_episode(&name, s, e) {
                                sibling_local = Some((s, e, fp.to_string_lossy().into_owned()));
                                break 'outer;
                            }
                        }
                    }
                }
            }
        }

        // 2. Query Cinemeta for official episode ordering if imdbId is known
        if let Some(imdb) = cur.imdb_id.as_deref().filter(|s| s.starts_with("tt")) {
            if let Some(meta) = self.stremio.get_meta_detail(MediaType::Series, imdb).await {
                if let Some(mut vids) = meta.videos {
                    vids.retain(|v| v.season.unwrap_or(0) > 0 && v.episode.unwrap_or(0) > 0);
                    vids.sort_by_key(|v| (v.season.unwrap_or(0), v.episode.unwrap_or(0)));
                    if let Some(pos) = vids.iter().position(|v| v.id == cur.id || (v.season == Some(cur.season) && v.episode == Some(cur.episode))) {
                        if let Some(nxt) = vids.get(pos + 1) {
                            let s = nxt.season.unwrap_or(cur.season);
                            let e = nxt.episode.unwrap_or(cur.episode + 1);
                            let lp = sibling_local
                                .as_ref()
                                .filter(|(ls, le, _)| *ls == s && *le == e)
                                .map(|(_, _, p)| p.clone());
                            return Some(NextEpisodeInfo {
                                id: nxt.id.clone(),
                                imdb_id: Some(imdb.to_string()),
                                series_name: Some(meta.name),
                                season: s,
                                episode: e,
                                label: format!("S{}E{}", s, e),
                                title: Some(nxt.title.clone()),
                                stremio_url: Some(format!(
                                    "https://web.stremio.com/#/detail/series/{}/{}",
                                    url::form_urlencoded::byte_serialize(imdb.as_bytes()).collect::<String>(),
                                    url::form_urlencoded::byte_serialize(nxt.id.as_bytes()).collect::<String>()
                                )),
                                local_path: lp,
                            });
                        }
                    }
                }
            }
        }

        sibling_local.map(|(s, e, path)| NextEpisodeInfo {
            id: format!("local:s{}e{}", s, e),
            imdb_id: cur.imdb_id.clone(),
            series_name: cur.series_name.clone(),
            season: s,
            episode: e,
            label: format!("S{}E{}", s, e),
            title: None,
            stremio_url: None,
            local_path: Some(path),
        })
    }

    pub async fn close_room_by_token(&self, token: &str, reason: &str) {
        let Some((_, room)) = self.rooms.remove(token) else {
            return;
        };
        info!("Closing room {} ({})", token, reason);
        self.closed_reasons.insert(token.to_string(), reason.to_string());
        self.remote_miss_streak.remove(token);
        if self.active_room_token.read().unwrap().as_deref() == Some(token) {
            *self.active_room_token.write().unwrap() = None;
        }
        if let Some(rh) = &room.remote_host {
            rh.cancel.cancel();
        }
        self.clear_seek_barrier(&room);
        room.broadcast("closed", &serde_json::json!({ "reason": reason }));
        room.clients.clear();
        room.pipeline.stop().await;

        // Release torrent storage immediately so 0 residual bytes remain on disk!
        let ih_opt = room
            .media
            .read()
            .unwrap()
            .as_ref()
            .and_then(|m| m.info_hash.clone());
        if let Some(ih) = ih_opt {
            self.torrent_engine.drop_torrent(&ih).await;
        }
    }

    pub async fn close_active_room(&self, reason: &str) {
        let tok = self.active_room_token.read().unwrap().clone();
        if let Some(t) = tok {
            self.close_room_by_token(&t, reason).await;
        }
    }

    pub async fn close_viewer_mirror_if_any(&self) {
        let mirror_tokens: Vec<String> = self
            .rooms
            .iter()
            .filter(|e| e.value().is_mirror)
            .map(|e| e.key().clone())
            .collect();
        for t in mirror_tokens {
            self.close_room_by_token(&t, "Has salido de la sala.").await;
        }
    }

    pub async fn close_all_rooms(&self, reason: &str) {
        self.cancel_launch();
        let tokens: Vec<String> = self.rooms.iter().map(|e| e.key().clone()).collect();
        for t in tokens {
            self.close_room_by_token(&t, reason).await;
        }
        self.torrent_engine.drop_all_and_cleanup().await;
    }
}
