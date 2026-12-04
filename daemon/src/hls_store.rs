use bytes::Bytes;
use dashmap::DashMap;
use once_cell::sync::Lazy;
use regex::Regex;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use tokio::sync::Notify;

pub const HLS_SEGMENT_SECONDS: f64 = 2.0;
pub const HLS_KEEP_BEHIND_SEC: f64 = 120.0;

#[derive(Clone)]
pub struct StoredHlsObject {
    pub data: Bytes,
    pub content_type: &'static str,
    pub cache_control: &'static str,
    pub seg_index: Option<u32>,
}

/// Zero-copy, lock-free in-memory HLS segment + playlist + live WebVTT store for a single pipeline epoch.
/// Eliminates 100% of SSD wear and Windows file-handle locks during streaming and rapid seeking.
pub struct RamHlsStore {
    pub epoch: u32,
    pub start_offset_sec: f64,
    pub expected_duration_sec: f64,
    pub max_ram_bytes: u64,
    files: DashMap<String, StoredHlsObject>,
    live_subs: DashMap<usize, Arc<RwLock<Vec<u8>>>>,
    total_seg_bytes: AtomicU64,
    seg_count: AtomicU32,
    playlist_ended: AtomicBool,
    generated_end_sec: RwLock<f64>,
    pruned_min_seg_idx: AtomicU32,
    min_available_offset_sec: RwLock<f64>,
    pub notify: Notify,
}

impl RamHlsStore {
    pub fn new(epoch: u32, start_offset_sec: f64, expected_duration_sec: f64, max_ram_bytes: u64) -> Self {
        Self {
            epoch,
            start_offset_sec,
            expected_duration_sec: if expected_duration_sec.is_finite() && expected_duration_sec > 0.0 {
                expected_duration_sec
            } else {
                0.0
            },
            max_ram_bytes: max_ram_bytes.max(64 * 1024 * 1024),
            files: DashMap::new(),
            live_subs: DashMap::new(),
            total_seg_bytes: AtomicU64::new(0),
            seg_count: AtomicU32::new(0),
            playlist_ended: AtomicBool::new(false),
            generated_end_sec: RwLock::new(start_offset_sec),
            pruned_min_seg_idx: AtomicU32::new(0),
            min_available_offset_sec: RwLock::new(start_offset_sec),
            notify: Notify::new(),
        }
    }

    pub fn recommended_ram_cap_bytes() -> u64 {
        let mut sys = sysinfo::System::new();
        sys.refresh_memory();
        let total = sys.total_memory(); // bytes in sysinfo 0.33
        if total >= 16 * 1024 * 1024 * 1024 {
            384 * 1024 * 1024
        } else if total >= 8 * 1024 * 1024 * 1024 {
            256 * 1024 * 1024
        } else {
            160 * 1024 * 1024
        }
    }

    pub fn normalize_rel_path(rel_path: &str) -> Option<String> {
        let clean = rel_path.replace('\\', "/");
        let trimmed = clean.trim_start_matches('/');
        if trimmed.is_empty() || trimmed.contains("..") {
            return None;
        }
        Some(trimmed.to_string())
    }

