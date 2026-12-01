import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";

import { cleanupOrphanHlsTempDirs } from "./nativeHlsPipeline";
import { CinemaRoomManager, readJsonBody } from "./nativeRoomManager";
import { fetchExternalSubtitleAsVtt, startStremioService } from "./nativeStremio";
import { getTunnelState, startCloudflareTunnel, stopCloudflareTunnel } from "./nativeTunnel";
import { renderCinemaPlayerHtml } from "./nativeWatchHtml";
import { pushBridgeEvent } from "./native";
import type { CinemaMediaInfo, CinemaRoomSnapshot, StreamShareMode, StremioStreamItem, TunnelState } from "./types";

let server: http.Server | null = null;
let serverPort = 0;

export const roomManager = new CinemaRoomManager();

function isRemoteTunnelRequest(req: http.IncomingMessage): boolean {
    return Boolean(
        req.headers["cf-ray"] ||
        req.headers["cf-connecting-ip"] ||
        req.headers["x-forwarded-host"] ||
        req.headers["x-forwarded-for"]
    );
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, X-Host-Secret",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
    });
    res.end(JSON.stringify(body));
}

function renderRoomUnavailableHtml(closedReason: string | null): string {
    const known = Boolean(closedReason);
    const message = closedReason
        || "No encontramos esta sala. Puede que el host haya iniciado una sesión nueva y este enlace ya no sirva.";
    const retryBlock = known
        ? ""
        : `<p id="cc-hint" style="margin:12px 0 0;font-size:12px;opacity:.65">Reintentando automaticamente...</p>`
        + `<button id="cc-retry" type="button" style="margin-top:14px;border:1px solid rgba(167,139,250,.45);background:rgba(110,76,240,.35);color:#f5f3ff;border-radius:9px;padding:9px 16px;font-size:13px;font-weight:600;cursor:pointer">Reintentar ahora</button>`
        + `<script>(function(){var n=0;var h=document.getElementById("cc-hint");var b=document.getElementById("cc-retry");`
        + `function check(){fetch(location.href,{cache:"no-store"}).then(function(r){if(r.ok){location.reload();}}).catch(function(){});}`
        + `function step(){if(n>=5){if(h){h.textContent="Si el enlace es antiguo, pide al host que comparta uno nuevo.";}return;}n++;check();setTimeout(step,2000);}`
        + `if(b){b.onclick=function(){if(h){h.textContent="Comprobando...";}check();};}step();})();</script>`;
    return `<!doctype html><html lang="es"><body style="background:#040308;color:#f5f3ff;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;padding:24px"><div style="max-width:420px;text-align:center;background:rgba(20,16,36,0.92);border:1px solid rgba(167,139,250,0.3);border-radius:16px;padding:24px"><h2 style="color:#a78bfa;margin:0 0 10px;font-size:18px">CinemaCord</h2><p style="margin:0;opacity:.88;font-size:14px;line-height:1.5">${message}</p>${retryBlock}</div></body></html>`;
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method === "OPTIONS") {
        res.writeHead(204, {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type, X-Host-Secret",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
        });
        res.end();
        return;
    }

    const hostHeader = req.headers.host || `127.0.0.1:${serverPort}`;
    const url = new URL(req.url || "/", `http://${hostHeader}`);
    const pathname = url.pathname;

    // 1. Cinema Web Player page (works both in browser 1-click & inside Discord embedded iframe ?embed=1)
    const cinemaMatch = pathname.match(/^\/cinema\/([A-Za-z0-9_-]+)\/?$/);
    if (cinemaMatch && (req.method === "GET" || req.method === "HEAD")) {
        const token = cinemaMatch[1];
        const room = roomManager.getRoom(token);
        if (!room) {
            const closedReason = roomManager.getClosedReason(token);
            res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
            res.end(req.method === "HEAD" ? undefined : renderRoomUnavailableHtml(closedReason));
            return;
        }
        const embed = url.searchParams.get("embed") === "1";
        const hostKey = url.searchParams.get("host") || url.searchParams.get("hostSecret") || "";
        const isHost = hostKey.length > 0 && hostKey === room.hostSecret;
        const html = renderCinemaPlayerHtml({
            snapshot: roomManager.getSnapshot(room),
            embed,
            isHost,
            hostSecret: isHost ? room.hostSecret : undefined
        });
        res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*"
        });
        res.end(req.method === "HEAD" ? undefined : html);
        return;
    }

    // 2. Shared HLS/fMP4 playlist & segments: /hls/:token/:epoch/...
    const hlsMatch = pathname.match(/^\/hls\/([A-Za-z0-9_-]+)\/(\d+)\/(.+)$/);
    if (hlsMatch && (req.method === "GET" || req.method === "HEAD")) {
        const [, token, epochStr, relPath] = hlsMatch;
        const room = roomManager.getRoom(token);
        if (!room) {
            res.writeHead(404);
            res.end();
            return;
        }
        if (room.streamMode === "torrent-direct" && !room.isMirror && isRemoteTunnelRequest(req)) {
            return sendJson(res, 403, { error: "Sala en modo Torrent Directo: conéctate desde Discord PC con el plugin CinemaCord." });
        }
        const resolved = room.pipeline!.resolveHlsFile(Number(epochStr), relPath);
        if (!resolved) {
            res.writeHead(404);
            res.end();
            return;
        }
        try {
            if (relPath.endsWith(".m3u8")) {
                const playlistBuf = await fs.promises.readFile(resolved.filePath);
                res.writeHead(200, {
                    "Content-Type": resolved.contentType,
                    "Content-Length": String(playlistBuf.byteLength),
                    "Cache-Control": resolved.cacheControl,
                    "Access-Control-Allow-Origin": "*"
                });
                res.end(req.method === "HEAD" ? undefined : playlistBuf);
                return;
            }
            const stat = await fs.promises.stat(resolved.filePath);
            res.writeHead(200, {
                "Content-Type": resolved.contentType,
                "Content-Length": String(stat.size),
                "Cache-Control": resolved.cacheControl,
                "Access-Control-Allow-Origin": "*"
            });
            if (req.method === "HEAD") {
                res.end();
                return;
            }
            const stream = fs.createReadStream(resolved.filePath, { highWaterMark: 256 * 1024 });
            stream.on("error", () => { try { res.end(); } catch {} });
            stream.pipe(res);
        } catch {
            if (!res.headersSent) {
                res.writeHead(404);
                res.end();
            }
        }
        return;
    }

    // 2b. Zero-FFmpeg Direct Play Range Proxy: /media/:token/:epoch/stream
    const mediaMatch = pathname.match(/^\/media\/([A-Za-z0-9_-]+)\/(\d+)\/stream$/);
    if (mediaMatch && (req.method === "GET" || req.method === "HEAD")) {
        const [, token, epochStr] = mediaMatch;
        const room = roomManager.getRoom(token);
        const hls = room?.pipeline!.getSessionInfo();
        const sourceUrl = room?.pipeline!.getSourceUrl();
        if (!room || !hls || hls.epoch !== Number(epochStr) || !sourceUrl) {
            res.writeHead(404);
            res.end();
            return;
        }
        if (room.streamMode === "torrent-direct" && !room.isMirror && isRemoteTunnelRequest(req)) {
            return sendJson(res, 403, { error: "Sala en modo Torrent Directo: conéctate desde Discord PC con el plugin CinemaCord." });
        }

        if (/^https?:\/\//i.test(sourceUrl)) {
            const abort = new AbortController();
            const onClose = () => abort.abort();
            req.on("close", onClose);
            try {
                const fwdHeaders: Record<string, string> = {};
                if (typeof req.headers.range === "string") fwdHeaders.Range = req.headers.range;
                const up = await fetch(sourceUrl, {
                    method: req.method,
                    headers: fwdHeaders,
                    signal: abort.signal
                });
                const outHeaders: Record<string, string> = {
                    "Content-Type": up.headers.get("content-type") || "video/mp4",
                    "Accept-Ranges": up.headers.get("accept-ranges") || "bytes",
                    "Cache-Control": "no-store",
                    "Access-Control-Allow-Origin": "*"
                };
                const len = up.headers.get("content-length");
                const cr = up.headers.get("content-range");
                if (len) outHeaders["Content-Length"] = len;
                if (cr) outHeaders["Content-Range"] = cr;
                res.writeHead(up.status, outHeaders);
                if (req.method === "HEAD" || !up.body) {
                    res.end();
                    return;
                }
                const nodeStream = Readable.fromWeb(up.body as any);
                nodeStream.on("error", () => { try { res.end(); } catch {} });
                nodeStream.pipe(res);
            } catch {
                if (!res.headersSent) {
                    res.writeHead(502);
                    res.end();
                }
            } finally {
                req.off("close", onClose);
            }
            return;
        }

        // Local file fallback (testing / local files)
        try {
            const stat = fs.statSync(sourceUrl);
            const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : "";
            const m = rangeHeader.match(/bytes=(\d+)-(\d*)/);
            if (m) {
                const start = Math.min(stat.size - 1, Number(m[1]));
                const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
                res.writeHead(206, {
                    "Content-Type": sourceUrl.endsWith(".webm") ? "video/webm" : "video/mp4",
                    "Accept-Ranges": "bytes",
                    "Content-Range": `bytes ${start}-${end}/${stat.size}`,
                    "Content-Length": String(end - start + 1),
                    "Access-Control-Allow-Origin": "*"
                });
                if (req.method === "HEAD") { res.end(); return; }
                fs.createReadStream(sourceUrl, { start, end }).pipe(res);
            } else {
                res.writeHead(200, {
                    "Content-Type": sourceUrl.endsWith(".webm") ? "video/webm" : "video/mp4",
                    "Accept-Ranges": "bytes",
                    "Content-Length": String(stat.size),
                    "Access-Control-Allow-Origin": "*"
                });
                if (req.method === "HEAD") { res.end(); return; }
                fs.createReadStream(sourceUrl).pipe(res);
            }
        } catch {
            res.writeHead(404);
            res.end();
        }
        return;
    }

    // 2c. Proxy directo para espejos Torrent Direct (sin FFmpeg)
    // Sirve el stream MPEG-TS de Stremio Service directamente al reproductor web.
    // El reproductor usará mux.js para transmuxear MPEG-TS → fMP4 en el navegador.
    const proxyMatch = pathname.match(/^\/proxy\/([A-Za-z0-9_-]+)\/?$/);
    if (proxyMatch && (req.method === "GET" || req.method === "HEAD")) {
        const token = proxyMatch[1];
        const room = roomManager.getRoom(token);
        if (!room || !room.proxyUrl) {
            res.writeHead(404);
            res.end();
            return;
        }
        if (room.streamMode !== "torrent-direct" || !room.isMirror) {
            res.writeHead(403);
            res.end();
            return;
        }

        const abort = new AbortController();
        const onClose = () => abort.abort();
        req.on("close", onClose);
        try {
            const fwdHeaders: Record<string, string> = {};
            if (typeof req.headers.range === "string") fwdHeaders.Range = req.headers.range;
            const up = await fetch(room.proxyUrl, {
                method: req.method,
                headers: fwdHeaders,
                signal: abort.signal
            });
            const outHeaders: Record<string, string> = {
                "Content-Type": up.headers.get("content-type") || "video/mp2t",
                "Accept-Ranges": up.headers.get("accept-ranges") || "bytes",
                "Cache-Control": "no-store",
                "Access-Control-Allow-Origin": "*"
            };
            const len = up.headers.get("content-length");
            const cr = up.headers.get("content-range");
            if (len) outHeaders["Content-Length"] = len;
            if (cr) outHeaders["Content-Range"] = cr;
            res.writeHead(up.status, outHeaders);
            if (req.method === "HEAD" || !up.body) {
                res.end();
                return;
            }
            const nodeStream = Readable.fromWeb(up.body as any);
            nodeStream.on("error", () => { try { res.end(); } catch {} });
            nodeStream.pipe(res);
        } catch {
            if (!res.headersSent) {
                res.writeHead(502);
                res.end();
            }
        } finally {
            req.off("close", onClose);
        }
        return;
    }

    // 3. Embedded & External WebVTT subtitles: /subs/:token/emb/:idx.vtt or /subs/:token/ext/:id.vtt
    const embSubMatch = pathname.match(/^\/subs\/([A-Za-z0-9_-]+)\/emb\/(\d+)\.vtt$/);
    if (embSubMatch && req.method === "GET") {
        const [, token, idxStr] = embSubMatch;
        const room = roomManager.getRoom(token);
        if (!room) return sendJson(res, 404, { error: "Sala no encontrada" });
        try {
            const vtt = await room.pipeline!.extractEmbeddedSubtitleVtt(Number(idxStr));
            res.writeHead(200, {
                "Content-Type": "text/vtt; charset=utf-8",
                "Cache-Control": "public, max-age=3600",
                "Access-Control-Allow-Origin": "*"
            });
            res.end(vtt);
        } catch (err) {
            sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
    }

    const extSubMatch = pathname.match(/^\/subs\/([A-Za-z0-9_-]+)\/ext\/([A-Za-z0-9_-]+)\.vtt$/);
    if (extSubMatch && req.method === "GET") {
        const [, token, subId] = extSubMatch;
        const room = roomManager.getRoom(token);
        const subUrl = room?.externalSubMap.get(subId);
        if (!room || !subUrl) return sendJson(res, 404, { error: "Subtítulo no encontrado" });
        try {
            const vtt = await fetchExternalSubtitleAsVtt(subUrl);
            res.writeHead(200, {
                "Content-Type": "text/vtt; charset=utf-8",
                "Cache-Control": "public, max-age=3600",
                "Access-Control-Allow-Origin": "*"
            });
            res.end(vtt);
        } catch (err) {
            sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
        }
        return;
    }

    // 4. Room SSE stream: /api/room/:token/events
    const sseMatch = pathname.match(/^\/api\/room\/([A-Za-z0-9_-]+)\/events$/);
    if (sseMatch && req.method === "GET") {
        const room = roomManager.getRoom(sseMatch[1]);
        if (!room) return sendJson(res, 404, { error: "Sala no encontrada" });
        const viewerId = (url.searchParams.get("viewerId") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || `v_${Date.now()}`;
        const name = (url.searchParams.get("name") || "Espectador").slice(0, 32);
        const hostKey = url.searchParams.get("host") || url.searchParams.get("hostSecret") || "";
        const isHost = hostKey.length > 0 && hostKey === room.hostSecret;
        roomManager.attachSseClient(room, viewerId, name, isHost, res);
        return;
    }

    // 5. Room snapshot GET: /api/room/:token/state
    const stateMatch = pathname.match(/^\/api\/room\/([A-Za-z0-9_-]+)\/state$/);
    if (stateMatch && req.method === "GET") {
        const token = stateMatch[1];
        const room = roomManager.getRoom(token);
        if (!room) {
            const closedReason = roomManager.getClosedReason(token);
            if (closedReason) {
                return sendJson(res, 200, { closed: true, reason: closedReason });
            }
            return sendJson(res, 404, { closed: true, error: "Sala no encontrada" });
        }
        return sendJson(res, 200, roomManager.getSnapshot(room));
    }

    // 6. Room playback control POST: /api/room/:token/action
    const actionMatch = pathname.match(/^\/api\/room\/([A-Za-z0-9_-]+)\/action$/);
    if (actionMatch && req.method === "POST") {
        const room = roomManager.getRoom(actionMatch[1]);
        if (!room) return sendJson(res, 404, { error: "Sala no encontrada" });
        const body = await readJsonBody<{
            action?: "play" | "pause" | "seek" | "rate" | "toggle_control" | "toggle_p2p" | "compat_transcode" | "switch_audio" | "host_tick" | "close_room";
            timeSec?: number;
            rate?: number;
            allowAllControl?: boolean;
            p2pEnabled?: boolean;
            audioIndex?: number;
            paused?: boolean;
            epoch?: number;
            hostSecret?: string;
        }>(req);
        if (!body || !body.action) return sendJson(res, 400, { error: "Acción inválida" });

        const headerSecret = String(req.headers["x-host-secret"] || "");
        const isHost = (body.hostSecret === room.hostSecret) || (headerSecret === room.hostSecret);
        const viewerAllowedLocalAction = Boolean(room.isMirror && body.action === "switch_audio");
        if (!isHost && !room.allowAllControl && body.action !== "compat_transcode" && !viewerAllowedLocalAction) {
            return sendJson(res, 403, { error: "Solo el host puede controlar la reproducción." });
        }
        if (!isHost && (body.action === "toggle_control" || body.action === "toggle_p2p" || body.action === "host_tick" || (body.action === "close_room" && !room.isMirror))) {
            return sendJson(res, 403, { error: "Solo el host puede cambiar ajustes de la sala." });
        }
        if (body.action === "close_room") {
            if (room.isMirror) {
                roomManager.closeViewerMirrorIfAny();
            } else {
                roomManager.closeActiveRoom();
            }
            return sendJson(res, 200, { closed: true, reason: "El host ha terminado la sesión." });
        }
        try {
            const snap = await roomManager.applyPlaybackAction(room, body.action, body);
            return sendJson(res, 200, snap);
        } catch (err) {
            return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
    }

    // 7. WebRTC P2P Swarm signaling relay: /api/room/:token/signal
    const signalMatch = pathname.match(/^\/api\/room\/([A-Za-z0-9_-]+)\/signal$/);
    if (signalMatch && req.method === "POST") {
        const room = roomManager.getRoom(signalMatch[1]);
        if (!room) return sendJson(res, 404, { error: "Sala no encontrada" });
        const body = await readJsonBody<{ from?: string; to?: string; signal?: unknown; }>(req);
        if (!body?.from || !body?.to || !body?.signal) {
            return sendJson(res, 400, { error: "Señal WebRTC incompleta" });
        }
        const ok = roomManager.relaySignal(room, body.from, body.to, body.signal);
        return sendJson(res, 200, { ok });
    }

    // ============================================================================
    // 8. Stremio Addon endpoints (for CinemaCord addon)
    // ============================================================================

    // 8.1 Addon manifest: /addon/manifest.json
    if (pathname === "/addon/manifest.json" && (req.method === "GET" || req.method === "HEAD")) {
        // Use tunnel URL if available, otherwise local URL
        const tunnelState = getTunnelState();
        const baseUrl = tunnelState.running && tunnelState.publicUrl ? tunnelState.publicUrl : url.origin;
        const manifest = {
            id: "cinemacord.share",
            version: "1.0.0",
            name: "CinemaCord Share",
            description: "Share what you're watching in Stremio to a CinemaCord session in Discord",
            logo: `${baseUrl}/addon/icon.png`,
            resources: ["catalog", "stream"],
            types: ["movie", "series"],
            idPrefixes: ["tt", "kitsu", "mal"],
            catalogs: [],
            // Custom action to share current playback to CinemaCord
            actions: [
                {
                    id: "cinemacord-share",
                    name: "Compartir en CinemaCord",
                    description: "Share this playback to a CinemaCord session in Discord",
                    icon: "share",
                    types: ["movie", "series"],
                    contexts: ["playback"],
                }
            ],
            behaviorHints: {
                adult: false,
                configurable: false,
            },
        };
        res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type"
        });
        res.end(req.method === "HEAD" ? undefined : JSON.stringify(manifest, null, 2));
        return;
    }

    // 8.2 Addon action: /addon/action/cinemacord-share
    if (pathname === "/addon/action/cinemacord-share" && req.method === "POST") {
        try {
            const body = await readJsonBody<{
                type: "movie" | "series";
                id: string;
                title?: string;
                poster?: string;
                imdb_id?: string;
                season?: number;
                episode?: number;
            }>(req);

            if (!body || !body.type || !body.id) {
                return sendJson(res, 400, { error: "Payload inválido: se requiere type e id" });
            }

            // Forward to the plugin via bridge event to create cinema session
            // We'll emit a bridge event that the plugin will handle
            pushBridgeEvent({
                kind: "addon-share",
                data: {
                    type: body.type,
                    id: body.id,
                    title: body.title,
                    poster: body.poster,
                    imdbId: body.imdb_id,
                    season: body.season,
                    episode: body.episode,
                }
            });

            return sendJson(res, 200, { ok: true, message: "Solicitud de compartir enviada a CinemaCord" });
        } catch (err) {
            return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
    }

    // 8.3 Addon icon: /addon/icon.png
    if (pathname === "/addon/icon.png" && (req.method === "GET" || req.method === "HEAD")) {
        try {
            const iconPath = path.join(__dirname, "..", "installer", "assets", "cinemacord.png");
            if (fs.existsSync(iconPath)) {
                const buf = await fs.promises.readFile(iconPath);
                res.writeHead(200, {
                    "Content-Type": "image/png",
                    "Content-Length": String(buf.length),
                    "Cache-Control": "public, max-age=86400",
                    "Access-Control-Allow-Origin": "*"
                });
                res.end(req.method === "HEAD" ? undefined : buf);
            } else {
                res.writeHead(404);
                res.end();
            }
        } catch {
            res.writeHead(404);
            res.end();
        }
        return;
    }

    sendJson(res, 404, { error: "Ruta no encontrada" });
}

export function getCinemaServerPort(): number {
    return serverPort;
}

export async function ensureCinemaHttpServer(preferredPort = 0): Promise<{ port: number; }> {
    if (server && serverPort > 0) {
        return { port: serverPort };
    }
    cleanupOrphanHlsTempDirs();
    return new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
            void handleRequest(req, res).catch(err => {
                if (!res.headersSent) {
                    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
                }
            });
        });
        srv.on("error", reject);
        srv.listen(preferredPort, "127.0.0.1", () => {
            const addr = srv.address() as AddressInfo;
            server = srv;
            serverPort = addr.port;
            roomManager.setServerEndpoint(serverPort, getTunnelState().publicUrl);
            resolve({ port: serverPort });
        });
    });
}

