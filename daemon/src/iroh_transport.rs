//! Plugin-to-plugin P2P transport powered by `iroh` (QUIC + active UDP hole-punching + relay fallback).
//!
//! Architecture:
//! - Runs alongside the HTTPS tunnel (Cloudflare Quick Tunnel / localhost.run SSH) simultaneously:
//!   - CinemaCord plugin users connect over `iroh` (`iroh-direct` UDP hole-punching, falling back
//!     transparently to `iroh-relay` under symmetric CGNAT).
//!   - Plain browsers & mobile devices keep using the HTTPS tunnel seamlessly.
//! - Proxies any loopback HTTP/Range/SSE request from the viewer's daemon over bidirectional QUIC
//!   streams to the host's local `127.0.0.1:<media_port>`, so HLS/fMP4, direct streams, subtitles,
//!   clock sync, actions, and SSE events work identically with zero transcoding and zero Cloudflare.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use dashmap::DashMap;
use futures_util::StreamExt;
use iroh::endpoint::{presets, Connection, RecvStream, SendStream};
use iroh::{Endpoint, EndpointAddr};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, Mutex, RwLock};
use tokio_stream::wrappers::ReceiverStream;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::utils::generate_token;

pub const IROH_ALPN: &[u8] = b"cinemacord/http/1";
const MAX_HEADER_JSON_BYTES: usize = 64 * 1024;
const MAX_REQ_BODY_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IrohProxyReq {
    method: String,
    path_and_query: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IrohProxyResp {
    status: u16,
    #[serde(default)]
    headers: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IrohInfoResponse {
    pub enabled: bool,
    pub alpn: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint_addr: Option<EndpointAddr>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IrohSessionStatus {
    pub session_id: String,
    pub mode: String, // "iroh-direct" | "iroh-relay"
    pub rtt_ms: Option<f64>,
    pub local_base_url: String,
}

struct ActiveProxySession {
    conn: Connection,
}

pub struct IrohManager {
    endpoint: RwLock<Option<Endpoint>>,
    init_lock: Mutex<()>,
    accept_started: AtomicBool,
    local_media_port: u16,
    http: reqwest::Client,
    proxy_sessions: DashMap<String, Arc<ActiveProxySession>>,
    shutdown: CancellationToken,
}

pub fn encode_endpoint_ticket(addr: &EndpointAddr) -> Result<String, String> {
    let raw = serde_json::to_vec(addr).map_err(|e| format!("encode ticket: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(raw))
}

pub fn decode_endpoint_ticket(ticket: &str) -> Result<EndpointAddr, String> {
    let bytes = URL_SAFE_NO_PAD
        .decode(ticket.trim())
        .map_err(|e| format!("invalid base64 ticket: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("invalid ticket json: {e}"))
}

fn inspect_connection_path(conn: &Connection) -> (&'static str, Option<f64>) {
    let mut best_ip_selected: Option<f64> = None;
    let mut best_ip: Option<f64> = None;
    let mut best_relay: Option<f64> = None;
    for path in &conn.paths() {
        let rtt = path.rtt().as_secs_f64() * 1000.0;
        let rtt_opt = if rtt.is_finite() && rtt >= 0.0 {
            Some(rtt)
        } else {
            None
        };
        if path.is_ip() {
            if path.is_selected() {
                best_ip_selected = rtt_opt;
            } else if best_ip.is_none() {
                best_ip = rtt_opt;
            }
        } else if path.is_relay() && best_relay.is_none() {
            best_relay = rtt_opt;
        }
    }
    if let Some(r) = best_ip_selected {
        ("iroh-direct", Some(r))
    } else if let Some(r) = best_ip {
        ("iroh-direct", Some(r))
    } else if let Some(r) = best_relay {
        ("iroh-relay", Some(r))
    } else {
        ("iroh-relay", None)
    }
}

async fn write_len_prefixed_json<T: Serialize>(send: &mut SendStream, value: &T) -> Result<(), String> {
    let data = serde_json::to_vec(value).map_err(|e| format!("json encode: {e}"))?;
    let len = (data.len() as u32).to_le_bytes();
    send.write_all(&len)
        .await
        .map_err(|e| format!("write len: {e}"))?;
    send.write_all(&data)
        .await
        .map_err(|e| format!("write body: {e}"))?;
    Ok(())
}

async fn read_len_prefixed_json<T: for<'de> Deserialize<'de>>(
    recv: &mut RecvStream,
    max_len: usize,
) -> Result<T, String> {
    let mut len_buf = [0u8; 4];
    recv.read_exact(&mut len_buf)
        .await
        .map_err(|e| format!("read len: {e}"))?;
    let len = u32::from_le_bytes(len_buf) as usize;
    if len == 0 || len > max_len {
        return Err(format!("invalid frame len: {len}"));
    }
    let mut buf = vec![0u8; len];
    recv.read_exact(&mut buf)
        .await
        .map_err(|e| format!("read body: {e}"))?;
    serde_json::from_slice(&buf).map_err(|e| format!("json decode: {e}"))
}

fn is_hop_by_hop_header(name: &str) -> bool {
    matches!(
        name,
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailers"
            | "transfer-encoding"
            | "upgrade"
            | "host"
            | "content-length"
    )
}

fn is_allowed_proxy_path(path_and_query: &str) -> bool {
    if !path_and_query.starts_with('/') || path_and_query.starts_with("//") {
        return false;
    }
    // Strictly allow only public CinemaCord media/API routes (never /control or /internal).
    let path = path_and_query.split('?').next().unwrap_or(path_and_query);
    path == "/health"
        || path.starts_with("/cinema/")
        || path.starts_with("/assets/")
        || path.starts_with("/hls/")
        || path.starts_with("/media/")
        || path.starts_with("/subs/")
        || path.starts_with("/api/room/")
}

impl IrohManager {
    pub fn new(local_media_port: u16, shutdown: CancellationToken) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("CinemaCord-IrohProxy/0.4")
            .build()
            .expect("iroh proxy reqwest client");
        Self {
            endpoint: RwLock::new(None),
            init_lock: Mutex::new(()),
            accept_started: AtomicBool::new(false),
            local_media_port,
            http,
            proxy_sessions: DashMap::new(),
            shutdown,
        }
    }

    pub async fn ensure_endpoint(self: &Arc<Self>) -> Result<Endpoint, String> {
        if let Some(ep) = self.endpoint.read().await.clone() {
            return Ok(ep);
        }
        let _guard = self.init_lock.lock().await;
        if let Some(ep) = self.endpoint.read().await.clone() {
            return Ok(ep);
        }
        let ep = Endpoint::builder(presets::N0)
            .alpns(vec![IROH_ALPN.to_vec()])
            .bind()
            .await
            .map_err(|e| format!("iroh bind failed: {e}"))?;
        let id = ep.id();
        *self.endpoint.write().await = Some(ep.clone());
        info!(
            "[iroh] Endpoint bound id={id} alpn={}",
            String::from_utf8_lossy(IROH_ALPN)
        );
        let _ = tokio::time::timeout(Duration::from_secs(4), ep.online()).await;
        self.ensure_accept_loop(ep.clone());
        Ok(ep)
    }

    fn ensure_accept_loop(self: &Arc<Self>, ep: Endpoint) {
        if self.accept_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let mgr = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = mgr.shutdown.cancelled() => {
                        info!("[iroh] Accept loop shutting down");
                        break;
                    }
                    incoming = ep.accept() => {
                        let Some(inc) = incoming else {
                            break;
                        };
                        let mgr_conn = mgr.clone();
                        tokio::spawn(async move {
                            match inc.await {
                                Ok(conn) => {
                                    let (mode, rtt) = inspect_connection_path(&conn);
                                    info!("[iroh] Accepted viewer connection remote={} mode={} rtt_ms={:?}", conn.remote_id(), mode, rtt);
                                    mgr_conn.handle_incoming_conn(conn).await;
                                }
                                Err(e) => {
                                    warn!("[iroh] Incoming connection failed: {e}");
                                }
                            }
                        });
                    }
                }
            }
        });
    }

    async fn handle_incoming_conn(self: &Arc<Self>, conn: Connection) {
        loop {
            let (send, recv) = match conn.accept_bi().await {
                Ok(pair) => pair,
                Err(_) => break,
            };
            let http = self.http.clone();
            let port = self.local_media_port;
            tokio::spawn(async move {
                if let Err(e) = handle_proxy_stream(http, port, send, recv).await {
                    warn!("[iroh] Proxy stream error: {e}");
                }
            });
        }
    }

    pub async fn info(self: &Arc<Self>, start_if_needed: bool) -> IrohInfoResponse {
        let ep_res = if start_if_needed {
            self.ensure_endpoint().await
        } else {
            self.endpoint
                .read()
                .await
                .clone()
                .ok_or_else(|| "not started".to_string())
        };
        match ep_res {
            Ok(ep) => {
                let addr = ep.addr();
                let id = ep.id().to_string();
                let ticket = encode_endpoint_ticket(&addr).ok();
                IrohInfoResponse {
                    enabled: true,
                    alpn: String::from_utf8_lossy(IROH_ALPN).into_owned(),
                    endpoint_id: Some(id),
                    endpoint_addr: Some(addr),
                    ticket,
                    error: None,
                }
            }
            Err(err) => IrohInfoResponse {
                enabled: false,
                alpn: String::from_utf8_lossy(IROH_ALPN).into_owned(),
                endpoint_id: None,
                endpoint_addr: None,
                ticket: None,
                error: Some(err),
            },
        }
    }

    pub async fn join_via_ticket(self: &Arc<Self>, ticket: &str) -> Result<IrohSessionStatus, String> {
        let addr = decode_endpoint_ticket(ticket)?;
        let ep = self.ensure_endpoint().await?;
        let conn = tokio::time::timeout(Duration::from_secs(15), ep.connect(addr, IROH_ALPN))
            .await
            .map_err(|_| "Tiempo de espera agotado conectando por iroh P2P".to_string())?
            .map_err(|e| format!("iroh connect failed: {e}"))?;
        let (mode, rtt_ms) = inspect_connection_path(&conn);
        let session_id = generate_token(8);
        self.proxy_sessions
            .insert(session_id.clone(), Arc::new(ActiveProxySession { conn: conn.clone() }));
        let sessions_cleanup = self.proxy_sessions.clone();
        let sid_cleanup = session_id.clone();
        tokio::spawn(async move {
            let _ = conn.closed().await;
            sessions_cleanup.remove(&sid_cleanup);
        });
        info!(
            "[iroh] Connected to host session={} mode={} rtt_ms={:?}",
            session_id, mode, rtt_ms
        );
        Ok(IrohSessionStatus {
            local_base_url: format!("http://127.0.0.1:{}/iroh-proxy/{}", self.local_media_port, session_id),
            session_id,
            mode: mode.to_string(),
            rtt_ms,
        })
    }

    pub fn close_session(&self, session_id: &str) -> bool {
        if let Some((_, sess)) = self.proxy_sessions.remove(session_id) {
            sess.conn.close(0u32.into(), b"viewer closed");
            true
        } else {
            false
        }
    }

    pub fn list_sessions(&self) -> Vec<IrohSessionStatus> {
        self.proxy_sessions
            .iter()
            .map(|entry| {
                let (mode, rtt_ms) = inspect_connection_path(&entry.value().conn);
                IrohSessionStatus {
                    session_id: entry.key().clone(),
                    mode: mode.to_string(),
                    rtt_ms,
                    local_base_url: format!(
                        "http://127.0.0.1:{}/iroh-proxy/{}",
                        self.local_media_port,
                        entry.key()
                    ),
                }
            })
            .collect()
    }

    pub async fn proxy_local_request(
        &self,
        session_id: &str,
        method: &str,
        path_and_query: &str,
        headers: &HeaderMap,
        body: Vec<u8>,
    ) -> Response {
        let Some(sess) = self.proxy_sessions.get(session_id).map(|e| e.value().clone()) else {
            return (StatusCode::NOT_FOUND, "Sesión iroh no encontrada").into_response();
        };
        if !is_allowed_proxy_path(path_and_query) {
            return (StatusCode::FORBIDDEN, "Ruta no permitida").into_response();
        }
        let Ok((mut send, mut recv)) = sess.conn.open_bi().await else {
            return (StatusCode::BAD_GATEWAY, "No se pudo abrir stream iroh").into_response();
        };
        let mut req_headers = HashMap::new();
        for (k, v) in headers.iter() {
            let name = k.as_str().to_ascii_lowercase();
            if is_hop_by_hop_header(&name) {
                continue;
            }
            if let Ok(val) = v.to_str() {
                req_headers.insert(name, val.to_string());
            }
        }
        let req = IrohProxyReq {
            method: method.to_string(),
            path_and_query: path_and_query.to_string(),
            headers: req_headers,
            body,
        };
        if let Err(e) = write_len_prefixed_json(&mut send, &req).await {
            return (StatusCode::BAD_GATEWAY, format!("iroh write error: {e}")).into_response();
        }
        let _ = send.finish();

        let resp_meta: IrohProxyResp = match read_len_prefixed_json(&mut recv, MAX_HEADER_JSON_BYTES).await {
            Ok(m) => m,
            Err(e) => return (StatusCode::BAD_GATEWAY, format!("iroh response error: {e}")).into_response(),
        };

        let status = StatusCode::from_u16(resp_meta.status).unwrap_or(StatusCode::BAD_GATEWAY);
        let mut builder = Response::builder().status(status);
        for (k, v) in resp_meta.headers {
            let lower = k.to_ascii_lowercase();
            if is_hop_by_hop_header(&lower) {
                continue;
            }
            if let (Ok(hn), Ok(hv)) = (HeaderName::from_bytes(k.as_bytes()), HeaderValue::from_str(&v)) {
                builder = builder.header(hn, hv);
            }
        }
        // Always ensure local iframe can read responses
        builder = builder.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));

        let (tx, rx) = mpsc::channel::<Result<Vec<u8>, std::io::Error>>(16);
        tokio::spawn(async move {
            let mut buf = vec![0u8; 128 * 1024];
            loop {
                tokio::select! {
                    _ = tx.closed() => {
                        let _ = recv.stop(0u32.into());
                        break;
                    }
                    res = recv.read(&mut buf) => {
                        match res {
                            Ok(Some(n)) if n > 0 => {
                                if tx.send(Ok(buf[..n].to_vec())).await.is_err() {
                                    let _ = recv.stop(0u32.into());
                                    break;
                                }
                            }
                            _ => break,
                        }
                    }
                }
            }
        });
        let stream = ReceiverStream::new(rx);
        builder
            .body(Body::from_stream(stream))
            .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "response build error").into_response())
    }

    pub async fn shutdown(&self) {
        self.proxy_sessions.clear();
        if let Some(ep) = self.endpoint.write().await.take() {
            ep.close().await;
        }
    }
}

