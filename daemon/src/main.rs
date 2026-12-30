mod hls_pipeline;
mod hls_store;
mod iroh_transport;
mod process_guard;
mod room_manager;
mod server;
mod stremio;
mod torrent;
mod tunnel;
mod types;
mod utils;
mod watch;
mod youtube;

use std::sync::Arc;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use tracing::{error, info};

use crate::iroh_transport::IrohManager;
use crate::process_guard::{spawn_parent_watchdog, ProcessGuard};
use crate::room_manager::CinemaRoomManager;
use crate::server::{build_control_router, build_public_router, AppState};
use crate::stremio::StremioClient;
use crate::torrent::TorrentEngine;
use crate::tunnel::TunnelManager;
use crate::youtube::YouTubeManager;
use crate::types::StreamShareMode;
use crate::utils::{cleanup_orphan_temp_dirs, generate_token};

struct CliArgs {
    media_port: u16,
    control_port: u16,
    parent_pid: Option<u32>,
    dev_media: Option<String>,
}

fn parse_args() -> CliArgs {
    let mut args = std::env::args().skip(1);
    let mut media_port = 0u16;
    let mut control_port = 0u16;
    let mut parent_pid = None;
    let mut dev_media = None;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => {
                if let Some(v) = args.next() {
                    media_port = v.parse().unwrap_or(0);
                }
            }
            "--control-port" => {
                if let Some(v) = args.next() {
                    control_port = v.parse().unwrap_or(0);
                }
            }
            "--parent-pid" => {
                if let Some(v) = args.next() {
                    parent_pid = v.parse().ok();
                }
            }
            "--dev-media" => {
                dev_media = args.next();
            }
            _ => {}
        }
    }

    CliArgs {
        media_port,
        control_port,
        parent_pid,
        dev_media,
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info,librqbit=warn")),
        )
        .init();

    cleanup_orphan_temp_dirs();
    let cli = parse_args();

    // Read 256-bit auth token from environment (never CLI args) and clear it immediately
    let auth_token = std::env::var("CINEMACORD_DAEMON_TOKEN")
        .ok()
        .filter(|s| s.len() >= 16)
        .unwrap_or_else(|| generate_token(32));
    std::env::remove_var("CINEMACORD_DAEMON_TOKEN");

    let shutdown = CancellationToken::new();
    spawn_parent_watchdog(cli.parent_pid, shutdown.clone());

    let guard = Arc::new(ProcessGuard::new());
    let torrent_engine = Arc::new(TorrentEngine::new());
    let stremio = Arc::new(StremioClient::new());
    let tunnel = Arc::new(TunnelManager::new(guard.clone()));

    let pub_listener = match TcpListener::bind(("127.0.0.1", cli.media_port)).await {
        Ok(l) => l,
        Err(e) => {
            error!("Failed to bind public media port {}: {}", cli.media_port, e);
            std::process::exit(1);
        }
    };
    let ctrl_listener = match TcpListener::bind(("127.0.0.1", cli.control_port)).await {
        Ok(l) => l,
        Err(e) => {
            error!("Failed to bind private control port {}: {}", cli.control_port, e);
            std::process::exit(1);
        }
    };

    let actual_media_port = pub_listener.local_addr().unwrap().port();
    let actual_control_port = ctrl_listener.local_addr().unwrap().port();

    let rooms = Arc::new(CinemaRoomManager::new(
        actual_media_port,
        actual_control_port,
        auth_token.clone(),
        guard.clone(),
        torrent_engine.clone(),
        stremio,
    ));

    let youtube = Arc::new(YouTubeManager::new(guard.clone()));
    let iroh = Arc::new(IrohManager::new(actual_media_port, shutdown.clone()));

    let state = AppState {
        media_port: actual_media_port,
        control_port: actual_control_port,
        auth_token,
        rooms: rooms.clone(),
        tunnel: tunnel.clone(),
        youtube,
        iroh: iroh.clone(),
    };

    let pub_app = build_public_router(state.clone());
    let ctrl_app = build_control_router(state.clone());

    // Emit single-line JSON readiness handshake on stdout for Electron parent
    println!(
        "{}",
        serde_json::json!({
            "ready": true,
            "mediaPort": actual_media_port,
            "controlPort": actual_control_port,
            "version": env!("CARGO_PKG_VERSION")
        })
    );

    // Optional standalone dev mode (`--dev-media <path>`)
    if let Some(dev_path) = cli.dev_media {
        let rooms_dev = rooms.clone();
        let cancel_dev = shutdown.clone();
        tokio::spawn(async move {
            let room = rooms_dev
                .create_or_get_active_room("DevHost", StreamShareMode::Tunnel)
                .await;
            let title = std::path::Path::new(&dev_path)
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Dev Media".to_string());
            info!("Starting dev media: {}", dev_path);
            match rooms_dev
                .start_direct_source(&room, &title, &dev_path, &cancel_dev)
                .await
            {
                Ok(snap) => {
                    eprintln!(
                        "\nCinemaCord Rust Dev Server listo:\n  Host : {}?host={}\n  Guest: {}\n",
                        snap.local_url, room.host_secret, snap.local_url
                    );
                }
                Err(e) => error!("Dev media failed: {}", e),
            }
        });
    }

    let sig_token = shutdown.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        sig_token.cancel();
    });

    let c1 = shutdown.clone();
    let c2 = shutdown.clone();
    let pub_srv = axum::serve(pub_listener, pub_app).with_graceful_shutdown(async move {
        c1.cancelled().await;
    });
    let ctrl_srv = axum::serve(ctrl_listener, ctrl_app).with_graceful_shutdown(async move {
        c2.cancelled().await;
    });

    let _ = tokio::join!(pub_srv, ctrl_srv);

    info!("Shutting down cinemacord-daemon cleanly...");
    rooms.close_all_rooms("El servidor de CinemaCord se ha cerrado.").await;
    tunnel.stop_tunnel().await;
    iroh.shutdown().await;
    drop(guard);
}