export async function startCinemaTunnel(): Promise<TunnelState> {
    const { port } = await ensureCinemaHttpServer();
    const state = await startCloudflareTunnel(port);
    roomManager.setServerEndpoint(port, state.publicUrl);
    return state;
}

export function stopCinemaTunnel() {
    stopCloudflareTunnel();
    roomManager.setServerEndpoint(serverPort, null);
}

export async function hostStartStremioCinema(
    hostName: string,
    media: Omit<CinemaMediaInfo, "sourceUrl">,
    stream: StremioStreamItem,
    ensurePublicTunnel = true,
    signal?: AbortSignal,
    onStage?: (stage: "warming" | "probing") => void,
    onTunnelReady?: (tunnel: TunnelState, shareUrl: string, token: string) => void,
    streamMode: StreamShareMode = "tunnel"
): Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }> {
    await ensureCinemaHttpServer();
    if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");

    if (!stream.url && stream.infoHash) {
        const svc = await startStremioService();
        if (!svc.ok) {
            throw new Error(svc.error || "Stremio Service no está disponible en 127.0.0.1:11470.");
        }
    }
    if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");

    // Start Cloudflare Tunnel in parallel with torrent warmup + FFmpeg so startup is never serial-blocked
    const initialTunnel = getTunnelState();
    const tunnelPromise: Promise<TunnelState> = (ensurePublicTunnel && !initialTunnel.running)
        ? startCinemaTunnel().catch(() => getTunnelState())
        : Promise.resolve(initialTunnel);

    const room = roomManager.createOrGetActiveRoom(hostName, streamMode);
    let snapshot = await roomManager.startMedia(room, media, stream, signal, onStage);

    // Give tunnel up to 2.5s extra if still negotiating; otherwise start host immediately and notify when ready
    const tunnel = await Promise.race([
        tunnelPromise,
        new Promise<TunnelState>(resolve => setTimeout(() => resolve(getTunnelState()), 2500))
    ]);

    if (tunnel.running && tunnel.publicUrl) {
        roomManager.setServerEndpoint(serverPort, tunnel.publicUrl);
        snapshot = roomManager.getSnapshot(room);
    } else if (ensurePublicTunnel) {
        void tunnelPromise.then(t => {
            if (t.running && t.publicUrl && roomManager.getActiveRoom() === room) {
                roomManager.setServerEndpoint(serverPort, t.publicUrl);
                const updated = roomManager.getSnapshot(room);
                if (updated.publicUrl) onTunnelReady?.(t, updated.publicUrl, updated.token);
            }
        });
    }

    return { snapshot, hostSecret: room.hostSecret, tunnel };
}

export function shutdownCinemaServer() {
    roomManager.closeActiveRoom();
    stopCloudflareTunnel();
    if (server) {
        try { server.close(); } catch { /* ignore */ }
        server = null;
        serverPort = 0;
    }
}