    pub fn put_file(&self, rel_path: &str, data: Bytes) {
        let Some(key) = Self::normalize_rel_path(rel_path) else {
            return;
        };
        let lower = key.to_lowercase();
        let (content_type, cache_control) = if lower.ends_with(".m3u8") {
            ("application/vnd.apple.mpegurl; charset=utf-8", "no-cache, no-store")
        } else if lower.ends_with(".m4s") {
            ("video/iso.segment", "public, max-age=3600, immutable")
        } else if lower.ends_with(".mp4") {
            ("video/mp4", "public, max-age=3600, immutable")
        } else if lower.ends_with(".vtt") {
            ("text/vtt; charset=utf-8", "no-cache, no-store")
        } else {
            ("application/octet-stream", "no-store")
        };

        static RE_SEG: Lazy<Regex> = Lazy::new(|| Regex::new(r"seg_(\d+)\.m4s$").unwrap());
        let seg_index = RE_SEG
            .captures(&lower)
            .and_then(|c| c.get(1))
            .and_then(|m| m.as_str().parse::<u32>().ok());

        let mut data = data;
        // Parse video playlist metadata on every update
        if lower == "video/index.m3u8" || lower == "index.m3u8" {
            if let Ok(txt) = std::str::from_utf8(&data) {
                let (count, dur_sum, ended) = parse_playlist_stats(txt);
                let gen_end = self.start_offset_sec + dur_sum;
                self.seg_count.store(count, Ordering::Relaxed);
                let premature_end = ended
                    && self.expected_duration_sec > 30.0
                    && gen_end < self.expected_duration_sec - 15.0;
                if ended && !premature_end {
                    self.playlist_ended.store(true, Ordering::Relaxed);
                } else if premature_end {
                    // FFmpeg exited early and flushed #EXT-X-ENDLIST -> strip it so hls.js doesn't falsely end playback while the governor recovers
                    let cleaned = txt
                        .lines()
                        .filter(|l| l.trim() != "#EXT-X-ENDLIST")
                        .collect::<Vec<_>>()
                        .join("\n")
                        + "\n";
                    data = Bytes::from(cleaned);
                }
                if let Ok(mut end_guard) = self.generated_end_sec.write() {
                    *end_guard = gen_end;
                }
            }
        }

        let new_len = data.len() as u64;

        let obj = StoredHlsObject {
            data,
            content_type,
            cache_control,
            seg_index,
        };

        let old = self.files.insert(key, obj);
        if seg_index.is_some() {
            if let Some(prev) = old {
                let prev_len = prev.data.len() as u64;
                if new_len >= prev_len {
                    self.total_seg_bytes.fetch_add(new_len - prev_len, Ordering::Relaxed);
                } else {
                    self.total_seg_bytes.fetch_sub(prev_len - new_len, Ordering::Relaxed);
                }
            } else {
                self.total_seg_bytes.fetch_add(new_len, Ordering::Relaxed);
            }
        }

        self.notify.notify_waiters();
    }

    pub fn get_file(&self, rel_path: &str) -> Option<StoredHlsObject> {
        let key = Self::normalize_rel_path(rel_path)?;
        self.files.get(&key).map(|entry| entry.value().clone())
    }

    /// Returns true if `rel_path` refers to a media segment whose index was already pruned from RAM.
    /// Allows the HTTP handler to return 410 Gone so hls.js immediately re-anchors instead of looping on 404.
    pub fn is_segment_pruned(&self, rel_path: &str) -> bool {
        let min_pruned = self.pruned_min_seg_idx.load(Ordering::Relaxed);
        if min_pruned == 0 {
            return false;
        }
        let Some(key) = Self::normalize_rel_path(rel_path) else {
            return false;
        };
        let lower = key.to_lowercase();
        static RE_SEG: Lazy<Regex> = Lazy::new(|| Regex::new(r"seg_(\d+)\.m4s$").unwrap());
        RE_SEG
            .captures(&lower)
            .and_then(|c| c.get(1))
            .and_then(|m| m.as_str().parse::<u32>().ok())
            .is_some_and(|idx| idx < min_pruned)
    }

    pub fn has_master_and_segments(&self, min_segs: u32) -> bool {
        if !self.files.contains_key("master.m3u8") {
            return false;
        }
        let count = self.seg_count.load(Ordering::Relaxed);
        let ended = self.playlist_ended.load(Ordering::Relaxed);
        count >= min_segs || (count >= 1 && ended)
    }

    pub fn total_ram_bytes(&self) -> u64 {
        self.total_seg_bytes.load(Ordering::Relaxed)
    }

    pub fn generated_end_sec(&self) -> f64 {
        self.generated_end_sec
            .read()
            .map(|g| *g)
            .unwrap_or(self.start_offset_sec)
    }

    pub fn min_available_offset_sec(&self) -> f64 {
        self.min_available_offset_sec
            .read()
            .map(|g| *g)
            .unwrap_or(self.start_offset_sec)
    }

