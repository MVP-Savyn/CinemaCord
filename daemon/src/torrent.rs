use dashmap::DashMap;
use librqbit::{AddTorrent, AddTorrentOptions, AddTorrentResponse, ManagedTorrent, Session, SessionOptions};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::OnceCell;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

pub const DEFAULT_PUBLIC_TRACKERS: &[&str] = &[
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://tracker.bittor.pw:1337/announce",
    "udp://public.popcorn-tracker.org:6969/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://tracker.openbittorrent.com:6969/announce",
    "http://tracker.opentrackr.org:1337/announce",
];

#[derive(Debug, Clone, Default)]
pub struct TorrentLiveStats {
    pub download_speed_bps: u64,
    pub upload_speed_bps: u64,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub peers: usize,
    pub unchoked: usize,
    pub queued: usize,
    pub seeds: usize,
    pub ready: bool,
}

#[derive(Clone)]
pub struct ActiveTorrentEntry {
    pub info_hash: String,
    pub torrent_id: usize,
    pub handle: Arc<ManagedTorrent>,
    pub file_idx: usize,
    pub file_len: u64,
    pub filename: String,
}

pub struct TorrentEngine {
    root_dir: PathBuf,
    session: OnceCell<Arc<Session>>,
    active: DashMap<String, ActiveTorrentEntry>,
}

impl TorrentEngine {
    pub fn new() -> Self {
        let root_dir = std::env::temp_dir().join(format!("cinemacord-bt-{}", std::process::id()));
        Self {
            root_dir,
            session: OnceCell::new(),
            active: DashMap::new(),
        }
    }

    async fn ensure_session(&self) -> Result<Arc<Session>, String> {
        self.session
            .get_or_try_init(|| async {
                let _ = std::fs::create_dir_all(&self.root_dir);
                let opts = SessionOptions {
                    persistence: None,
                    fastresume: false,
                    ..Default::default()
                };
                Session::new_with_opts(self.root_dir.clone(), opts)
                    .await
                    .map_err(|e| format!("No se pudo inicializar el motor BitTorrent nativo: {}", e))
            })
            .await
            .cloned()
    }

    pub fn build_magnet_uri(info_hash: &str, display_name: Option<&str>, trackers: Option<&[String]>) -> String {
        let hash = info_hash.trim().to_lowercase();
        let mut qs = format!("xt=urn:btih:{}", hash);
        if let Some(dn) = display_name.filter(|s| !s.trim().is_empty()) {
            qs.push_str("&dn=");
            qs.push_str(&url::form_urlencoded::byte_serialize(dn.trim().as_bytes()).collect::<String>());
        }
        let mut seen = std::collections::HashSet::new();
        if let Some(trs) = trackers {
            for raw in trs {
                let cleaned = raw
                    .trim()
                    .strip_prefix("tracker:")
                    .or_else(|| raw.trim().strip_prefix("TRACKER:"))
                    .unwrap_or(raw.trim());
                if (cleaned.starts_with("udp://") || cleaned.starts_with("http://") || cleaned.starts_with("https://"))
                    && seen.insert(cleaned.to_string())
                {
                    qs.push_str("&tr=");
                    qs.push_str(&url::form_urlencoded::byte_serialize(cleaned.as_bytes()).collect::<String>());
                }
            }
        }
        for tr in DEFAULT_PUBLIC_TRACKERS {
            if seen.insert((*tr).to_string()) {
                qs.push_str("&tr=");
                qs.push_str(&url::form_urlencoded::byte_serialize(tr.as_bytes()).collect::<String>());
            }
        }
        format!("magnet:?{}", qs)
    }

    /// Adds (or reuses) a torrent by infoHash + optional fileIdx + trackers and selects the video file.
    pub async fn open_torrent(
        &self,
        info_hash: &str,
        requested_file_idx: Option<usize>,
        trackers: Option<&[String]>,
        display_name: Option<&str>,
        cancel: &CancellationToken,
    ) -> Result<ActiveTorrentEntry, String> {
        let hash = info_hash.trim().to_lowercase();
        if hash.len() != 40 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("infoHash de torrent inválido.".to_string());
        }

