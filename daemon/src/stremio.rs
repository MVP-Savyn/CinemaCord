use base64::{engine::general_purpose::STANDARD as B64, Engine};
use dashmap::DashMap;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::torrent::TorrentEngine;
use crate::types::{
    MediaType, StremioAddonManifest, StremioCatalogItem, StremioMetaDetail, StremioServerStatus,
    StremioStreamItem, StremioSubtitleItem, StremioVideoEpisode,
};
use crate::utils::{get_data_dir, resolve_language_name, srt_to_vtt};

const CINEMETA_TRANSPORT: &str = "https://v3-cinemeta.strem.io/manifest.json";
const OPENSUBTITLES_V3_TRANSPORT: &str = "https://opensubtitles-v3.strem.io/manifest.json";
const STREMIO_API_BASE: &str = "https://api.strem.io/api";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedStremioConfig {
    #[serde(default)]
    server_url: String,
    #[serde(default)]
    auth_key: Option<String>,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    custom_addon_urls: Vec<String>,
    #[serde(default)]
    cached_addons: Vec<StremioAddonManifest>,
}

impl Default for PersistedStremioConfig {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            auth_key: None,
            email: None,
            custom_addon_urls: Vec::new(),
            cached_addons: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct MediaHashMetadata {
    pub video_hash: Option<String>,
    pub video_size: Option<u64>,
    pub filename: Option<String>,
}

pub struct StremioClient {
    http: reqwest::Client,
    config: RwLock<PersistedStremioConfig>,
    ext_sub_cache: DashMap<String, String>,
}

impl StremioClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("CinemaCord/0.3")
            .timeout(Duration::from_secs(12))
            .pool_max_idle_per_host(8)
            .build()
            .expect("reqwest client");
        let cfg = Self::load_config();
        Self {
            http,
            config: RwLock::new(cfg),
            ext_sub_cache: DashMap::new(),
        }
    }

    pub fn http_client(&self) -> &reqwest::Client {
        &self.http
    }

    fn config_path() -> PathBuf {
        get_data_dir().join("stremio-config.json")
    }

    fn load_config() -> PersistedStremioConfig {
        let p = Self::config_path();
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(parsed) = serde_json::from_str::<PersistedStremioConfig>(&raw) {
                return parsed;
            }
        }
        PersistedStremioConfig::default()
    }

    fn save_config(&self, cfg: &PersistedStremioConfig) {
        if let Ok(json) = serde_json::to_string_pretty(cfg) {
            let _ = std::fs::write(Self::config_path(), json);
        }
    }

    pub fn get_server_url(&self) -> String {
        self.config
            .read()
            .map(|c| c.server_url.clone())
            .unwrap_or_default()
    }

    pub fn set_server_url(&self, url: &str) {
        let clean = url.trim().trim_end_matches('/').to_string();
        if let Ok(mut cfg) = self.config.write() {
            cfg.server_url = clean;
            self.save_config(&cfg);
        }
    }

    pub async fn get_status(&self) -> StremioServerStatus {
        let addons = self.get_installed_addons().await;
        let (email, server_url) = self
            .config
            .read()
            .map(|c| (c.email.clone(), c.server_url.clone()))
            .unwrap_or((None, String::new()));

        StremioServerStatus {
            // Native Rust BitTorrent engine is always ready without needing external Stremio Service!
            running: true,
            base_url: if server_url.is_empty() {
                "rust://librqbit".to_string()
            } else {
                server_url
            },
            version: Some("cinemacord-rust-0.3.0".to_string()),
            addons_count: addons.len(),
            logged_in_email: email,
        }
    }

    pub async fn login_account(&self, email: &str, password: &str) -> serde_json::Value {
        let resp = self
            .http
            .post(format!("{}/login", STREMIO_API_BASE))
            .json(&serde_json::json!({
                "email": email.trim(),
                "password": password,
                "type": "Login",
                "facebook": false
            }))
            .send()
            .await;

        let Ok(r) = resp else {
            return serde_json::json!({ "ok": false, "error": "No se pudo conectar con api.strem.io" });
        };
        let Ok(body) = r.json::<serde_json::Value>().await else {
            return serde_json::json!({ "ok": false, "error": "Respuesta inválida de Stremio" });
        };

        if let Some(err) = body.get("error").and_then(|e| e.get("message")).and_then(|m| m.as_str()) {
            return serde_json::json!({ "ok": false, "error": err });
        }

        let Some(auth_key) = body
            .get("result")
            .and_then(|r| r.get("authKey"))
            .and_then(|k| k.as_str())
        else {
            return serde_json::json!({ "ok": false, "error": "Credenciales incorrectas" });
        };

        let resolved_email = body
            .get("result")
            .and_then(|r| r.get("user"))
            .and_then(|u| u.get("email"))
            .and_then(|e| e.as_str())
            .unwrap_or(email.trim())
            .to_string();

        if let Ok(mut cfg) = self.config.write() {
            cfg.auth_key = Some(auth_key.to_string());
            cfg.email = Some(resolved_email.clone());
            self.save_config(&cfg);
        }

        let addons = self.sync_addons_from_account().await;
        serde_json::json!({
            "ok": true,
            "email": resolved_email,
            "addonsCount": addons.len()
        })
    }

    pub fn logout_account(&self) {
        if let Ok(mut cfg) = self.config.write() {
            cfg.auth_key = None;
            cfg.email = None;
            cfg.cached_addons.clear();
            self.save_config(&cfg);
        }
    }

    pub async fn sync_addons_from_account(&self) -> Vec<StremioAddonManifest> {
        let auth_key = self
            .config
            .read()
            .ok()
            .and_then(|c| c.auth_key.clone());
        let Some(key) = auth_key else {
            return self.get_installed_addons().await;
        };

        let resp = self
            .http
            .post(format!("{}/addonCollectionGet", STREMIO_API_BASE))
            .json(&serde_json::json!({
                "type": "AddonCollectionGet",
                "authKey": key,
                "update": true
            }))
            .send()
            .await;

        let Ok(r) = resp else {
            return self.get_installed_addons().await;
        };
        let Ok(body) = r.json::<serde_json::Value>().await else {
            return self.get_installed_addons().await;
        };

        let mut parsed = Vec::new();
        if let Some(arr) = body
            .get("result")
            .and_then(|r| r.get("addons"))
            .and_then(|a| a.as_array())
        {
            for item in arr {
                let transport_url = item
                    .get("transportUrl")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                let Some(man) = item.get("manifest") else {
                    continue;
                };
                if transport_url.is_empty() {
                    continue;
                }
                if let Some(m) = parse_addon_manifest(man, &transport_url) {
                    parsed.push(m);
                }
            }
        }

        if let Ok(mut cfg) = self.config.write() {
            cfg.cached_addons = parsed;
            self.save_config(&cfg);
        }
        self.get_installed_addons().await
    }

    pub async fn fetch_manifest(&self, raw_url: &str) -> Result<StremioAddonManifest, String> {
        let mut clean = raw_url.trim().to_string();
        if clean.starts_with("stremio://") {
            clean = clean.replacen("stremio://", "https://", 1);
        }
        if !clean.ends_with("/manifest.json") {
            clean = format!("{}/manifest.json", clean.trim_end_matches('/'));
        }
        let resp = self
            .http
            .get(&clean)
            .send()
            .await
            .map_err(|e| format!("No se pudo leer el addon: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} leyendo {}", resp.status(), clean));
        }
        let val = resp
            .json::<serde_json::Value>()
            .await
            .map_err(|e| format!("Manifest JSON inválido: {}", e))?;
        parse_addon_manifest(&val, &clean)
            .ok_or_else(|| "El manifest del addon no es válido.".to_string())
    }

    pub async fn add_custom_addon(&self, raw_url: &str) -> serde_json::Value {
        match self.fetch_manifest(raw_url).await {
            Ok(manifest) => {
                if let Ok(mut cfg) = self.config.write() {
                    if !cfg.custom_addon_urls.contains(&manifest.transport_url) {
                        cfg.custom_addon_urls.push(manifest.transport_url.clone());
                    }
                    cfg.cached_addons.retain(|a| a.transport_url != manifest.transport_url);
                    cfg.cached_addons.push(manifest.clone());
                    self.save_config(&cfg);
                }
                serde_json::json!({ "ok": true, "manifest": manifest })
            }
            Err(err) => serde_json::json!({ "ok": false, "error": err }),
        }
    }

    pub fn remove_custom_addon(&self, transport_url: &str) {
        if let Ok(mut cfg) = self.config.write() {
            cfg.custom_addon_urls.retain(|u| u != transport_url);
            cfg.cached_addons.retain(|a| a.transport_url != transport_url);
            self.save_config(&cfg);
        }
    }

    pub async fn get_installed_addons(&self) -> Vec<StremioAddonManifest> {
        let mut list = self
            .config
            .read()
            .map(|c| c.cached_addons.clone())
            .unwrap_or_default();

        let has_cinemeta = list
            .iter()
            .any(|a| a.transport_url.contains("cinemeta") || a.id.contains("cinemeta"));
        if !has_cinemeta {
            if let Ok(m) = self.fetch_manifest(CINEMETA_TRANSPORT).await {
                list.insert(0, m);
            }
        }
        let has_os = list
            .iter()
            .any(|a| a.transport_url.contains("opensubtitles") || a.id.contains("opensubtitles"));
        if !has_os {
            if let Ok(m) = self.fetch_manifest(OPENSUBTITLES_V3_TRANSPORT).await {
                list.push(m);
            }
        }
        list
    }

    pub async fn get_library(&self) -> Vec<StremioCatalogItem> {
        let auth_key = self
            .config
            .read()
            .ok()
            .and_then(|c| c.auth_key.clone());
        let Some(key) = auth_key else {
            return Vec::new();
        };

        let Ok(resp) = self
            .http
            .post(format!("{}/datastoreGet", STREMIO_API_BASE))
            .json(&serde_json::json!({
                "authKey": key,
                "collection": "libraryItem",
                "all": true
            }))
            .send()
            .await
        else {
            return Vec::new();
        };
        let Ok(body) = resp.json::<serde_json::Value>().await else {
            return Vec::new();
        };

        let mut out = Vec::new();
        if let Some(arr) = body.get("result").and_then(|r| r.as_array()) {
            for item in arr {
                if item.get("removed").and_then(|b| b.as_bool()).unwrap_or(false) {
                    continue;
                }
                let t = item.get("type").and_then(|s| s.as_str()).unwrap_or("");
                let media_type = match t {
                    "movie" => MediaType::Movie,
                    "series" => MediaType::Series,
                    _ => continue,
                };
                let id = item
                    .get("_id")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                let name = item
                    .get("name")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                if id.is_empty() || name.is_empty() {
                    continue;
                }
                out.push(StremioCatalogItem {
                    id,
                    media_type,
                    name,
                    poster: item.get("poster").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    background: None,
                    logo: None,
                    release_info: item.get("year").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    imdb_rating: None,
                    genres: None,
                    description: None,
                });
            }
        }
        out.truncate(80);
        out
    }

    pub async fn browse_catalog(
        &self,
        media_type: MediaType,
        query: Option<&str>,
        catalog_id: Option<&str>,
        genre: Option<&str>,
    ) -> Vec<StremioCatalogItem> {
        let base = CINEMETA_TRANSPORT.trim_end_matches("/manifest.json");
        let type_str = match media_type {
            MediaType::Movie => "movie",
            MediaType::Series => "series",
        };
        let cat = catalog_id.filter(|s| !s.is_empty()).unwrap_or("top");
        let extra = if let Some(q) = query.map(str::trim).filter(|s| !s.is_empty()) {
            format!("/search={}", url::form_urlencoded::byte_serialize(q.as_bytes()).collect::<String>())
        } else if let Some(g) = genre.map(str::trim).filter(|s| !s.is_empty()) {
            format!("/genre={}", url::form_urlencoded::byte_serialize(g.as_bytes()).collect::<String>())
        } else {
            String::new()
        };

        let url = format!("{}/catalog/{}/{}{}.json", base, type_str, cat, extra);
        let Ok(resp) = self.http.get(&url).send().await else {
            return Vec::new();
        };
        let Ok(body) = resp.json::<serde_json::Value>().await else {
            return Vec::new();
        };

        let mut out = Vec::new();
        if let Some(arr) = body.get("metas").and_then(|m| m.as_array()) {
            for item in arr.iter().take(60) {
                let id = item.get("id").and_then(|s| s.as_str()).unwrap_or("").to_string();
                let name = item.get("name").and_then(|s| s.as_str()).unwrap_or("").to_string();
                if id.is_empty() || name.is_empty() {
                    continue;
                }
                out.push(StremioCatalogItem {
                    id,
                    media_type: media_type.clone(),
                    name,
                    poster: item.get("poster").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    background: item.get("background").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    logo: item.get("logo").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    release_info: item.get("releaseInfo").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    imdb_rating: item.get("imdbRating").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    genres: item.get("genres").and_then(|g| g.as_array()).map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    }),
                    description: item.get("description").and_then(|s| s.as_str()).map(|s| s.to_string()),
                });
            }
        }
        out
    }

    pub async fn get_meta_detail(&self, media_type: MediaType, id: &str) -> Option<StremioMetaDetail> {
        let base = CINEMETA_TRANSPORT.trim_end_matches("/manifest.json");
        let type_str = match media_type {
            MediaType::Movie => "movie",
            MediaType::Series => "series",
        };
        let enc_id: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();
        let url = format!("{}/meta/{}/{}.json", base, type_str, enc_id);
        let resp = self.http.get(&url).send().await.ok()?;
        let body = resp.json::<serde_json::Value>().await.ok()?;
        let m = body.get("meta")?;

        let videos = m.get("videos").and_then(|v| v.as_array()).map(|arr| {
            arr.iter()
                .filter_map(|ep| {
                    let ep_id = ep.get("id").and_then(|s| s.as_str())?.to_string();
                    let title = ep
                        .get("title")
                        .or_else(|| ep.get("name"))
                        .and_then(|s| s.as_str())
                        .unwrap_or("Episodio")
                        .to_string();
                    Some(StremioVideoEpisode {
                        id: ep_id,
                        title,
                        season: ep.get("season").and_then(|n| n.as_u64()).map(|n| n as u32),
                        episode: ep.get("episode").and_then(|n| n.as_u64()).map(|n| n as u32),
                        released: ep.get("released").and_then(|s| s.as_str()).map(|s| s.to_string()),
                        thumbnail: ep.get("thumbnail").and_then(|s| s.as_str()).map(|s| s.to_string()),
                        overview: ep.get("overview").and_then(|s| s.as_str()).map(|s| s.to_string()),
                    })
                })
                .collect()
        });

        Some(StremioMetaDetail {
            id: m.get("id").and_then(|s| s.as_str()).unwrap_or(id).to_string(),
            media_type,
            name: m.get("name").and_then(|s| s.as_str()).unwrap_or(id).to_string(),
            poster: m.get("poster").and_then(|s| s.as_str()).map(|s| s.to_string()),
            background: m.get("background").and_then(|s| s.as_str()).map(|s| s.to_string()),
            logo: m.get("logo").and_then(|s| s.as_str()).map(|s| s.to_string()),
            release_info: m.get("releaseInfo").and_then(|s| s.as_str()).map(|s| s.to_string()),
            imdb_rating: m.get("imdbRating").and_then(|s| s.as_str()).map(|s| s.to_string()),
            genres: m.get("genres").and_then(|g| g.as_array()).map(|a| {
                a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()
            }),
            description: m.get("description").and_then(|s| s.as_str()).map(|s| s.to_string()),
            runtime: m.get("runtime").and_then(|s| s.as_str()).map(|s| s.to_string()),
            cast: m.get("cast").and_then(|g| g.as_array()).map(|a| {
                a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()
            }),
            director: m.get("director").and_then(|g| g.as_array()).map(|a| {
                a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()
            }),
            videos,
        })
    }

    pub async fn get_streams_for_media(&self, media_type: MediaType, id: &str) -> Vec<StremioStreamItem> {
        let addons = self.get_installed_addons().await;
        let type_str = match media_type {
            MediaType::Movie => "movie",
            MediaType::Series => "series",
        };
        let enc_id: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();

        let stream_addons: Vec<_> = addons
            .into_iter()
            .filter(|a| addon_supports_resource(a, "stream", type_str))
            .collect();

        let futs = stream_addons.into_iter().map(|addon| {
            let http = self.http.clone();
            let enc_id = enc_id.clone();
            async move {
                let base = addon.transport_url.trim_end_matches("/manifest.json");
                let url = format!("{}/stream/{}/{}.json", base, type_str, enc_id);
                let Ok(resp) = http.get(&url).timeout(Duration::from_secs(9)).send().await else {
                    return Vec::new();
                };
                let Ok(body) = resp.json::<serde_json::Value>().await else {
                    return Vec::new();
                };
                let mut items = Vec::new();
                if let Some(arr) = body.get("streams").and_then(|s| s.as_array()) {
                    for s in arr {
                        if let Ok(mut st) = serde_json::from_value::<StremioStreamItem>(s.clone()) {
                            st.addon_name = addon.name.clone();
                            if st.url.is_some() || st.info_hash.is_some() {
                                items.push(st);
                            }
                        }
                    }
                }
                items
            }
        });

        join_all(futs).await.into_iter().flatten().collect()
    }

    /// Computes OpenSubtitles 64-bit hash (fileSize + sum of u64LE over first 64 KB & last 64 KB)
    /// directly from native `librqbit` FileStream, local file, or HTTP Range source.
    pub async fn compute_opensubtitles_hash(
        &self,
        torrent_engine: &Arc<TorrentEngine>,
        info_hash: Option<&str>,
        source_url: &str,
    ) -> MediaHashMetadata {
        if let Some(ih) = info_hash.filter(|s| s.len() == 40) {
            if let Ok((size, head, tail)) = torrent_engine.read_head_and_tail_64k(ih).await {
                let hash = hash_64k_buffers(size, &head, &tail);
                let filename = torrent_engine.get_entry(ih).map(|e| e.filename);
                return MediaHashMetadata {
                    video_hash: Some(hash),
                    video_size: Some(size),
                    filename,
                };
            }
        }

        if source_url.starts_with("http://") || source_url.starts_with("https://") {
            if let Ok(head_resp) = self.http.head(source_url).timeout(Duration::from_secs(6)).send().await {
                let size = head_resp
                    .headers()
                    .get(reqwest::header::CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0);
                if size >= 65536 {
                    let r1 = self
                        .http
                        .get(source_url)
                        .header("Range", "bytes=0-65535")
                        .timeout(Duration::from_secs(8))
                        .send()
                        .await;
                    let r2 = self
                        .http
                        .get(source_url)
                        .header("Range", format!("bytes={}-{}", size - 65536, size - 1))
                        .timeout(Duration::from_secs(8))
                        .send()
                        .await;
                    if let (Ok(a), Ok(b)) = (r1, r2) {
                        if let (Ok(hb), Ok(tb)) = (a.bytes().await, b.bytes().await) {
                            if hb.len() == 65536 && tb.len() == 65536 {
                                return MediaHashMetadata {
                                    video_hash: Some(hash_64k_buffers(size, &hb, &tb)),
                                    video_size: Some(size),
                                    filename: None,
                                };
                            }
                        }
                    }
                }
            }
            return MediaHashMetadata::default();
        }

        // Local file
        let p = Path::new(source_url);
        if let Ok(mut file) = tokio::fs::File::open(p).await {
            if let Ok(meta) = file.metadata().await {
                let size = meta.len();
                if size >= 65536 {
                    let mut head = vec![0u8; 65536];
                    let mut tail = vec![0u8; 65536];
                    if file.read_exact(&mut head).await.is_ok()
                        && file.seek(std::io::SeekFrom::Start(size - 65536)).await.is_ok()
                        && file.read_exact(&mut tail).await.is_ok()
                    {
                        return MediaHashMetadata {
                            video_hash: Some(hash_64k_buffers(size, &head, &tail)),
                            video_size: Some(size),
                            filename: p.file_name().map(|s| s.to_string_lossy().into_owned()),
                        };
                    }
                }
            }
        }
        MediaHashMetadata::default()
    }

    pub async fn get_subtitles_for_media(
        &self,
        media_type: MediaType,
        id: &str,
        extra: &MediaHashMetadata,
    ) -> Vec<StremioSubtitleItem> {
        let addons = self.get_installed_addons().await;
        let type_str = match media_type {
            MediaType::Movie => "movie",
            MediaType::Series => "series",
        };
        let sub_addons: Vec<_> = addons
            .into_iter()
            .filter(|a| addon_supports_resource(a, "subtitles", type_str))
            .collect();

        let mut extra_parts = Vec::new();
        if let Some(h) = &extra.video_hash {
            extra_parts.push(format!("videoHash={}", h));
        }
        if let Some(sz) = extra.video_size {
            extra_parts.push(format!("videoSize={}", sz));
        }
        if let Some(fnm) = &extra.filename {
            let enc: String = url::form_urlencoded::byte_serialize(fnm.as_bytes()).collect();
            extra_parts.push(format!("filename={}", enc));
        }
        let extra_seg = if extra_parts.is_empty() {
            String::new()
        } else {
            format!("/{}", extra_parts.join("&"))
        };
        let enc_id: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();

        let futs = sub_addons.into_iter().map(|addon| {
            let http = self.http.clone();
            let enc_id = enc_id.clone();
            let extra_seg = extra_seg.clone();
            async move {
                let base = addon.transport_url.trim_end_matches("/manifest.json");
                let url = format!("{}/subtitles/{}/{}{}.json", base, type_str, enc_id, extra_seg);
                let Ok(resp) = http.get(&url).timeout(Duration::from_secs(7)).send().await else {
                    return Vec::new();
                };
                let Ok(body) = resp.json::<serde_json::Value>().await else {
                    return Vec::new();
                };
                let mut items = Vec::new();
                if let Some(arr) = body.get("subtitles").and_then(|s| s.as_array()) {
                    for (idx, s) in arr.iter().enumerate() {
                        let sub_url = s.get("url").and_then(|x| x.as_str()).unwrap_or("").trim();
                        if sub_url.is_empty() {
                            continue;
                        }
                        let lang = s.get("lang").and_then(|x| x.as_str()).unwrap_or("und");
                        let sub_id = s
                            .get("id")
                            .and_then(|x| x.as_str())
                            .map(|v| v.to_string())
                            .unwrap_or_else(|| format!("sub_{}_{}", addon.id, idx));
                        let label = resolve_language_name(Some(lang), None);
                        items.push(StremioSubtitleItem {
                            id: sub_id,
                            url: sub_url.to_string(),
                            lang: lang.to_string(),
                            label,
                            addon_name: addon.name.clone(),
                        });
                    }
                }
                items
            }
        });

        let mut all: Vec<StremioSubtitleItem> = join_all(futs).await.into_iter().flatten().collect();
        let mut seen = std::collections::HashSet::new();
        all.retain(|s| seen.insert(s.url.clone()));
        all
    }

    pub async fn fetch_external_subtitle_as_vtt(&self, url: &str) -> Result<String, String> {
        if let Some(cached) = self.ext_sub_cache.get(url) {
            return Ok(cached.value().clone());
        }
        let resp = self
            .http
            .get(url)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| format!("No se pudo descargar el subtítulo: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} descargando subtítulo", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo subtítulo: {}", e))?;
        let text = String::from_utf8_lossy(&bytes);
        let vtt = srt_to_vtt(&text);
        if self.ext_sub_cache.len() > 64 {
            self.ext_sub_cache.clear();
        }
        self.ext_sub_cache.insert(url.to_string(), vtt.clone());
        Ok(vtt)
    }

    pub async fn fetch_poster_image(&self, poster_url: &str) -> Option<serde_json::Value> {
        if !poster_url.starts_with("http://") && !poster_url.starts_with("https://") {
            return None;
        }
        let resp = self
            .http
            .get(poster_url)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let mime = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("image/jpeg")
            .split(';')
            .next()
            .unwrap_or("image/jpeg")
            .to_string();
        let bytes = resp.bytes().await.ok()?;
        if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
            return None;
        }
        let ext = if mime.contains("png") {
            "png"
        } else if mime.contains("webp") {
            "webp"
        } else {
            "jpg"
        };
        Some(serde_json::json!({
            "base64": B64.encode(&bytes),
            "mime": mime,
            "filename": format!("poster.{}", ext)
        }))
    }
}

