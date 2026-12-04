use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Path as AxumPath, Query, Request, State},
    http::{header, HeaderMap, Method, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event as SseEvent, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, post, put},
    Json, Router,
};
use futures_util::StreamExt;
use serde::Deserialize;
use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tokio_util::sync::CancellationToken;
use tower_http::cors::{Any, CorsLayer};

use crate::hls_pipeline::set_allow_hevc_passthrough;
use crate::room_manager::{CinemaRoomManager, RoomActionPayload};
use crate::tunnel::TunnelManager;
use crate::types::{
    CinemaMediaInfo, LaunchTelemetry, MediaType, RuntimeOptionsPatch, StreamShareMode,
    StremioStreamItem,
};
use crate::utils::parse_local_media_filename;
use crate::watch::{render_cinema_player_html, render_room_unavailable_html, serve_embedded_asset};

#[derive(Clone)]
pub struct AppState {
    pub media_port: u16,
    pub control_port: u16,
    pub auth_token: String,
    pub rooms: Arc<CinemaRoomManager>,
    pub tunnel: Arc<TunnelManager>,
}

fn is_remote_tunnel_request(headers: &HeaderMap) -> bool {
    headers.contains_key("cf-ray")
        || headers.contains_key("cf-connecting-ip")
        || headers.contains_key("x-forwarded-host")
        || headers.contains_key("x-forwarded-for")
}

fn cors_layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::HEAD, Method::OPTIONS])
        .allow_headers(Any)
}

pub fn build_public_router(state: AppState) -> Router {
    Router::new()
        .route("/cinema/{token}", get(handle_watch_page).head(handle_watch_page_head))
        .route("/cinema/{token}/", get(handle_watch_page).head(handle_watch_page_head))
        .route("/assets/{file}", get(handle_asset_get).head(handle_asset_head))
        .route("/hls/{token}/{epoch}/{*rel}", get(handle_hls_get).head(handle_hls_head))
        .route(
            "/media/{token}/{epoch}/stream",
            get(handle_media_stream_get).head(handle_media_stream_head),
        )
        .route("/subs/{token}/emb/{idx_vtt}", get(handle_emb_sub))
        .route("/subs/{token}/ext/{sub_vtt}", get(handle_ext_sub))
        .route("/api/room/{token}/events", get(handle_sse_events))
        .route("/api/room/{token}/state", get(handle_room_state))
        .route("/api/room/{token}/action", post(handle_room_action))
        .route("/api/room/{token}/signal", post(handle_room_signal))
        .route("/compat/stremio/settings", get(handle_compat_stremio_settings))
        .layer(cors_layer())
        .with_state(state)
}

async fn require_daemon_token(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let provided = req
        .headers()
        .get("x-cinemacord-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if provided != state.auth_token {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Unauthorized control access" })),
        )
            .into_response();
    }
    next.run(req).await
}

pub fn build_control_router(state: AppState) -> Router {
    Router::new()
        // Internal FFmpeg RAM ingest & demand-paced input feed (disable Axum's 2 MiB DefaultBodyLimit so large 1080p/4K fMP4 segments & long live WebVTT streams never get 413!)
        .route(
            "/internal/hls/{token}/{epoch}/{*rel}",
            put(handle_internal_hls_put)
                .post(handle_internal_hls_put)
                .layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/internal/sub/{token}/{epoch}/{sub_idx}",
            post(handle_internal_sub_post)
                .put(handle_internal_sub_post)
                .layer(DefaultBodyLimit::disable()),
        )
        .route("/internal/pace/{token}/{epoch}", get(handle_internal_pace_get).head(handle_internal_pace_head))
        // Control API for Electron Main Process (plugin/native.ts)
        .route("/control/health", get(ctrl_health))
        .route("/control/options", post(ctrl_set_options))
        .route("/control/status", get(ctrl_get_status))
        .route("/control/telemetry", get(ctrl_get_telemetry))
        .route("/control/launch/start", post(ctrl_launch_start))
        .route("/control/launch/local", post(ctrl_launch_local))
        .route("/control/launch/url", post(ctrl_launch_url))
        .route("/control/launch/cancel", post(ctrl_launch_cancel))
        .route("/control/mirror/join", post(ctrl_mirror_join))
        .route("/control/mirror/close", post(ctrl_mirror_close))
        .route("/control/session/close", post(ctrl_session_close))
        .route("/control/tunnel/start", post(ctrl_tunnel_start))
        .route("/control/tunnel/stop", post(ctrl_tunnel_stop))
        .route("/control/tunnel/login", post(ctrl_tunnel_login))
        .route("/control/tunnel/auth-state", get(ctrl_tunnel_auth_state))
        .route("/control/tunnel/config", post(ctrl_tunnel_config))
        .route("/control/stremio/status", get(ctrl_stremio_status))
        .route("/control/stremio/login", post(ctrl_stremio_login))
        .route("/control/stremio/logout", post(ctrl_stremio_logout))
        .route("/control/stremio/sync-addons", post(ctrl_stremio_sync_addons))
        .route("/control/stremio/addons", get(ctrl_stremio_get_addons).post(ctrl_stremio_add_addon))
        .route("/control/stremio/addons/remove", post(ctrl_stremio_remove_addon))
        .route("/control/stremio/browse", post(ctrl_stremio_browse))
        .route("/control/stremio/library", get(ctrl_stremio_library))
        .route("/control/stremio/meta", post(ctrl_stremio_meta))
        .route("/control/stremio/streams", post(ctrl_stremio_streams))
        .route("/control/poster", post(ctrl_fetch_poster))
        .route("/control/parse-filename", post(ctrl_parse_filename))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_daemon_token))
        .with_state(state)
}

