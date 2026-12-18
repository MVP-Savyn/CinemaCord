use axum::{
    body::Body,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use serde::Serialize;

use crate::types::CinemaRoomSnapshot;
use crate::utils::escape_html;

#[allow(dead_code)]
mod generated {
    include!("../assets-gen/generated.rs");
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BootPayload<'a> {
    embed: bool,
    is_host: bool,
    host_secret: &'a str,
    snapshot: &'a CinemaRoomSnapshot,
}

pub fn render_cinema_player_html(
    snapshot: &CinemaRoomSnapshot,
    embed: bool,
    is_host: bool,
    host_secret: Option<&str>,
) -> String {
    let boot = BootPayload {
        embed,
        is_host,
        host_secret: host_secret.unwrap_or(""),
        snapshot,
    };
    let safe_boot = serde_json::to_string(&boot)
        .unwrap_or_else(|_| "{}".to_string())
        .replace('<', "\\u003c");

    let title = snapshot
        .media
        .as_ref()
        .map(|m| m.title.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("CinemaCord");
    let sub_title = snapshot
        .media
        .as_ref()
        .and_then(|m| m.subtitle.as_deref())
        .unwrap_or("");
    let full_title = if sub_title.is_empty() {
        title.to_string()
    } else {
        format!("{} - {}", title, sub_title)
    };
    let escaped_title = escape_html(&full_title);

    generated::SHELL_HTML
        .replace("{{TITLE}}", &escaped_title)
        .replace("{{CSS_URL}}", generated::CSS_URL)
        .replace("{{HLS_URL}}", generated::HLS_URL)
        .replace("{{JS_URL}}", generated::JS_URL)
        .replace("{{BOOT_JSON}}", &safe_boot)
}

pub fn render_room_unavailable_html(closed_reason: Option<&str>) -> String {
    let known = closed_reason.is_some();
    let msg_raw = closed_reason.unwrap_or(
        "No encontramos esta sala. Puede que el host haya iniciado una sesión nueva y este enlace ya no sirva.",
    );
    let message = escape_html(msg_raw);
    let retry_block = if known {
        ""
    } else {
        r#"<p id="cc-hint" style="margin:12px 0 0;font-size:12px;opacity:.65">Reintentando automáticamente...</p><button id="cc-retry" type="button" style="margin-top:14px;border:1px solid rgba(167,139,250,.45);background:rgba(110,76,240,.35);color:#f5f3ff;border-radius:9px;padding:9px 16px;font-size:13px;font-weight:600;cursor:pointer">Reintentar ahora</button><script>(function(){var n=0;var h=document.getElementById("cc-hint");var b=document.getElementById("cc-retry");function check(){fetch(location.href,{cache:"no-store"}).then(function(r){if(r.ok){location.reload();}}).catch(function(){});}function step(){if(n>=5){if(h){h.textContent="Si el enlace es antiguo, pide al host que comparta uno nuevo.";}return;}n++;check();setTimeout(step,2000);}if(b){b.onclick=function(){if(h){h.textContent="Comprobando...";}check();};}step();})();</script>"#
    };

    format!(
        r#"<!doctype html><html lang="es"><body style="background:#040308;color:#f5f3ff;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;padding:24px"><div style="max-width:420px;text-align:center;background:rgba(20,16,36,0.92);border:1px solid rgba(167,139,250,0.3);border-radius:16px;padding:24px"><h2 style="color:#a78bfa;margin:0 0 10px;font-size:18px">CinemaCord</h2><p style="margin:0;opacity:.88;font-size:14px;line-height:1.5">{}</p>{}</div></body></html>"#,
        message, retry_block
    )
}

pub fn serve_embedded_asset(filename: &str, req_headers: &HeaderMap, is_head: bool) -> Response {
    let Some(asset) = generated::lookup_asset(filename) else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::empty())
            .unwrap();
    };

    if let Some(inm) = req_headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        if inm.trim() == asset.etag {
            return Response::builder()
                .status(StatusCode::NOT_MODIFIED)
                .header(header::ETAG, asset.etag)
                .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Body::empty())
                .unwrap();
        }
    }

    let accept_enc = req_headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    let (payload, encoding): (&'static [u8], Option<&'static str>) = if accept_enc.contains("br") {
        (asset.br, Some("br"))
    } else if accept_enc.contains("gzip") {
        (asset.gz, Some("gzip"))
    } else {
        (asset.raw, None)
    };

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, asset.content_type)
        .header(header::CONTENT_LENGTH, payload.len())
        .header(header::ETAG, asset.etag)
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::VARY, "Accept-Encoding")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");

    if let Some(enc) = encoding {
        builder = builder.header(header::CONTENT_ENCODING, HeaderValue::from_static(enc));
    }

    builder
        .body(if is_head {
            Body::empty()
        } else {
            Body::from(payload)
        })
        .unwrap()
}

pub fn asset_urls() -> (&'static str, &'static str, &'static str) {
    (generated::CSS_URL, generated::JS_URL, generated::HLS_URL)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::StreamShareMode;

    #[test]
    fn watch_assets_embedded_and_compact() {
        let snap = CinemaRoomSnapshot {
            token: "tok123".into(),
            room_code: "ABCDEF".into(),
            public_url: None,
            local_url: "http://127.0.0.1:4173/cinema/tok123".into(),
            host_name: "Host".into(),
            stream_mode: StreamShareMode::Tunnel,
            is_mirror: None,
            media: None,
            hls: None,
            paused: true,
            base_time_sec: 0.0,
            expected_time_sec: 0.0,
            playback_rate: 1.0,
            revision: 1,
            viewers: 1,
            viewer_list: None,
            allow_all_control: false,
            privileged_viewer_ids: vec![],
            p2p_enabled: true,
            sync_barrier: None,
            health: None,
            server_now_ms: 0,
        };
        let html = render_cinema_player_html(&snap, false, true, Some("sec"));
        assert!(html.len() < 20_000, "shell html should stay tiny, got {}", html.len());
        assert!(html.contains("window.__CINEMACORD_BOOT__"));
        assert!(html.contains("/assets/player."));
        assert!(html.contains("/assets/hls."));

        let (css, js, hls) = asset_urls();
        let js_file = js.trim_start_matches("/assets/");
        let mut hdrs = HeaderMap::new();
        hdrs.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("br, gzip"));
        let resp = serve_embedded_asset(js_file, &hdrs, false);
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get(header::CONTENT_ENCODING).unwrap(), "br");
        assert!(!css.is_empty() && !hls.is_empty());
    }
}