        if let Some(existing) = self.active.get(&hash) {
            let mut entry = existing.value().clone();
            drop(existing);
            if requested_file_idx.is_none() || requested_file_idx == Some(entry.file_idx) {
                return Ok(entry);
            }
            if let Some(new_idx) = requested_file_idx {
                let maybe_meta = entry.handle.with_metadata(|m| {
                    m.file_infos.get(new_idx).map(|fi| {
                        let name = fi
                            .relative_filename
                            .file_name()
                            .map(|s| s.to_string_lossy().into_owned())
                            .unwrap_or_else(|| format!("video_{}.mkv", new_idx));
                        (fi.len, name)
                    })
                });
                if let Ok(Some((new_len, new_name))) = maybe_meta {
                    let session = self.ensure_session().await?;
                    let mut only_files = std::collections::HashSet::new();
                    only_files.insert(new_idx);
                    let _ = session.update_only_files(&entry.handle, &only_files).await;
                    entry.file_idx = new_idx;
                    entry.file_len = new_len;
                    entry.filename = new_name;
                    self.active.insert(hash.clone(), entry.clone());
                    info!(
                        "TorrentEngine switched file hash={} file_idx={} size={} name={}",
                        hash, entry.file_idx, entry.file_len, entry.filename
                    );
                    return Ok(entry);
                }
            }
        }

        let session = self.ensure_session().await?;
        let magnet = Self::build_magnet_uri(&hash, display_name, trackers);

        // CRITICAL: Never let librqbit start downloading all files of a multi-episode season pack!
        // If file_idx is already known (Stremio always provides it), restrict via `only_files` immediately.
        // Otherwise add `paused: true` first, resolve metadata, pick the main video file, update `only_files`, then unpause.
        let started_paused = requested_file_idx.is_none();
        let add_opts = AddTorrentOptions {
            overwrite: true,
            paused: started_paused,
            only_files: requested_file_idx.map(|i| vec![i]),
            output_folder: Some(self.root_dir.join(&hash).to_string_lossy().into_owned()),
            ..Default::default()
        };

        let add_fut = session.add_torrent(AddTorrent::from_url(&magnet), Some(add_opts));
        let resp = tokio::select! {
            _ = cancel.cancelled() => return Err("__CINEMACORD_CANCELLED__".to_string()),
            r = tokio::time::timeout(Duration::from_secs(40), add_fut) => {
                match r {
                    Ok(Ok(v)) => v,
                    Ok(Err(e)) => return Err(format!("No se pudo conectar al torrent: {}", e)),
                    Err(_) => return Err("Tiempo de espera agotado descargando metadatos del torrent (sin seeds/peers).".to_string()),
                }
            }
        };

        let (torrent_id, handle) = match resp {
            AddTorrentResponse::Added(id, h) => (id, h),
            AddTorrentResponse::AlreadyManaged(id, h) => (id, h),
            AddTorrentResponse::ListOnly(_) => {
                return Err("El torrent se abrió solo en modo listado.".to_string());
            }
        };