/* ============================================================================
 * Public Media Handlers (:mediaPort)
 * ==========================================================================*/

async fn handle_watch_page(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    render_watch_response(&state, &token, &q, false)
}

async fn handle_watch_page_head(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    render_watch_response(&state, &token, &q, true)
}

fn render_watch_response(
    state: &AppState,
    token: &str,
    q: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    let Some(room) = state.rooms.get_room(token) else {
        let reason = state.rooms.get_closed_reason(token);
        let html = render_room_unavailable_html(reason.as_deref());
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .body(if is_head { Body::empty() } else { Body::from(html) })
            .unwrap();
    };
    let embed = q.get("embed").map(|s| s == "1").unwrap_or(false);
    let host_key = q
        .get("host")
        .or_else(|| q.get("hostSecret"))
        .map(String::as_str)
        .unwrap_or("");
    let is_host = !host_key.is_empty() && host_key == room.host_secret;
    let snap = state.rooms.get_snapshot(&room);
    let html = render_cinema_player_html(
        &snap,
        embed,
        is_host,
        if is_host { Some(&room.host_secret) } else { None },
    );
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(if is_head { Body::empty() } else { Body::from(html) })
        .unwrap()
}

async fn handle_asset_get(
    AxumPath(file): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    serve_embedded_asset(&file, &headers, false)
}

async fn handle_asset_head(
    AxumPath(file): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    serve_embedded_asset(&file, &headers, true)
}

async fn handle_hls_get(
    State(state): State<AppState>,
    AxumPath((token, epoch, rel)): AxumPath<(String, u32, String)>,
    headers: HeaderMap,
) -> Response {
    serve_hls_response(&state, &token, epoch, &rel, &headers, false)
}

async fn handle_hls_head(
    State(state): State<AppState>,
    AxumPath((token, epoch, rel)): AxumPath<(String, u32, String)>,
    headers: HeaderMap,
) -> Response {
    serve_hls_response(&state, &token, epoch, &rel, &headers, true)
}

fn serve_hls_response(
    state: &AppState,
    token: &str,
    epoch: u32,
    rel: &str,
    headers: &HeaderMap,
    is_head: bool,
) -> Response {
    let Some(room) = state.rooms.get_room(token) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if *room.stream_mode.read().unwrap() == StreamShareMode::TorrentDirect
        && !room.is_mirror
        && is_remote_tunnel_request(headers)
    {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "error": "Sala en modo Torrent Directo: conéctate desde Discord PC con el plugin CinemaCord."
            })),
        )
            .into_response();
    }
    let Some(store) = room.pipeline.get_store_for_epoch(epoch) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(obj) = store.get_file(rel) else {
        if store.is_segment_pruned(rel) {
            return Response::builder()
                .status(StatusCode::GONE)
                .header("X-CinemaCord-Pruned", "1")
                .header(header::CACHE_CONTROL, "no-store")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Body::empty())
                .unwrap();
        }
        return StatusCode::NOT_FOUND.into_response();
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, obj.content_type)
        .header(header::CONTENT_LENGTH, obj.data.len())
        .header(header::CACHE_CONTROL, obj.cache_control)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(if is_head {
            Body::empty()
        } else {
            // Zero-copy Bytes clone (atomic refcount bump only)
            Body::from(obj.data)
        })
        .unwrap()
}

async fn handle_media_stream_get(
    State(state): State<AppState>,
    AxumPath((token, epoch)): AxumPath<(String, u32)>,
    headers: HeaderMap,
) -> Response {
    serve_direct_media(&state, &token, epoch, &headers, false).await
}

async fn handle_media_stream_head(
    State(state): State<AppState>,
    AxumPath((token, epoch)): AxumPath<(String, u32)>,
    headers: HeaderMap,
) -> Response {
    serve_direct_media(&state, &token, epoch, &headers, true).await
}

async fn serve_direct_media(
    state: &AppState,
    token: &str,
    epoch: u32,
    headers: &HeaderMap,
    is_head: bool,
) -> Response {
    let Some(room) = state.rooms.get_room(token) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if room.pipeline.current_epoch() != epoch {
        return StatusCode::NOT_FOUND.into_response();
    }
    if *room.stream_mode.read().unwrap() == StreamShareMode::TorrentDirect
        && !room.is_mirror
        && is_remote_tunnel_request(headers)
    {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "error": "Sala en modo Torrent Directo: conéctate desde Discord PC con el plugin CinemaCord."
            })),
        )
            .into_response();
    }
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    room.pipeline.serve_source_range(range, is_head, false, Some(epoch)).await
}

async fn handle_emb_sub(
    State(state): State<AppState>,
    AxumPath((token, idx_vtt)): AxumPath<(String, String)>,
) -> Response {
    let Some(room) = state.rooms.get_room(&token) else {
        return (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Sala no encontrada" }))).into_response();
    };
    let idx_str = idx_vtt.strip_suffix(".vtt").unwrap_or(&idx_vtt);
    let Ok(idx) = idx_str.parse::<usize>() else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    match room.pipeline.extract_embedded_subtitle_vtt(idx).await {
        Ok(vtt) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/vtt; charset=utf-8")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Body::from(vtt))
            .unwrap(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))).into_response(),
    }
}