    pub fn has_playlist_ended(&self) -> bool {
        self.playlist_ended.load(Ordering::Relaxed)
    }

    /// Appends live chunk from FFmpeg's WebVTT side-tap HTTP POST stream straight into RAM.
    pub fn append_live_sub_chunk(&self, sub_idx: usize, chunk: &[u8]) {
        let entry = self
            .live_subs
            .entry(sub_idx)
            .or_insert_with(|| Arc::new(RwLock::new(Vec::with_capacity(4096))))
            .clone();
        if let Ok(mut buf) = entry.write() {
            // Cap a single text subtitle track at 16 MB for safety
            if buf.len() + chunk.len() <= 16 * 1024 * 1024 {
                buf.extend_from_slice(chunk);
            }
        };
    }

    pub fn read_live_sub_vtt(&self, sub_idx: usize) -> Option<String> {
        let entry = self.live_subs.get(&sub_idx)?.clone();
        let guard = entry.read().ok()?;
        if guard.is_empty() {
            return None;
        }
        let s = String::from_utf8_lossy(&guard).into_owned();
        if s.contains("WEBVTT") {
            Some(s)
        } else {
            None
        }
    }

    /// Instant O(k) RAM segment pruning — zero syscalls, zero disk I/O.
    pub fn prune_old_segments(&self, cursor_sec: f64) -> u64 {
        let gen_end = self.generated_end_sec();
        let mut total_bytes = self.total_ram_bytes();
        if gen_end <= cursor_sec + 12.0 || total_bytes < (self.max_ram_bytes * 72 / 100) {
            return total_bytes;
        }

        let Some(pl_obj) = self.files.get("video/index.m3u8").map(|e| e.data.clone()) else {
            return total_bytes;
        };
        let Ok(playlist_txt) = std::str::from_utf8(&pl_obj) else {
            return total_bytes;
        };

        let entries = parse_playlist_entries(playlist_txt, self.start_offset_sec);
        if entries.len() < 18 {
            return total_bytes;
        }

        let keep_behind_cutoff = cursor_sec - HLS_KEEP_BEHIND_SEC;
        let emergency_cutoff = self.start_offset_sec.max(cursor_sec - 28.0);
        let target_cap_bytes = self.max_ram_bytes * 85 / 100;
        let safe_prunable_count = entries.len().saturating_sub(14);
        let mut min_pruned = self.pruned_min_seg_idx.load(Ordering::Relaxed);
        let mut min_avail = self.min_available_offset_sec();

        for ent in entries.iter().take(safe_prunable_count) {
            if ent.idx < min_pruned {
                continue;
            }
            let behind_window = ent.end_sec < keep_behind_cutoff;
            let over_budget = total_bytes > self.max_ram_bytes && ent.end_sec < emergency_cutoff;
            if !behind_window && !over_budget {
                if total_bytes <= target_cap_bytes {
                    break;
                }
                if ent.end_sec >= emergency_cutoff {
                    break;
                }
            }

            let video_key = format!("video/{}", ent.file);
            let mut deleted_any = false;
            if let Some((_, removed)) = self.files.remove(&video_key) {
                let sz = removed.data.len() as u64;
                total_bytes = total_bytes.saturating_sub(sz);
                self.total_seg_bytes.fetch_sub(sz.min(self.total_seg_bytes.load(Ordering::Relaxed)), Ordering::Relaxed);
                deleted_any = true;
            }
            // Also prune any audio variant segment of the same index if present
            for ai in 0..4 {
                let akey = format!("audio_{}/{}", ai, ent.file);
                if let Some((_, removed)) = self.files.remove(&akey) {
                    let sz = removed.data.len() as u64;
                    total_bytes = total_bytes.saturating_sub(sz);
                    self.total_seg_bytes.fetch_sub(sz.min(self.total_seg_bytes.load(Ordering::Relaxed)), Ordering::Relaxed);
                    deleted_any = true;
                }
            }
            if deleted_any {
                min_pruned = min_pruned.max(ent.idx + 1);
                min_avail = min_avail.max(ent.end_sec);
            }
        }

        self.pruned_min_seg_idx.store(min_pruned, Ordering::Relaxed);
        if let Ok(mut g) = self.min_available_offset_sec.write() {
            *g = min_avail;
        }
        total_bytes
    }