        // Wait until metadata (file list) is available
        let meta_wait = async {
            let deadline = tokio::time::Instant::now() + Duration::from_secs(35);
            loop {
                if cancel.is_cancelled() {
                    return Err("__CINEMACORD_CANCELLED__".to_string());
                }
                let has_meta = handle
                    .with_metadata(|m| !m.file_infos.is_empty())
                    .unwrap_or(false);
                if has_meta {
                    return Ok(());
                }
                if tokio::time::Instant::now() >= deadline {
                    return Err("Tiempo de espera agotado esperando metadatos del torrent.".to_string());
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        };
        meta_wait.await?;

        // Choose requested file_idx if valid, otherwise pick largest video file
        let (file_idx, file_len, filename) = handle
            .with_metadata(|m| {
                if let Some(idx) = requested_file_idx {
                    if let Some(fi) = m.file_infos.get(idx) {
                        let name = fi
                            .relative_filename
                            .file_name()
                            .map(|s| s.to_string_lossy().into_owned())
                            .unwrap_or_else(|| format!("video_{}.mkv", idx));
                        return Ok((idx, fi.len, name));
                    }
                }
                let mut best_video: Option<(usize, u64, String)> = None;
                let mut best_any: Option<(usize, u64, String)> = None;
                for (i, fi) in m.file_infos.iter().enumerate() {
                    let name = fi
                        .relative_filename
                        .file_name()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let lower = name.to_lowercase();
                    let is_vid = lower.ends_with(".mkv")
                        || lower.ends_with(".mp4")
                        || lower.ends_with(".webm")
                        || lower.ends_with(".avi")
                        || lower.ends_with(".mov")
                        || lower.ends_with(".m4v")
                        || lower.ends_with(".ts");
                    if is_vid && best_video.as_ref().map_or(true, |b| fi.len > b.1) {
                        best_video = Some((i, fi.len, name.clone()));
                    }
                    if best_any.as_ref().map_or(true, |b| fi.len > b.1) {
                        best_any = Some((i, fi.len, name));
                    }
                }
                best_video
                    .or(best_any)
                    .ok_or_else(|| "El torrent no contiene archivos reproducibles.".to_string())
            })
            .map_err(|e| format!("Error leyendo metadatos del torrent: {}", e))??;

        // Restrict download strictly to the selected video file so we never waste bandwidth/disk on extras
        let mut only_files = std::collections::HashSet::new();
        only_files.insert(file_idx);
        let _ = session.update_only_files(&handle, &only_files).await;
        if started_paused {
            if let Err(e) = session.unpause(&handle).await {
                warn!("Failed to unpause torrent after selecting file_idx={}: {}", file_idx, e);
            }
        }

        let entry = ActiveTorrentEntry {
            info_hash: hash.clone(),
            torrent_id,
            handle,
            file_idx,
            file_len,
            filename,
        };
        info!(
            "TorrentEngine opened hash={} file_idx={} size={} name={}",
            hash, entry.file_idx, entry.file_len, entry.filename
        );
        self.active.insert(hash, entry.clone());
        Ok(entry)
    }

    pub fn get_entry(&self, info_hash: &str) -> Option<ActiveTorrentEntry> {
        self.active
            .get(&info_hash.trim().to_lowercase())
            .map(|e| e.value().clone())
    }

    /// Searches a loaded multi-file (season pack) torrent for the matching next episode video file.
    pub fn find_episode_file_idx(
        &self,
        info_hash: &str,
        season: u32,
        episode: u32,
        exclude_idx: Option<usize>,
    ) -> Option<(usize, String)> {
        let entry = self.get_entry(info_hash)?;
        entry
            .handle
            .with_metadata(|m| {
                let mut candidates: Vec<(usize, String, u64)> = Vec::new();
                for (i, fi) in m.file_infos.iter().enumerate() {
                    if exclude_idx == Some(i) || fi.len < 20 * 1024 * 1024 {
                        continue;
                    }
                    let rel = fi.relative_filename.to_string_lossy().into_owned();
                    let name = fi
                        .relative_filename
                        .file_name()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_else(|| rel.clone());
                    let lower = name.to_lowercase();
                    let is_vid = lower.ends_with(".mkv")
                        || lower.ends_with(".mp4")
                        || lower.ends_with(".webm")
                        || lower.ends_with(".avi")
                        || lower.ends_with(".mov")
                        || lower.ends_with(".m4v")
                        || lower.ends_with(".ts");
                    if !is_vid || lower.contains("sample") || lower.contains("ncop") || lower.contains("nced") {
                        continue;
                    }
                    if filename_matches_episode(&rel, season, episode) {
                        candidates.push((i, name, fi.len));
                    }
                }
                candidates
                    .into_iter()
                    .max_by_key(|(_, _, len)| *len)
                    .map(|(i, name, _)| (i, name))
            })
            .ok()
            .flatten()
    }

    /// Opens a native `AsyncRead + AsyncSeek` stream directly into the selected torrent file.
    pub async fn open_file_stream(
        &self,
        info_hash: &str,
    ) -> Result<(impl tokio::io::AsyncRead + tokio::io::AsyncSeek + Unpin + Send + 'static, u64, String), String> {
        let entry = self
            .get_entry(info_hash)
            .ok_or_else(|| "Torrent no cargado en el motor nativo.".to_string())?;
        let stream = entry
            .handle
            .clone()
            .stream(entry.file_idx)
            .await
            .map_err(|e| format!("No se pudo abrir FileStream de librqbit: {}", e))?;
        Ok((stream, entry.file_len, entry.filename))
    }

    /// Warms the first bytes (header) of the torrent file so ffprobe starts rapidly.
    pub async fn warm_header(&self, info_hash: &str, cancel: &CancellationToken) -> Result<(), String> {
        let (mut stream, file_len, _) = self.open_file_stream(info_hash).await?;
        let target = file_len.min(256 * 1024) as usize;
        if target == 0 {
            return Ok(());
        }
        let mut buf = vec![0u8; 64 * 1024];
        let mut read_total = 0usize;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(35);

        while read_total < target {
            if cancel.is_cancelled() {
                return Err("__CINEMACORD_CANCELLED__".to_string());
            }
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                // Non-fatal: let ffprobe continue if at least some bytes or peers exist
                if read_total > 0 {
                    break;
                }
                return Err("El torrent tarda demasiado en descargar las primeras piezas (sin seeds activos).".to_string());
            }
            let to_read = buf.len().min(target - read_total);
            tokio::select! {
                _ = cancel.cancelled() => return Err("__CINEMACORD_CANCELLED__".to_string()),
                r = tokio::time::timeout(remaining, stream.read(&mut buf[..to_read])) => {
                    match r {
                        Ok(Ok(0)) => break,
                        Ok(Ok(n)) => read_total += n,
                        Ok(Err(e)) => return Err(format!("Error leyendo cabecera del torrent: {}", e)),
                        Err(_) => {
                            if read_total > 0 { break; }
                            return Err("Tiempo de espera agotado calentando el torrent.".to_string());
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// Reads the first 64 KB + last 64 KB directly from `librqbit` for OpenSubtitles hashing.
    pub async fn read_head_and_tail_64k(&self, info_hash: &str) -> Result<(u64, Vec<u8>, Vec<u8>), String> {
        let (mut stream, file_len, _) = self.open_file_stream(info_hash).await?;
        const CHUNK: usize = 65536;
        if file_len < CHUNK as u64 {
            return Err("Archivo demasiado pequeño para hash OpenSubtitles.".to_string());
        }
        let mut head = vec![0u8; CHUNK];
        tokio::time::timeout(Duration::from_secs(10), stream.read_exact(&mut head))
            .await
            .map_err(|_| "Timeout leyendo cabecera para OpenSubtitles".to_string())?
            .map_err(|e| e.to_string())?;

        stream
            .seek(std::io::SeekFrom::Start(file_len - CHUNK as u64))
            .await
            .map_err(|e| e.to_string())?;
        let mut tail = vec![0u8; CHUNK];
        tokio::time::timeout(Duration::from_secs(12), stream.read_exact(&mut tail))
            .await
            .map_err(|_| "Timeout leyendo cola para OpenSubtitles".to_string())?
            .map_err(|e| e.to_string())?;

        Ok((file_len, head, tail))
    }

    pub fn get_live_stats(&self, info_hash: &str) -> Option<TorrentLiveStats> {
        let entry = self.get_entry(info_hash)?;
        let snap = entry.handle.stats();
        let (dl_bps, ul_bps, peers, unchoked, queued, seeds) = if let Some(live) = &snap.live {
            let dl = (live.download_speed.mbps * 1_000_000.0 / 8.0).max(0.0) as u64;
            let ul = (live.upload_speed.mbps * 1_000_000.0 / 8.0).max(0.0) as u64;
            let p = &live.snapshot.peer_stats;
            (
                dl,
                ul,
                p.live as usize,
                p.live as usize,
                p.queued as usize,
                p.seen as usize,
            )
        } else {
            (0, 0, 0, 0, 0, 0)
        };
        Some(TorrentLiveStats {
            download_speed_bps: dl_bps,
            upload_speed_bps: ul_bps,
            downloaded_bytes: snap.progress_bytes,
            total_bytes: if snap.total_bytes > 0 {
                snap.total_bytes
            } else {
                entry.file_len
            },
            peers,
            unchoked,
            queued,
            seeds,
            ready: snap.progress_bytes > 0,
        })
    }

    pub async fn drop_torrent(&self, info_hash: &str) {
        let hash = info_hash.trim().to_lowercase();
        let removed = self.active.remove(&hash).map(|(_, v)| v);
        if let Some(entry) = removed {
            if let Some(session) = self.session.get() {
                if let Err(e) = session
                    .delete(librqbit::api::TorrentIdOrHash::Id(entry.torrent_id), true)
                    .await
                {
                    warn!("Failed to delete torrent {} cleanly: {}", hash, e);
                }
            }
            let dir = self.root_dir.join(&hash);
            let _ = tokio::fs::remove_dir_all(&dir).await;
        }
    }

    pub async fn drop_all_and_cleanup(&self) {
        let hashes: Vec<String> = self.active.iter().map(|e| e.key().clone()).collect();
        for h in hashes {
            self.drop_torrent(&h).await;
        }
        let _ = std::fs::remove_dir_all(&self.root_dir);
    }
}

impl Drop for TorrentEngine {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root_dir);
    }
}

pub fn filename_matches_episode(path_or_name: &str, season: u32, episode: u32) -> bool {
    let lower = path_or_name.to_lowercase();
    let s_pad = format!("{:02}", season);
    let e_pad = format!("{:02}", episode);
    let e_pad3 = format!("{:03}", episode);

    // 1. Explicit SxxExx or NxNN patterns (strongest signal, handles multi-season packs!)
    let explicit_re = regex::Regex::new(
        r"(?i)(?:^|[^a-z0-9])(?:s0*(\d{1,2})\s*[-._ ]?\s*e0*(\d{1,3})|0*(\d{1,2})x0*(\d{1,3}))(?:[^0-9]|$)"
    )
    .ok();
    if let Some(re) = explicit_re {
        let mut found_explicit = false;
        for cap in re.captures_iter(&lower) {
            found_explicit = true;
            let s_val = cap
                .get(1)
                .or_else(|| cap.get(3))
                .and_then(|m| m.as_str().parse::<u32>().ok());
            let e_val = cap
                .get(2)
                .or_else(|| cap.get(4))
                .and_then(|m| m.as_str().parse::<u32>().ok());
            if s_val == Some(season) && e_val == Some(episode) {
                return true;
            }
        }
        // If filename explicitly tagged a DIFFERENT S/E pair, don't false-match on bare numbers
        if found_explicit {
            return false;
        }
    }

    // 2. Anime / single-season pack patterns (e.g. "Death Note - 03 [1080p].mkv", "Ep 03", "E03")
    let anime_patterns = [
        format!(r"(?i)(?:^|[^a-z0-9])(?:ep?\.?\s*|episode\s*)0*{}(?:[^0-9]|$)", episode),
        format!(r"(?i)(?:^|[\s._\-\[\(])(?:-\s*)?(?:{}|{})(?:[\s._\-\]\)]|v\d)", e_pad, e_pad3),
    ];
    for pat in &anime_patterns {
        if let Ok(re) = regex::Regex::new(pat) {
            if re.is_match(&lower) {
                // If season > 1 and path mentions another season folder/tag, guard against mismatch
                if season > 1 {
                    let s_tag = format!("s{}", s_pad);
                    let s_word = format!("season {}", season);
                    let s_word0 = format!("season {}", s_pad);
                    if lower.contains("season") && !lower.contains(&s_word) && !lower.contains(&s_word0) && !lower.contains(&s_tag) {
                        return false;
                    }
                }
                return true;
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::filename_matches_episode;

    #[test]
    fn matches_season_pack_episodes_accurately() {
        assert!(filename_matches_episode("Death Note - 03 [BD 1080p].mkv", 1, 3));
        assert!(!filename_matches_episode("Death Note - 02 [BD 1080p].mkv", 1, 3));
        assert!(filename_matches_episode("Breaking.Bad.S02E05.1080p.BluRay.mkv", 2, 5));
        assert!(!filename_matches_episode("Breaking.Bad.S01E05.1080p.BluRay.mkv", 2, 5));
        assert!(filename_matches_episode("Show.1x04.HDTV.mkv", 1, 4));
    }
}