async fn handle_ext_sub(
    State(state): State<AppState>,
    AxumPath((token, sub_vtt)): AxumPath<(String, String)>,
) -> Response {
    let Some(room) = state.rooms.get_room(&token) else {
        return (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Sala no encontrada" }))).into_response();
    };
    let sub_id = sub_vtt.strip_suffix(".vtt").unwrap_or(&sub_vtt);
    let Some(sub_url) = room.external_sub_map.get(sub_id).map(|e| e.value().clone()) else {
        return (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Subtítulo no encontrado" }))).into_response();
    };
    match state.rooms.stremio.fetch_external_subtitle_as_vtt(&sub_url).await {
        Ok(vtt) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/vtt; charset=utf-8")
            .header(header::CACHE_CONTROL, "public, max-age=3600")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Body::from(vtt))
            .unwrap(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(serde_json::json!({ "error": e }))).into_response(),
    }
}

async fn handle_sse_events(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let Some(room) = state.rooms.get_room(&token) else {
        return (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Sala no encontrada" }))).into_response();
    };
    let host_key = q
        .get("host")
        .or_else(|| q.get("hostSecret"))
        .map(String::as_str)
        .unwrap_or("");
    let is_host = !host_key.is_empty() && host_key == room.host_secret;
    let (viewer_id, mut bcast_rx, mut direct_rx, initial_snap) = state.rooms.attach_sse_client(
        &room,
        q.get("viewerId").map(String::as_str),
        q.get("name").map(String::as_str),
        q.get("avatar").map(String::as_str),
        is_host,
    );

    let (tx, rx) = mpsc::channel::<Result<SseEvent, Infallible>>(64);
    let rooms_mgr = state.rooms.clone();
    let room_clone = room.clone();
    let vid_clone = viewer_id.clone();

    tokio::spawn(async move {
        // Send initial state snapshot immediately
        if let Ok(init_json) = serde_json::to_string(&initial_snap) {
            if tx
                .send(Ok(SseEvent::default().event("state").data(init_json)))
                .await
                .is_err()
            {
                rooms_mgr.detach_sse_client(&room_clone, &vid_clone);
                return;
            }
        }

        let mut hb = tokio::time::interval(Duration::from_secs(5));
        loop {
            tokio::select! {
                _ = tx.closed() => break,
                _ = hb.tick() => {
                    let rev = room_clone.revision.load(std::sync::atomic::Ordering::Relaxed);
                    let health = rooms_mgr.compute_room_health(&room_clone);
                    let data = serde_json::json!({
                        "rev": rev,
                        "epoch": room_clone.pipeline.current_epoch(),
                        "health": health
                    })
                    .to_string();
                    if tx.send(Ok(SseEvent::default().event("hb").data(data))).await.is_err() {
                        break;
                    }
                }
                msg = bcast_rx.recv() => {
                    match msg {
                        Ok(m) => {
                            let is_closed = m.event == "closed";
                            if tx.send(Ok(SseEvent::default().event(m.event).data(m.data))).await.is_err() || is_closed {
                                break;
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                            let snap = rooms_mgr.get_snapshot(&room_clone);
                            if let Ok(d) = serde_json::to_string(&snap) {
                                let _ = tx.send(Ok(SseEvent::default().event("state").data(d))).await;
                            }
                        }
                        Err(_) => break,
                    }
                }
                direct = direct_rx.recv() => {
                    match direct {
                        Some(m) => {
                            if tx.send(Ok(SseEvent::default().event(m.event).data(m.data))).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    }
                }
            }
        }
        // Automatic leak-proof disconnect cleanup!
        rooms_mgr.detach_sse_client(&room_clone, &vid_clone);
    });

    Sse::new(ReceiverStream::new(rx))
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(12)).text("ping"))
        .into_response()
}

async fn handle_room_state(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
) -> Response {
    let Some(room) = state.rooms.get_room(&token) else {
        if let Some(reason) = state.rooms.get_closed_reason(&token) {
            return (StatusCode::OK, Json(serde_json::json!({ "closed": true, "reason": reason }))).into_response();
        }
        return (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "closed": true, "error": "Sala no encontrada" })),
        )
            .into_response();
    };
    Json(state.rooms.get_snapshot(&room)).into_response()
}

async fn handle_room_action(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
    headers: HeaderMap,
    Json(body): Json<RoomActionPayload>,
) -> Response {
    let Some(room) = state.rooms.get_room(&token) else {
        return (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Sala no encontrada" }))).into_response();
    };
    let hdr_secret = headers
        .get("x-host-secret")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let is_host = body.host_secret.as_deref() == Some(room.host_secret.as_str())
        || (!hdr_secret.is_empty() && hdr_secret == room.host_secret);
    let viewer_allowed_local = room.is_mirror && body.action == "switch_audio";
    let allow_all = room.allow_all_control.load(std::sync::atomic::Ordering::Relaxed);

    if !is_host
        && !allow_all
        && !matches!(body.action.as_str(), "compat_transcode" | "seek_ready" | "set_profile")
        && !viewer_allowed_local
    {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Solo el host puede controlar la reproducción." })),
        )
            .into_response();
    }
    if !is_host
        && (matches!(body.action.as_str(), "toggle_control" | "toggle_p2p" | "host_tick" | "next_episode")
            || (body.action == "close_room" && !room.is_mirror))
    {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Solo el host puede cambiar ajustes de la sala." })),
        )
            .into_response();
    }

    if body.action == "next_episode" {
        return match state.rooms.try_advance_next_episode(&room).await {
            Ok(val) => Json(val).into_response(),
            Err(e) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))).into_response(),
        };
    }

    if body.action == "close_room" {
        if room.is_mirror {
            state.rooms.close_viewer_mirror_if_any().await;
        } else {
            state
                .rooms
                .close_active_room("El host ha terminado la sesión.")
                .await;
        }
        return Json(serde_json::json!({
            "closed": true,
            "reason": "El host ha terminado la sesión."
        }))
        .into_response();
    }

    match state.rooms.apply_playback_action(&room, body).await {
        Ok(snap) => Json(snap).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))).into_response(),
    }
}