async fn handle_proxy_stream(
    http: reqwest::Client,
    local_media_port: u16,
    mut send: SendStream,
    mut recv: RecvStream,
) -> Result<(), String> {
    let req: IrohProxyReq = read_len_prefixed_json(&mut recv, MAX_HEADER_JSON_BYTES + MAX_REQ_BODY_BYTES).await?;
    if !is_allowed_proxy_path(&req.path_and_query) {
        let _ = write_len_prefixed_json(
            &mut send,
            &IrohProxyResp {
                status: 403,
                headers: vec![("content-type".to_string(), "text/plain".to_string())],
            },
        )
        .await;
        let _ = send.finish();
        return Ok(());
    }

    let method = reqwest::Method::from_bytes(req.method.as_bytes())
        .map_err(|e| format!("invalid method: {e}"))?;
    let url = format!("http://127.0.0.1:{}{}", local_media_port, req.path_and_query);
    let mut rb = http.request(method, &url);
    for (k, v) in req.headers {
        let lower = k.to_ascii_lowercase();
        if is_hop_by_hop_header(&lower) {
            continue;
        }
        rb = rb.header(k, v);
    }
    if !req.body.is_empty() {
        rb = rb.body(req.body);
    }

    let resp = match rb.send().await {
        Ok(r) => r,
        Err(e) => {
            let _ = write_len_prefixed_json(
                &mut send,
                &IrohProxyResp {
                    status: 502,
                    headers: vec![("content-type".to_string(), "text/plain".to_string())],
                },
            )
            .await;
            let _ = send.write_all(format!("upstream error: {e}").as_bytes()).await;
            let _ = send.finish();
            return Ok(());
        }
    };

    let status = resp.status().as_u16();
    let mut out_headers = Vec::new();
    for (k, v) in resp.headers().iter() {
        let lower = k.as_str().to_ascii_lowercase();
        if is_hop_by_hop_header(&lower) {
            continue;
        }
        if let Ok(val) = v.to_str() {
            out_headers.push((k.as_str().to_string(), val.to_string()));
        }
    }

    write_len_prefixed_json(&mut send, &IrohProxyResp { status, headers: out_headers }).await?;

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = match chunk {
            Ok(b) => b,
            Err(_) => break,
        };
        if send.write_all(&bytes).await.is_err() {
            break;
        }
    }
    let _ = send.finish();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_allowed_iroh_proxy_paths() {
        assert!(is_allowed_proxy_path("/health"));
        assert!(is_allowed_proxy_path("/hls/abc/0/index.m3u8"));
        assert!(is_allowed_proxy_path("/media/abc/0/stream?t=1"));
        assert!(is_allowed_proxy_path("/api/room/abc/events"));
        assert!(is_allowed_proxy_path("/subs/abc/ext/0.vtt"));
        assert!(!is_allowed_proxy_path("/control/status"));
        assert!(!is_allowed_proxy_path("/internal/hls/x/0/a"));
        assert!(!is_allowed_proxy_path("//evil.com/health"));
        assert!(!is_allowed_proxy_path("http://127.0.0.1:1/control/status"));
    }
}