    pub fn clear(&self) {
        self.files.clear();
        self.live_subs.clear();
        self.total_seg_bytes.store(0, Ordering::Relaxed);
        self.seg_count.store(0, Ordering::Relaxed);
    }
}

struct PlaylistEntry {
    idx: u32,
    file: String,
    end_sec: f64,
}

fn parse_playlist_stats(txt: &str) -> (u32, f64, bool) {
    let mut seg_count = 0u32;
    let mut dur_sum = 0.0f64;
    let mut ended = false;
    for raw_line in txt.lines() {
        let line = raw_line.trim();
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            if let Some(num_str) = rest.split(',').next() {
                if let Ok(d) = num_str.trim().parse::<f64>() {
                    if d.is_finite() && d > 0.0 {
                        dur_sum += d;
                    }
                }
            }
        } else if line == "#EXT-X-ENDLIST" {
            ended = true;
        } else if !line.is_empty() && !line.starts_with('#') && line.ends_with(".m4s") {
            seg_count += 1;
        }
    }
    (seg_count, dur_sum, ended)
}

fn parse_playlist_entries(txt: &str, start_offset_sec: f64) -> Vec<PlaylistEntry> {
    static RE_SEG: Lazy<Regex> = Lazy::new(|| Regex::new(r"seg_(\d+)\.m4s").unwrap());
    let mut entries = Vec::new();
    let mut cum_sec = 0.0f64;
    let mut pending_dur = HLS_SEGMENT_SECONDS;

    for raw_line in txt.lines() {
        let line = raw_line.trim();
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            if let Some(num_str) = rest.split(',').next() {
                if let Ok(d) = num_str.trim().parse::<f64>() {
                    if d.is_finite() && d > 0.0 {
                        pending_dur = d;
                    }
                }
            }
        } else if !line.is_empty() && !line.starts_with('#') {
            cum_sec += pending_dur;
            if let Some(caps) = RE_SEG.captures(line) {
                if let Ok(idx) = caps[1].parse::<u32>() {
                    entries.push(PlaylistEntry {
                        idx,
                        file: caps[0].to_string(),
                        end_sec: start_offset_sec + cum_sec,
                    });
                }
            }
            pending_dur = HLS_SEGMENT_SECONDS;
        }
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ram_hls_store_tracks_bytes_and_prunes_cleanly() {
        let cap = 64 * 1024 * 1024;
        let store = RamHlsStore::new(1, 0.0, 0.0, cap);
        store.put_file("master.m3u8", Bytes::from_static(b"#EXTM3U\n"));

        let mut pl = String::from("#EXTM3U\n#EXT-X-VERSION:7\n");
        let seg_blob = Bytes::from(vec![7u8; 3 * 1024 * 1024]); // 3 MB each
        for i in 0..25u32 {
            store.put_file(&format!("video/seg_{:05}.m4s", i), seg_blob.clone());
            pl.push_str(&format!("#EXTINF:2.000,\nseg_{:05}.m4s\n", i));
        }
        store.put_file("video/index.m3u8", Bytes::from(pl));

        assert!(store.has_master_and_segments(3));
        assert_eq!(store.total_ram_bytes(), 25 * 3 * 1024 * 1024);
        assert!((store.generated_end_sec() - 50.0).abs() < 0.01);

        // Cursor at 36s -> over 64 MB cap -> should prune earliest segments (< 36 - 28 = 8s) while preserving >=14 latest
        let after = store.prune_old_segments(36.0);
        assert!(after < 25 * 3 * 1024 * 1024);
        assert!(store.get_file("video/seg_00000.m4s").is_none());
        assert!(store.is_segment_pruned("video/seg_00000.m4s"));
        assert!(!store.is_segment_pruned("video/seg_00024.m4s"));
        assert!(store.get_file("video/seg_00024.m4s").is_some());
    }
}