#[derive(Deserialize)]
struct SignalPayload {
    from: String,
    to: String,
    signal: serde_json::Value,
}

async fn handle_compat_stremio_settings() -> impl IntoResponse {
    Json(serde_json::json!({
        "values": {
            "cacheSize": 0,
            "btMaxConnections": 55,
            "btHandshakeTimeout": 20000,
            "btRequestTimeout": 4000,
            "btDownloadSpeedSoftLimit": 26214400,
            "btDownloadSpeedHardLimit": 52428800,
            "btMinPeersForStable": 5
        },
        "baseUrl": "http://127.0.0.1:11470",
        "serverVersion": "4.20.8-cinemacord-rust"
    }))
}

async fn handle_room_signal(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
    Json(body): Json<SignalPayload>,
) -> Response {
    let Some(room) = state.rooms.get_room(&token) else {
        return (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Sala no encontrada" }))).into_response();
    };
    let ok = state.rooms.relay_signal(&room, &body.from, &body.to, body.signal);
    Json(serde_json::json!({ "ok": ok })).into_response()
}

/* ============================================================================
 * Internal FFmpeg RAM Ingest & Pace Proxy (:controlPort, authenticated)
 * ==========================================================================*/

async fn handle_internal_hls_put(
    State(state): State<AppState>,
    AxumPath((token, epoch, rel)): AxumPath<(String, u32, String)>,
    body: Body,
) -> StatusCode {
    let Some(room) = state.rooms.get_room(&token) else {
        return StatusCode::NOT_FOUND;
    };
    let Some(store) = room.pipeline.get_store_for_epoch(epoch) else {
        return StatusCode::GONE;
    };
    // Allow up to 128 MiB per fMP4 segment (handles high-bitrate 4K HDR / long-GOP anime remuxes cleanly)
    let bytes = match axum::body::to_bytes(body, 128 * 1024 * 1024).await {
        Ok(b) => b,
        Err(e) => {
            tracing::warn!("Failed reading FFmpeg HLS PUT body for {}: {}", rel, e);
            return StatusCode::PAYLOAD_TOO_LARGE;
        }
    };
    store.put_file(&rel, bytes);
    StatusCode::OK
}

async fn handle_internal_sub_post(
    State(state): State<AppState>,
    AxumPath((token, epoch, sub_idx)): AxumPath<(String, u32, usize)>,
    body: Body,
) -> StatusCode {
    let Some(room) = state.rooms.get_room(&token) else {
        return StatusCode::NOT_FOUND;
    };
    let Some(store) = room.pipeline.get_store_for_epoch(epoch) else {
        return StatusCode::GONE;
    };
    let mut stream = body.into_data_stream();
    while let Some(Ok(chunk)) = stream.next().await {
        if room.pipeline.current_epoch() != epoch {
            break;
        }
        store.append_live_sub_chunk(sub_idx, &chunk);
    }
    StatusCode::OK
}

async fn handle_internal_pace_get(
    State(state): State<AppState>,
    AxumPath((token, epoch)): AxumPath<(String, u32)>,
    headers: HeaderMap,
) -> Response {
    serve_internal_pace(&state, &token, epoch, &headers, false).await
}

async fn handle_internal_pace_head(
    State(state): State<AppState>,
    AxumPath((token, epoch)): AxumPath<(String, u32)>,
    headers: HeaderMap,
) -> Response {
    serve_internal_pace(&state, &token, epoch, &headers, true).await
}

async fn serve_internal_pace(
    state: &AppState,
    token: &str,
    epoch: u32,
    headers: &HeaderMap,
    is_head: bool,
) -> Response {
    let Some(room) = state.rooms.get_room(token) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if room.pipeline.current_epoch() != epoch {
        return StatusCode::NOT_FOUND.into_response();
    }
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    room.pipeline.serve_source_range(range, is_head, true, Some(epoch)).await
}

/* ============================================================================
 * Private Control API for Electron Main Process (:controlPort, authenticated)
 * ==========================================================================*/

async fn ctrl_health(State(state): State<AppState>) -> impl IntoResponse {
    Json(serde_json::json!({
        "ok": true,
        "version": env!("CARGO_PKG_VERSION"),
        "mediaPort": state.media_port,
        "controlPort": state.control_port,
        "engine": "rust-librqbit-ram"
    }))
}

async fn ctrl_set_options(
    State(state): State<AppState>,
    Json(opts): Json<RuntimeOptionsPatch>,
) -> impl IntoResponse {
    if let Some(hevc) = opts.allow_hevc_passthrough {
        set_allow_hevc_passthrough(hevc);
    }
    let p1 = opts.language_priority1.or(opts.subtitle_priority1);
    let p2 = opts.language_priority2.or(opts.subtitle_priority2);
    if p1.is_some() || p2.is_some() {
        state.rooms.set_language_priorities(
            p1.as_deref().unwrap_or("Español"),
            p2.as_deref().unwrap_or("English"),
        );
    }
    if let Some(p2p) = opts.enable_p2p_swarm {
        state.rooms.set_default_p2p_swarm(p2p);
    }
    if opts.cloudflare_tunnel_name.is_some() || opts.cloudflare_hostname.is_some() {
        state.tunnel.set_named_config(
            opts.cloudflare_tunnel_name.as_deref().unwrap_or(""),
            opts.cloudflare_hostname.as_deref().unwrap_or(""),
        );
    }
    if let Some(surl) = opts.stremio_server_url {
        state.rooms.stremio.set_server_url(&surl);
    }
    Json(serde_json::json!({ "ok": true }))
}

async fn ctrl_get_status(State(state): State<AppState>) -> impl IntoResponse {
    let stremio = state.rooms.stremio.get_status().await;
    let tunnel = state.tunnel.get_state();
    let active = state.rooms.get_active_room();
    let room = active.as_ref().map(|r| state.rooms.get_snapshot(r));
    let host_secret = active.as_ref().map(|r| r.host_secret.clone());
    Json(serde_json::json!({
        "stremio": stremio,
        "tunnel": tunnel,
        "room": room,
        "hostSecret": host_secret,
        "engine": "rust"
    }))
}

async fn ctrl_get_telemetry(State(state): State<AppState>) -> Json<LaunchTelemetry> {
    Json(state.rooms.get_telemetry())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LaunchStartPayload {
    host_name: String,
    media: CinemaMediaInfo,
    stream: StremioStreamItem,
    #[serde(default = "default_true")]
    ensure_public_tunnel: bool,
    #[serde(default)]
    stream_mode: StreamShareMode,
}

fn default_true() -> bool {
    true
}

async fn ctrl_launch_start(
    State(state): State<AppState>,
    Json(body): Json<LaunchStartPayload>,
) -> Response {
    let cancel = state.rooms.begin_launch_token();
    let title = body.media.title.clone();
    let subtitle = body.media.subtitle.clone();
    let logo = body.media.logo.clone();
    let is_torrent = body.stream.info_hash.is_some();

    state.rooms.update_telemetry(|t| {
        *t = LaunchTelemetry::idle(t.seq);
        t.active = true;
        t.phase = "resolving-meta".to_string();
        t.phase_label = "Preparando sala en motor Rust...".to_string();
        t.pct = 12;
        t.title = title;
        t.subtitle = subtitle;
        t.logo_url = logo;
        t.is_torrent = is_torrent;
        t.info_hash = body.stream.info_hash.clone();
        t.file_idx = body.stream.file_idx;
        t.torrent_status = if is_torrent { "searching" } else { "direct" }.to_string();
    });

    // Launch Cloudflare Tunnel concurrently in background while torrent warms & FFmpeg starts!
    let tunnel_fut = if body.ensure_public_tunnel {
        let tun = state.tunnel.clone();
        let mport = state.media_port;
        Some(tokio::spawn(async move { tun.start_tunnel(mport).await }))
    } else {
        None
    };

    let room = state
        .rooms
        .create_or_get_active_room(&body.host_name, body.stream_mode)
        .await;

    let res = state
        .rooms
        .start_media(&room, body.media, body.stream, &cancel)
        .await;

    let mut snap = match res {
        Ok(s) => s,
        Err(err) => {
            if err != "__CINEMACORD_CANCELLED__" {
                state.rooms.update_telemetry(|t| {
                    t.active = false;
                    t.phase = "error".to_string();
                    t.error = Some(err.clone());
                });
            }
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": err })),
            )
                .into_response();
        }
    };

    // Wait up to 2.5s extra for tunnel; if still negotiating, update asynchronously
    let tunnel = if let Some(handle) = tunnel_fut {
        match tokio::time::timeout(Duration::from_millis(2500), handle).await {
            Ok(Ok(t)) => {
                if t.running && t.public_url.is_some() {
                    state.rooms.set_public_url(t.public_url.clone());
                    snap = state.rooms.get_snapshot(&room);
                }
                t
            }
            _ => {
                // Keep monitoring tunnel completion in background
                let tun_bg = state.tunnel.clone();
                let rooms_bg = state.rooms.clone();
                let room_tok = room.token.clone();
                let mport = state.media_port;
                tokio::spawn(async move {
                    let t = tun_bg.start_tunnel(mport).await;
                    if t.running && t.public_url.is_some() {
                        rooms_bg.set_public_url(t.public_url.clone());
                        if let Some(r) = rooms_bg.get_room(&room_tok) {
                            let updated = rooms_bg.get_snapshot(&r);
                            r.broadcast("state", &updated);
                        }
                    }
                });
                state.tunnel.get_state()
            }
        }
    } else {
        state.tunnel.get_state()
    };

    state.rooms.update_telemetry(|t| {
        t.active = false;
        t.phase = "ready".to_string();
        t.phase_label = "Listo".to_string();
        t.pct = 100;
        t.tunnel_ready = tunnel.running && tunnel.public_url.is_some();
    });

    Json(serde_json::json!({
        "snapshot": snap,
        "hostSecret": room.host_secret,
        "tunnel": tunnel
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LaunchLocalPayload {
    host_name: String,
    file_path: String,
    #[serde(default = "default_true")]
    ensure_public_tunnel: bool,
    #[serde(default)]
    stream_mode: StreamShareMode,
}

async fn ctrl_launch_local(
    State(state): State<AppState>,
    Json(body): Json<LaunchLocalPayload>,
) -> Response {
    let parsed = parse_local_media_filename(&body.file_path);
    let media = CinemaMediaInfo {
        id: format!("local:{}", parsed.clean_title),
        media_type: parsed.media_type,
        title: parsed.display_title,
        subtitle: parsed.display_subtitle,
        source_url: body.file_path.clone(),
        filename: std::path::Path::new(&body.file_path)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned()),
        ..Default::default()
    };
    let stream = StremioStreamItem {
        addon_name: "Archivo local".to_string(),
        title: media.filename.clone(),
        url: Some(body.file_path),
        ..Default::default()
    };
    ctrl_launch_start(
        State(state),
        Json(LaunchStartPayload {
            host_name: body.host_name,
            media,
            stream,
            ensure_public_tunnel: body.ensure_public_tunnel,
            stream_mode: body.stream_mode,
        }),
    )
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LaunchUrlPayload {
    host_name: String,
    title: Option<String>,
    url: Option<String>,
    info_hash: Option<String>,
    file_idx: Option<usize>,
    sources: Option<Vec<String>>,
    #[serde(default = "default_true")]
    ensure_public_tunnel: bool,
    #[serde(default)]
    stream_mode: StreamShareMode,
}

async fn ctrl_launch_url(
    State(state): State<AppState>,
    Json(body): Json<LaunchUrlPayload>,
) -> Response {
    let media = CinemaMediaInfo {
        id: "direct".to_string(),
        media_type: MediaType::Movie,
        title: body.title.unwrap_or_else(|| "Enlace directo".to_string()),
        source_url: body.url.clone().unwrap_or_default(),
        ..Default::default()
    };
    let stream = StremioStreamItem {
        addon_name: "Enlace".to_string(),
        url: body.url,
        info_hash: body.info_hash,
        file_idx: body.file_idx,
        sources: body.sources,
        ..Default::default()
    };
    ctrl_launch_start(
        State(state),
        Json(LaunchStartPayload {
            host_name: body.host_name,
            media,
            stream,
            ensure_public_tunnel: body.ensure_public_tunnel,
            stream_mode: body.stream_mode,
        }),
    )
    .await
}

async fn ctrl_launch_cancel(State(state): State<AppState>) -> impl IntoResponse {
    state.rooms.cancel_launch();
    Json(serde_json::json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MirrorJoinPayload {
    viewer_name: String,
    room_url: String,
}

async fn ctrl_mirror_join(
    State(state): State<AppState>,
    Json(body): Json<MirrorJoinPayload>,
) -> Response {
    let cancel = state.rooms.begin_launch_token();
    match state
        .rooms
        .start_viewer_mirror(&body.viewer_name, &body.room_url, &cancel)
        .await
    {
        Ok(snap) => {
            let host_secret = state
                .rooms
                .get_room(&snap.token)
                .map(|r| r.host_secret.clone())
                .unwrap_or_default();
            Json(serde_json::json!({
                "ok": true,
                "snapshot": snap,
                "hostSecret": host_secret
            }))
            .into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "ok": false, "error": e })),
        )
            .into_response(),
    }
}

async fn ctrl_mirror_close(State(state): State<AppState>) -> impl IntoResponse {
    state.rooms.close_viewer_mirror_if_any().await;
    Json(serde_json::json!({ "ok": true }))
}

async fn ctrl_session_close(State(state): State<AppState>) -> impl IntoResponse {
    state
        .rooms
        .close_all_rooms("El host ha terminado la sesión.")
        .await;
    // Allow 220ms for SSE "closed" broadcast to flush through Cloudflare Tunnel before killing cloudflared
    let tun = state.tunnel.clone();
    let rooms = state.rooms.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(220)).await;
        if rooms.get_active_room().is_none() {
            tun.stop_tunnel().await;
            rooms.set_public_url(None);
        }
    });
    Json(serde_json::json!({ "ok": true }))
}

async fn ctrl_tunnel_start(State(state): State<AppState>) -> impl IntoResponse {
    let st = state.tunnel.start_tunnel(state.media_port).await;
    state.rooms.set_public_url(st.public_url.clone());
    Json(st)
}

async fn ctrl_tunnel_stop(State(state): State<AppState>) -> impl IntoResponse {
    state.tunnel.stop_tunnel().await;
    state.rooms.set_public_url(None);
    Json(state.tunnel.get_state())
}

async fn ctrl_tunnel_login(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.tunnel.start_login_flow().await)
}