fn hash_64k_buffers(size: u64, head: &[u8], tail: &[u8]) -> String {
    let mut hash: u64 = size;
    for chunk in head.chunks_exact(8) {
        let v = u64::from_le_bytes(chunk.try_into().unwrap());
        hash = hash.wrapping_add(v);
    }
    for chunk in tail.chunks_exact(8) {
        let v = u64::from_le_bytes(chunk.try_into().unwrap());
        hash = hash.wrapping_add(v);
    }
    format!("{:016x}", hash)
}

fn parse_addon_manifest(man: &serde_json::Value, transport_url: &str) -> Option<StremioAddonManifest> {
    let id = man.get("id").and_then(|s| s.as_str())?.to_string();
    let name = man.get("name").and_then(|s| s.as_str())?.to_string();
    let version = man
        .get("version")
        .and_then(|s| s.as_str())
        .unwrap_or("1.0.0")
        .to_string();
    Some(StremioAddonManifest {
        id,
        name,
        version,
        description: man.get("description").and_then(|s| s.as_str()).map(|s| s.to_string()),
        logo: man.get("logo").and_then(|s| s.as_str()).map(|s| s.to_string()),
        transport_url: transport_url.to_string(),
        resources: man
            .get("resources")
            .and_then(|r| r.as_array())
            .cloned()
            .unwrap_or_default(),
        types: man
            .get("types")
            .and_then(|t| t.as_array())
            .map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default(),
        catalogs: man.get("catalogs").and_then(|c| c.as_array()).cloned(),
    })
}

fn addon_supports_resource(addon: &StremioAddonManifest, resource: &str, media_type: &str) -> bool {
    let type_ok = addon.types.is_empty() || addon.types.iter().any(|t| t == media_type);
    for r in &addon.resources {
        if let Some(s) = r.as_str() {
            if s == resource && type_ok {
                return true;
            }
        } else if let Some(obj) = r.as_object() {
            if obj.get("name").and_then(|n| n.as_str()) == Some(resource) {
                let rtypes = obj.get("types").and_then(|t| t.as_array());
                if let Some(arr) = rtypes {
                    if arr.iter().any(|v| v.as_str() == Some(media_type)) {
                        return true;
                    }
                } else if type_ok {
                    return true;
                }
            }
        }
    }
    false
}