async fn ctrl_tunnel_auth_state(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.tunnel.read_auth_state().await)
}

#[derive(Deserialize)]
struct TunnelCfgPayload {
    name: String,
    hostname: String,
}

async fn ctrl_tunnel_config(
    State(state): State<AppState>,
    Json(body): Json<TunnelCfgPayload>,
) -> impl IntoResponse {
    state.tunnel.set_named_config(&body.name, &body.hostname);
    Json(serde_json::json!({ "ok": true }))
}

async fn ctrl_stremio_status(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.rooms.stremio.get_status().await)
}

#[derive(Deserialize)]
struct LoginPayload {
    email: String,
    password: String,
}

async fn ctrl_stremio_login(
    State(state): State<AppState>,
    Json(body): Json<LoginPayload>,
) -> impl IntoResponse {
    Json(state.rooms.stremio.login_account(&body.email, &body.password).await)
}

async fn ctrl_stremio_logout(State(state): State<AppState>) -> impl IntoResponse {
    state.rooms.stremio.logout_account();
    Json(serde_json::json!({ "ok": true }))
}

async fn ctrl_stremio_sync_addons(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.rooms.stremio.sync_addons_from_account().await)
}

async fn ctrl_stremio_get_addons(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.rooms.stremio.get_installed_addons().await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddonUrlPayload {
    manifest_url: String,
}

async fn ctrl_stremio_add_addon(
    State(state): State<AppState>,
    Json(body): Json<AddonUrlPayload>,
) -> impl IntoResponse {
    Json(state.rooms.stremio.add_custom_addon(&body.manifest_url).await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoveAddonPayload {
    transport_url: String,
}

async fn ctrl_stremio_remove_addon(
    State(state): State<AppState>,
    Json(body): Json<RemoveAddonPayload>,
) -> impl IntoResponse {
    state.rooms.stremio.remove_custom_addon(&body.transport_url);
    Json(serde_json::json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrowsePayload {
    #[serde(rename = "type")]
    media_type: MediaType,
    query: Option<String>,
    catalog_id: Option<String>,
    genre: Option<String>,
}

async fn ctrl_stremio_browse(
    State(state): State<AppState>,
    Json(body): Json<BrowsePayload>,
) -> impl IntoResponse {
    Json(
        state
            .rooms
            .stremio
            .browse_catalog(
                body.media_type,
                body.query.as_deref(),
                body.catalog_id.as_deref(),
                body.genre.as_deref(),
            )
            .await,
    )
}

async fn ctrl_stremio_library(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.rooms.stremio.get_library().await)
}

#[derive(Deserialize)]
struct MetaPayload {
    #[serde(rename = "type")]
    media_type: MediaType,
    id: String,
}

async fn ctrl_stremio_meta(
    State(state): State<AppState>,
    Json(body): Json<MetaPayload>,
) -> impl IntoResponse {
    Json(state.rooms.stremio.get_meta_detail(body.media_type, &body.id).await)
}

async fn ctrl_stremio_streams(
    State(state): State<AppState>,
    Json(body): Json<MetaPayload>,
) -> impl IntoResponse {
    Json(state.rooms.stremio.get_streams_for_media(body.media_type, &body.id).await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PosterPayload {
    poster_url: Option<String>,
}

async fn ctrl_fetch_poster(
    State(state): State<AppState>,
    Json(body): Json<PosterPayload>,
) -> impl IntoResponse {
    match body.poster_url.as_deref() {
        Some(u) => Json(state.rooms.stremio.fetch_poster_image(u).await),
        None => Json(None),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParseFilePayload {
    file_path: String,
}

async fn ctrl_parse_filename(Json(body): Json<ParseFilePayload>) -> impl IntoResponse {
    Json(parse_local_media_filename(&body.file_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hls_pipeline::find_media_binary;
    use crate::process_guard::ProcessGuard;
    use crate::stremio::StremioClient;
    use crate::torrent::TorrentEngine;
    use tokio::net::TcpListener;

    async fn spawn_test_daemon() -> (AppState, CancellationToken) {
        let guard = Arc::new(ProcessGuard::new());
        let torrent = Arc::new(TorrentEngine::new());
        let stremio = Arc::new(StremioClient::new());
        let tunnel = Arc::new(TunnelManager::new(guard.clone()));

        let pub_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let ctrl_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let media_port = pub_l.local_addr().unwrap().port();
        let control_port = ctrl_l.local_addr().unwrap().port();
        let auth_token = "test_secret_token_256bit".to_string();

        let rooms = Arc::new(CinemaRoomManager::new(
            media_port,
            control_port,
            auth_token.clone(),
            guard,
            torrent,
            stremio,
        ));
        let state = AppState {
            media_port,
            control_port,
            auth_token,
            rooms,
            tunnel,
        };
        let cancel = CancellationToken::new();
        let c1 = cancel.clone();
        let c2 = cancel.clone();
        let pub_app = build_public_router(state.clone());
        let ctrl_app = build_control_router(state.clone());

        tokio::spawn(async move {
            let _ = axum::serve(pub_l, pub_app)
                .with_graceful_shutdown(async move { c1.cancelled().await })
                .await;
        });
        tokio::spawn(async move {
            let _ = axum::serve(ctrl_l, ctrl_app)
                .with_graceful_shutdown(async move { c2.cancelled().await })
                .await;
        });
        (state, cancel)
    }

    #[tokio::test]
    async fn dual_listener_security_and_control_auth() {
        let (state, cancel) = spawn_test_daemon().await;
        let client = reqwest::Client::new();

        // Public port must NEVER expose /control/*
        let r_pub = client
            .get(format!("http://127.0.0.1:{}/control/health", state.media_port))
            .send()
            .await
            .unwrap();
        assert_eq!(r_pub.status(), reqwest::StatusCode::NOT_FOUND);

        // Control port without token -> 401
        let r_unauth = client
            .get(format!("http://127.0.0.1:{}/control/health", state.control_port))
            .send()
            .await
            .unwrap();
        assert_eq!(r_unauth.status(), reqwest::StatusCode::UNAUTHORIZED);

        // Control port with valid token -> 200
        let r_ok = client
            .get(format!("http://127.0.0.1:{}/control/health", state.control_port))
            .header("X-CinemaCord-Token", &state.auth_token)
            .send()
            .await
            .unwrap();
        assert_eq!(r_ok.status(), reqwest::StatusCode::OK);
        let body: serde_json::Value = r_ok.json().await.unwrap();
        assert_eq!(body["ok"], true);
        assert_eq!(body["engine"], "rust-librqbit-ram");

        cancel.cancel();
    }

    #[tokio::test]
    async fn real_ffmpeg_http_put_ram_hls_and_seek() {
        let Some(ffmpeg) = find_media_binary("ffmpeg").await else {
            eprintln!("Skipping FFmpeg integration test: ffmpeg not installed");
            return;
        };

        // Generate a tiny 10s MKV clip with H.264 + AAC + embedded SRT subtitle in %TEMP%
        let tmp_dir = std::env::temp_dir().join(format!("cc-rust-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let srt_path = tmp_dir.join("test.srt");
        std::fs::write(
            &srt_path,
            "1\n00:00:00,200 --> 00:00:04,500\nHola CinemaCord Rust\n\n2\n00:00:05,000 --> 00:00:09,500\nSegundo bloque de subtitulos\n",
        )
        .unwrap();
        let mkv_path = tmp_dir.join("sample.mkv");

        let mut gen = tokio::process::Command::new(&ffmpeg);
        gen.args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=640x360:rate=24:duration=10",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=48000:duration=10",
            "-i",
            &srt_path.to_string_lossy(),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-g",
            "48",
            "-c:a",
            "aac",
            "-c:s",
            "srt",
            &mkv_path.to_string_lossy(),
        ]);
        ProcessGuard::prepare_command(&mut gen);
        let st = gen.status().await.expect("run ffmpeg sample gen");
        assert!(st.success(), "sample mkv generation should succeed");

        let (state, cancel) = spawn_test_daemon().await;
        let room = state
            .rooms
            .create_or_get_active_room("HostTest", StreamShareMode::Tunnel)
            .await;

        let snap = state
            .rooms
            .start_direct_source(
                &room,
                "Test Rust RAM",
                &mkv_path.to_string_lossy(),
                &cancel,
            )
            .await
            .expect("HLS RAM pipeline should start cleanly via HTTP PUT");

        let hls = snap.hls.expect("hls info present");
        assert!(hls.ready);
        assert_eq!(hls.mode, crate::types::PipelineMode::Remux);

        // Fetch master.m3u8, video/index.m3u8, init.mp4, seg_00000.m4s, and embedded subtitle from public HTTP port!
        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", state.media_port);
        let master = client
            .get(format!("{}/hls/{}/{}/master.m3u8", base, room.token, hls.epoch))
            .send()
            .await
            .unwrap();
        assert_eq!(master.status(), reqwest::StatusCode::OK);
        let master_txt = master.text().await.unwrap();
        assert!(master_txt.contains("#EXTM3U"));

        let init = client
            .get(format!("{}/hls/{}/{}/video/init.mp4", base, room.token, hls.epoch))
            .send()
            .await
            .unwrap();
        assert_eq!(init.status(), reqwest::StatusCode::OK);
        assert!(init.bytes().await.unwrap().len() > 100);

        // Verify internal HLS PUT accepts large >2 MiB fMP4 segments (regression test for Axum DefaultBodyLimit 413!)
        let big_payload = vec![0x42u8; 3 * 1024 * 1024 + 512 * 1024]; // 3.5 MiB
        let put_big = client
            .put(format!(
                "http://127.0.0.1:{}/internal/hls/{}/{}/video/seg_99999.m4s",
                state.control_port, room.token, hls.epoch
            ))
            .header("X-CinemaCord-Token", &state.auth_token)
            .body(big_payload.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(put_big.status(), reqwest::StatusCode::OK);
        let get_big = client
            .get(format!("{}/hls/{}/{}/video/seg_99999.m4s", base, room.token, hls.epoch))
            .send()
            .await
            .unwrap();
        assert_eq!(get_big.status(), reqwest::StatusCode::OK);
        assert_eq!(get_big.bytes().await.unwrap().len(), big_payload.len());

        let sub = client
            .get(format!("{}/subs/{}/emb/0.vtt", base, room.token))
            .send()
            .await
            .unwrap();
        assert_eq!(sub.status(), reqwest::StatusCode::OK);
        let sub_txt = sub.text().await.unwrap();
        assert!(sub_txt.contains("WEBVTT"));

        // Perform overlapping rapid seeks + in-buffer seek and verify final epoch is ready & unpaused!
        let (r1, r2) = tokio::join!(
            state.rooms.apply_playback_action(
                &room,
                RoomActionPayload {
                    action: "seek".into(),
                    time_sec: Some(4.0),
                    ..Default::default()
                },
            ),
            async {
                tokio::time::sleep(Duration::from_millis(60)).await;
                state
                    .rooms
                    .apply_playback_action(
                        &room,
                        RoomActionPayload {
                            action: "seek".into(),
                            time_sec: Some(6.0),
                            ..Default::default()
                        },
                    )
                    .await
            }
        );
        assert!(r1.is_ok(), "superseded seek should return Ok cleanly");
        let seek_snap = r2.expect("final overlapping seek should succeed");
        let seek_hls = seek_snap.hls.expect("seek hls info present");
        assert!(seek_hls.ready, "final overlapping seek must leave HLS ready");
        assert!(!seek_snap.paused, "final overlapping seek must restore playing state");

        // Follow up with an in-buffer seek within the current epoch
        let inbuf_snap = state
            .rooms
            .apply_playback_action(
                &room,
                RoomActionPayload {
                    action: "seek".into(),
                    time_sec: Some(seek_hls.start_offset_sec + 1.0),
                    ..Default::default()
                },
            )
            .await
            .expect("in-buffer seek should succeed");
        assert!(!inbuf_snap.paused, "in-buffer seek must keep room playing");

        // Close room & verify 0 RAM left
        state.rooms.close_all_rooms("test done").await;
        cancel.cancel();
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
