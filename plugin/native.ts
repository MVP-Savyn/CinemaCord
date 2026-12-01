import * as fs from "node:fs";
import * as path from "node:path";

import { ConnectSrc, CspPolicies, ImageAndMediaSrc } from "@main/csp";
import { app, BrowserView, BrowserWindow, dialog, IpcMainInvokeEvent, ipcMain, WebContentsView } from "electron";

import { setAllowHevcPassthrough } from "./nativeHlsPipeline";
import { getDataDir } from "./nativeUtils";

import {
    ensureCinemaHttpServer,
    getCinemaServerPort,
    hostStartStremioCinema,
    roomManager,
    shutdownCinemaServer,
    startCinemaTunnel,
    stopCinemaTunnel
} from "./nativeServer";
import {
    addCustomAddonUrl,
    browseCatalog,
    findStremioServiceExecutable,
    getInstalledAddons,
    getMetaDetail,
    getStreamsForMedia,
    getStremioLibrary,
    getStremioPlaybackInfo,
    getStremioServerUrl,
    getStremioStatus,
    loginStremioAccount,
    logoutStremioAccount,
    removeCustomAddonUrl,
    setStremioServerUrl,
    startStremioService,
    stopStremioServiceIfOwned,
    syncAddonsFromStremioAccount
} from "./nativeStremio";
import {
    getTunnelState,
    readCloudflareAuthState,
    setCloudflareTunnelConfigValues,
    startCloudflareLoginFlow
} from "./nativeTunnel";
import type { CinemaMediaInfo, LaunchPhase, LaunchTelemetry, MediaType, StreamShareMode, StremioPlaybackInfo, StremioStreamItem } from "./types";

const FrameAndMedia = [...ImageAndMediaSrc, "frame-src", "child-src"];
CspPolicies["*.trycloudflare.com"] = FrameAndMedia;
CspPolicies["https://*.trycloudflare.com"] = FrameAndMedia;
CspPolicies["http://127.0.0.1:*"] = FrameAndMedia;
CspPolicies["https://web.stremio.com"] = FrameAndMedia;
CspPolicies["https://app.strem.io"] = FrameAndMedia;
CspPolicies["https://v3-cinemeta.strem.io"] = ConnectSrc;
CspPolicies["https://api.strem.io"] = ConnectSrc;
CspPolicies["*.metahub.space"] = ImageAndMediaSrc;
CspPolicies["images.metahub.space"] = ImageAndMediaSrc;
CspPolicies["live.metahub.space"] = ImageAndMediaSrc;
CspPolicies["m.media-amazon.com"] = ImageAndMediaSrc;
CspPolicies["*.media-amazon.com"] = ImageAndMediaSrc;
CspPolicies["image.tmdb.org"] = ImageAndMediaSrc;
CspPolicies["*.strem.io"] = ImageAndMediaSrc;

function appendRuntimeLog(msg: string) {
    try {
        const logPath = path.join(getDataDir(), "addon-runtime.log");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] [native] ${msg}\n`, "utf8");
    } catch {}
}

app.once("before-quit", () => {
    destroyStremioView();
    shutdownCinemaServer();
    stopStremioServiceIfOwned();
});

type StremioBounds = { x: number; y: number; width: number; height: number; };

const LAUNCH_CANCELLED_ERR = "__CINEMACORD_CANCELLED__";
let stremioHostWin: BrowserWindow | null = null;
let stremioView: any = null;
let stremioViewIsModern = false;
let stremioViewAttached = false;
let stremioUrlLoaded = false;
let bridgeRegistered = false;
let lastHostName = "Host";
let lastEnsureTunnel = true;
let lastStreamMode: StreamShareMode = "tunnel";
let lastPlayKey = "";
let lastPlayAt = 0;
let bridgeSeq = 0;
let activeLaunchId = 0;
let activeLaunchStartedAt = 0;
let activeLaunchAbort: AbortController | null = null;
let telemetrySeq = 0;
let closingForStartedPlayback = false;
let pendingWebTitle = "";
let pendingTitleResolvers: Array<(title: string) => void> = [];
const cancelledLaunchIds = new Set<number>();
let stremioSessionCorsConfigured = false;

function ensureStremioSessionCorsBypass(stremioSes?: any) {
    if (stremioSessionCorsConfigured) return;
    try {
        if (!stremioSes?.webRequest) return;
        stremioSessionCorsConfigured = true;

        const reqMeta = new Map<number, { origin: string; reqHeaders: string; }>();
        const shouldInjectCors = (rawUrl: string): boolean => {
            try {
                const u = new URL(rawUrl);
                if (u.protocol !== "http:" && u.protocol !== "https:") return false;
                const h = u.hostname.toLowerCase();
                if (h === "web.stremio.com" || h === "app.strem.io") return false;
                return true;
            } catch {
                return false;
            }
        };
        const getHeaderCI = (headers: Record<string, string | string[]> | undefined, name: string): string => {
            if (!headers) return "";
            const target = name.toLowerCase();
            for (const [k, v] of Object.entries(headers)) {
                if (k.toLowerCase() === target) {
                    return Array.isArray(v) ? String(v[0] || "") : String(v || "");
                }
            }
            return "";
        };

        stremioSes.webRequest.onBeforeSendHeaders((details: any, callback: any) => {
            if (shouldInjectCors(details.url)) {
                if (reqMeta.size > 400) reqMeta.clear();
                reqMeta.set(details.id, {
                    origin: getHeaderCI(details.requestHeaders, "origin") || "https://web.stremio.com",
                    reqHeaders: getHeaderCI(details.requestHeaders, "access-control-request-headers")
                });
            }
            callback({ requestHeaders: details.requestHeaders });
        });

        stremioSes.webRequest.onHeadersReceived((details: any, callback: any) => {
            const meta = reqMeta.get(details.id);
            reqMeta.delete(details.id);
            if (!shouldInjectCors(details.url)) {
                callback({ responseHeaders: details.responseHeaders });
                return;
            }
            const headers: Record<string, string[]> = {};
            for (const [k, v] of Object.entries(details.responseHeaders || {})) {
                const low = k.toLowerCase();
                if (
                    low === "access-control-allow-origin" ||
                    low === "access-control-allow-methods" ||
                    low === "access-control-allow-headers" ||
                    low === "access-control-allow-credentials" ||
                    low === "access-control-allow-private-network" ||
                    low === "access-control-expose-headers"
                ) {
                    continue;
                }
                headers[k] = Array.isArray(v) ? v.map(String) : [String(v)];
            }
            headers["Access-Control-Allow-Origin"] = [meta?.origin || "https://web.stremio.com"];
            headers["Access-Control-Allow-Methods"] = ["GET, POST, PUT, DELETE, HEAD, OPTIONS"];
            headers["Access-Control-Allow-Headers"] = [meta?.reqHeaders || "*"];
            headers["Access-Control-Allow-Credentials"] = ["true"];
            headers["Access-Control-Allow-Private-Network"] = ["true"];
            headers["Access-Control-Expose-Headers"] = ["*"];

            if (details.method === "OPTIONS" && details.statusCode >= 400) {
                callback({
                    statusLine: "HTTP/1.1 204 No Content",
                    responseHeaders: headers
                });
                return;
            }
            callback({ responseHeaders: headers });
        });
    } catch {
        // ignore if Electron session webRequest is unavailable
    }
}
const bridgeEvents: Array<{ seq: number; kind: "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "stremio-playback-detected" | "addon-share"; data?: unknown; error?: string; }> = [];

export function pushBridgeEvent(ev: { kind: "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "stremio-playback-detected" | "addon-share"; data?: unknown; error?: string; }) {
    bridgeSeq += 1;
    const entry = { seq: bridgeSeq, ...ev };
    bridgeEvents.push(entry);
    if (bridgeEvents.length > 25) bridgeEvents.shift();

    for (const win of BrowserWindow.getAllWindows()) {
        if (win.isDestroyed()) continue;
        win.webContents.executeJavaScript(
            `window.dispatchEvent(new CustomEvent("cinemacord:bridge",{detail:${JSON.stringify(entry)}}));`
        ).catch(() => {});
    }
}

function makeIdleTelemetry(): LaunchTelemetry {
    return {
        active: false,
        seq: telemetrySeq,
        phase: "idle",
        phaseLabel: "",
        pct: 0,
        title: "",
        isTorrent: false,
        torrentStatus: "none",
        torrentHealthLabel: "",
        downloadSpeedBps: 0,
        uploadSpeedBps: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        peers: 0,
        unchoked: 0,
        queued: 0,
        seeds: 0,
        modeLabel: "Direct Play / Remux / RTX GPU",
        tunnelReady: false
    };
}

let currentTelemetry: LaunchTelemetry = makeIdleTelemetry();

function sanitizeMediaTitle(raw?: string): string {
    const cleaned = String(raw || "")
        .replace(/\s*[-–|·]\s*Stremio.*$/i, "")
        .replace(/^Stremio\s*[-–|·]\s*/i, "")
        .trim();
    if (!cleaned || /^(stremio(\s+web)?|freedom\s+to\s+stream|cinemacord|loading\.{0,3})$/i.test(cleaned)) {
        return "";
    }
    return cleaned;
}

function setTelemetryPhase(launchId: number, phase: LaunchPhase, pct: number, phaseLabel: string, extra: Partial<LaunchTelemetry> = {}) {
    if (launchId !== activeLaunchId || cancelledLaunchIds.has(launchId)) return;
    telemetrySeq += 1;
    currentTelemetry = {
        ...currentTelemetry,
        ...extra,
        seq: telemetrySeq,
        phase,
        pct: Math.max(currentTelemetry.pct, Math.min(100, Math.round(pct))),
        phaseLabel
    };
}

function extractTorrentFromPayload(payload: { sourceUrl: string; infoHash?: string; fileIdx?: number; }) {
    if (payload.infoHash && /^[a-f0-9]{40}$/i.test(payload.infoHash)) {
        return { infoHash: payload.infoHash.toLowerCase(), fileIdx: payload.fileIdx ?? 0 };
    }
    const localMatch = payload.sourceUrl.match(/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/([a-f0-9]{40})\/(\d+)/i);
    if (localMatch) {
        return { infoHash: localMatch[1].toLowerCase(), fileIdx: Number(localMatch[2]) };
    }
    const magnetMatch = payload.sourceUrl.match(/btih:([a-f0-9]{40})/i);
    if (magnetMatch) {
        return { infoHash: magnetMatch[1].toLowerCase(), fileIdx: payload.fileIdx ?? 0 };
    }
    return null;
}

function assertLaunchActive(launchId: number) {
    if (cancelledLaunchIds.has(launchId) || launchId !== activeLaunchId) {
        throw new Error(LAUNCH_CANCELLED_ERR);
    }
}

function getMainDiscordWindow(): BrowserWindow | null {
    if (stremioHostWin && !stremioHostWin.isDestroyed()) return stremioHostWin;
    const all = BrowserWindow.getAllWindows().filter(w => !w.isDestroyed());
    const discordWin = all.find(w => {
        try { return /^https:\/\/([a-z0-9-]+\.)?discord\.com\//i.test(w.webContents?.getURL?.() || ""); } catch { return false; }
    });
    const win = discordWin || BrowserWindow.getFocusedWindow() || all[0] || null;
    if (win) stremioHostWin = win;
    return win;
}

function applyBoundsToView(win: BrowserWindow, bounds: StremioBounds) {
    if (!stremioView) return;
    let zoom = 1;
    try { zoom = win.webContents.getZoomFactor?.() || 1; } catch {}
    const rect = {
        x: Math.max(0, Math.round(bounds.x * zoom)),
        y: Math.max(0, Math.round(bounds.y * zoom)),
        width: Math.max(100, Math.round(bounds.width * zoom)),
        height: Math.max(100, Math.round(bounds.height * zoom))
    };
    stremioView.setBounds(rect);
}

function detachStremioView() {
    if (!stremioView || !stremioHostWin || stremioHostWin.isDestroyed()) {
        stremioViewAttached = false;
        return;
    }
    try {
        if (stremioViewAttached) {
            if (stremioViewIsModern && stremioHostWin.contentView?.removeChildView) {
                stremioHostWin.contentView.removeChildView(stremioView);
            } else if (stremioHostWin.removeBrowserView) {
                stremioHostWin.removeBrowserView(stremioView);
            }
        }
    } catch {}
    stremioViewAttached = false;
}

function destroyStremioView() {
    detachStremioView();
    if (stremioView?.webContents && !stremioView.webContents.isDestroyed?.()) {
        try { stremioView.webContents.close?.(); } catch {}
        try { stremioView.webContents.destroy?.(); } catch {}
    }
    stremioView = null;
    stremioUrlLoaded = false;
}

async function startCinemaFromPayloadCore(
    hostName: string,
    payload: {
        sourceUrl: string;
        title?: string;
        logo?: string;
        poster?: string;
        mediaType?: MediaType;
        imdbId?: string;
        videoId?: string;
        infoHash?: string;
        fileIdx?: number;
        sources?: string[];
        filename?: string;
    },
    ensurePublicTunnel = true,
    launchId?: number,
    streamMode: StreamShareMode = lastStreamMode
) {
    const id = launchId ?? ++activeLaunchId;
    if (!launchId) {
        activeLaunchStartedAt = Date.now();
    }
    try { activeLaunchAbort?.abort(); } catch {}
    const ac = new AbortController();
    activeLaunchAbort = ac;

    const torrent = extractTorrentFromPayload(payload);
    const isLocalFile = Boolean(payload.sourceUrl && !/^https?:\/\//i.test(payload.sourceUrl) && !torrent);
    const mediaType: MediaType = payload.mediaType === "series" ? "series" : "movie";
    const metaId = payload.imdbId || "";
    const initialCleanTitle = sanitizeMediaTitle(payload.title);
    const metahubLogoFallback = metaId.startsWith("tt")
        ? `https://images.metahub.space/logo/medium/${encodeURIComponent(metaId)}/img`
        : undefined;
    const metahubPosterFallback = metaId.startsWith("tt")
        ? `https://images.metahub.space/poster/medium/${encodeURIComponent(metaId)}/img`
        : undefined;

    let title = initialCleanTitle || (torrent ? "Conectando torrent…" : isLocalFile ? path.basename(payload.sourceUrl) : "Stream directo");
    let subtitle: string | undefined;
    let logoUrl: string | undefined = payload.logo || metahubLogoFallback;
    let poster: string | undefined = payload.poster || metahubPosterFallback;
    let background: string | undefined;

    telemetrySeq += 1;
    currentTelemetry = {
        active: true,
        seq: telemetrySeq,
        phase: metaId.startsWith("tt") ? "resolving-meta" : (torrent ? "torrent-connecting" : "probing-media"),
        phaseLabel: metaId.startsWith("tt")
            ? "Obteniendo carátula y título desde Cinemeta…"
            : (torrent ? "Conectando con swarm P2P de Stremio…" : isLocalFile ? "Analizando archivo local…" : "Analizando stream y códecs…"),
        pct: 12,
        title,
        logoUrl,
        isTorrent: Boolean(torrent),
        infoHash: torrent?.infoHash,
        fileIdx: torrent?.fileIdx,
        torrentStatus: torrent ? "searching" : "direct",
        torrentHealthLabel: torrent ? "Buscando seeds en DHT/trackers…" : isLocalFile ? "Archivo local en disco" : "Stream HTTPS directo",
        downloadSpeedBps: 0,
        uploadSpeedBps: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        peers: 0,
        unchoked: 0,
        queued: 0,
        seeds: 0,
        modeLabel: isLocalFile ? "Archivo local (0% CPU / RTX)" : "Direct Play / Remux / RTX GPU",
        tunnelReady: Boolean(getTunnelState().running)
    };

    try {
        assertLaunchActive(id);
        if (metaId && metaId.startsWith("tt")) {
            try {
                const meta = await getMetaDetail(mediaType, metaId);
                assertLaunchActive(id);
                if (meta) {
                    poster = meta.poster || poster;
                    background = meta.background;
                    logoUrl = meta.logo || metahubLogoFallback || logoUrl;
                    const ep = payload.videoId ? meta.videos?.find(v => v.id === payload.videoId) : undefined;
                    title = ep ? `${meta.name} · S${ep.season ?? 1}E${ep.episode ?? 1}` : meta.name;
                    subtitle = ep?.title || meta.releaseInfo;
                }
            } catch (err) {
                if (err instanceof Error && err.message === LAUNCH_CANCELLED_ERR) throw err;
            }
        }

        assertLaunchActive(id);
        setTelemetryPhase(
            id,
            torrent ? "torrent-connecting" : "probing-media",
            torrent ? 24 : 38,
            torrent ? "Precalentando cabecera del torrent (0 -> 1.5 MB)…" : "Analizando formato y pistas (ffprobe rápido)…",
            { title, subtitle, logoUrl }
        );

        const res = await hostStartStremioCinema(
            hostName,
            {
                id: payload.videoId || metaId || "direct",
                type: mediaType,
                title,
                subtitle,
                poster,
                background,
                filename: payload.filename
            },
            {
                addonName: "Stremio",
                url: payload.sourceUrl,
                infoHash: payload.infoHash,
                fileIdx: payload.fileIdx,
                sources: payload.sources
            },
            ensurePublicTunnel,
            ac.signal,
            stage => {
                if (stage === "warming") {
                    setTelemetryPhase(id, torrent ? "torrent-connecting" : "probing-media", 28,
                        torrent ? "Descargando primeros KB del torrent y buscando seeds…" : "Conectando al stream…");
                } else {
                    setTelemetryPhase(id, "probing-media", 55, "Analizando códecs e inicializando sala Zero-CPU / RTX…");
                }
            },
            (_tunnel, publicShareUrl, token) => {
                appendRuntimeLog(`tunnel-ready publicUrl=${publicShareUrl} token=${token}`);
                pushBridgeEvent({ kind: "tunnel-ready", data: { publicUrl: publicShareUrl, title, token, poster, streamMode } });
            },
            streamMode
        );

        if (cancelledLaunchIds.has(id) || id !== activeLaunchId) {
            // Another (newer) playback launch owns the room now. Closing it here
            // would kill the new room and make viewers see "host ended the session".
            throw new Error(LAUNCH_CANCELLED_ERR);
        }

        const mode = res.snapshot.hls?.mode;
        const modeLabel = mode === "direct-play"
            ? "Direct Play (0% CPU)"
            : mode === "remux"
                ? "Remux Passthrough"
                : "RTX 1080p NVENC";
        setTelemetryPhase(id, "ready", 100, "Sala lista en tu llamada de voz", {
            active: false,
            title: res.snapshot.media?.title || title,
            logoUrl,
            modeLabel,
            tunnelReady: Boolean(res.snapshot.publicUrl || res.tunnel?.publicUrl)
        });
        return res;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === LAUNCH_CANCELLED_ERR) {
            currentTelemetry = { ...currentTelemetry, active: false, phase: "cancelled", phaseLabel: "Carga cancelada", pct: 0 };
        } else {
            telemetrySeq += 1;
            currentTelemetry = {
                ...currentTelemetry,
                active: false,
                seq: telemetrySeq,
                phase: "error",
                phaseLabel: "Error preparando stream",
                error: msg
            };
        }
        throw err;
    }
}

function cancelActiveLaunchSilently() {
    const activeRoom = roomManager.getActiveRoom();
    const alreadyStreaming = Boolean(activeRoom?.pipeline?.getSessionInfo()?.ready && !currentTelemetry.active);
    if (alreadyStreaming) {
        appendRuntimeLog("Stremio Web closed by user -> keeping active cinema room running");
        return;
    }
    if (activeLaunchId > 0) {
        cancelledLaunchIds.add(activeLaunchId);
    }
    try { activeLaunchAbort?.abort(); } catch {}
    activeLaunchAbort = null;
    lastPlayKey = "";
    pendingWebTitle = "";
    const resolvers = pendingTitleResolvers;
    pendingTitleResolvers = [];
    for (const r of resolvers) r("");
    roomManager.closeActiveRoom();
    stopCinemaTunnel();
    appendRuntimeLog("Stremio Web closed by user -> cancelled silently");
    telemetrySeq += 1;
    currentTelemetry = {
        ...currentTelemetry,
        active: false,
        seq: telemetrySeq,
        phase: "cancelled",
        phaseLabel: "",
        pct: 0
    };
}

function readWindowCleanTitle(): string {
    if (pendingWebTitle) return pendingWebTitle;
    try {
        if (externalStremioWin && !externalStremioWin.isDestroyed()) {
            const wc = externalStremioWin.webContents as unknown as { getTitle?: () => string; };
            return sanitizeMediaTitle(wc?.getTitle?.());
        }
    } catch {}
    return "";
}

async function waitForResolvedWebTitle(signal: AbortSignal, timeoutMs = 2500): Promise<string> {
    const existing = readWindowCleanTitle();
    if (existing) return existing;
    return new Promise(resolve => {
        if (signal.aborted) { resolve(""); return; }
        let done = false;
        const finish = (val: string) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            resolve(val);
        };
        const onAbort = () => finish("");
        signal.addEventListener("abort", onAbort, { once: true });
        pendingTitleResolvers.push(finish);
        const timer = setTimeout(() => finish(readWindowCleanTitle()), timeoutMs);
    });
}

function ensureBridgeIpcRegistered() {
    if (bridgeRegistered) return;
    bridgeRegistered = true;
    ipcMain.removeAllListeners("cinemacord:stremio-title");
    ipcMain.on("cinemacord:stremio-title", (_ev, payload: any) => {
        const clean = sanitizeMediaTitle(payload?.title);
        if (!clean) return;
        pendingWebTitle = clean;
        const resolvers = pendingTitleResolvers;
        pendingTitleResolvers = [];
        for (const r of resolvers) r(clean);

        if (currentTelemetry.active && /^(Conectando|Stream directo|CinemaCord)/i.test(currentTelemetry.title)) {
            currentTelemetry.title = clean;
        }
        const room = roomManager.getActiveRoom();
        if (room?.media && /^(Conectando|Stream directo|CinemaCord)/i.test(room.media.title)) {
            room.media.title = clean;
        }
    });

    ipcMain.removeAllListeners("cinemacord:stremio-play");
    ipcMain.on("cinemacord:stremio-play", async (_ev, payload: any) => {
        if (!payload || (!payload.sourceUrl && !payload.infoHash)) return;
        const sourceUrl = payload.sourceUrl || `http://127.0.0.1:11470/${String(payload.infoHash).toLowerCase()}/${payload.fileIdx ?? 0}`;
        const key = `${sourceUrl}|${payload.videoId || ""}`;
        const now = Date.now();
        if (key === lastPlayKey && now - lastPlayAt < 3000) return;
        lastPlayKey = key;
        lastPlayAt = now;

        const launchId = ++activeLaunchId;
        activeLaunchStartedAt = now;
        closingForStartedPlayback = false;
        const cleanInitial = sanitizeMediaTitle(payload.title) || readWindowCleanTitle();
        pendingWebTitle = cleanInitial;
        const metaId = typeof payload.imdbId === "string" ? payload.imdbId : "";
        const initialLogo = typeof payload.logo === "string" && payload.logo
            ? payload.logo
            : (metaId.startsWith("tt") ? `https://images.metahub.space/logo/medium/${encodeURIComponent(metaId)}/img` : "");
        const initialPoster = typeof payload.poster === "string" && payload.poster
            ? payload.poster
            : (metaId.startsWith("tt") ? `https://images.metahub.space/poster/medium/${encodeURIComponent(metaId)}/img` : "");

        pushBridgeEvent({
            kind: "starting",
            data: {
                title: cleanInitial || "",
                logoUrl: initialLogo,
                isTorrent: Boolean(payload.infoHash || /11470\/[a-f0-9]{40}/i.test(sourceUrl))
            }
        });
        try {
            const res = await startCinemaFromPayloadCore(lastHostName, {
                sourceUrl,
                title: cleanInitial || undefined,
                logo: initialLogo || undefined,
                poster: initialPoster || undefined,
                mediaType: payload.mediaType,
                imdbId: payload.imdbId,
                videoId: payload.videoId,
                infoHash: payload.infoHash,
                fileIdx: payload.fileIdx,
                sources: Array.isArray(payload.sources) ? payload.sources : undefined,
                filename: typeof payload.filename === "string" ? payload.filename : undefined
            }, lastEnsureTunnel, launchId, lastStreamMode);
            if (cancelledLaunchIds.has(launchId) || launchId !== activeLaunchId) return;

            // Ensure real web title finished loading before closing Stremio Web window
            if (/^(Conectando|Stream directo|CinemaCord)/i.test(res.snapshot.media?.title || "") && activeLaunchAbort) {
                const resolved = await waitForResolvedWebTitle(activeLaunchAbort.signal, 2500);
                if (resolved) {
                    const room = roomManager.getActiveRoom();
                    if (room?.media) room.media.title = resolved;
                    if (res.snapshot.media) res.snapshot.media.title = resolved;
                }
            }
            if (cancelledLaunchIds.has(launchId) || launchId !== activeLaunchId) return;

            if (externalStremioWin && !externalStremioWin.isDestroyed()) {
                closingForStartedPlayback = true;
                try { externalStremioWin.close(); } catch {}
                externalStremioWin = null;
            }
            appendRuntimeLog(`started room token=${res.snapshot.token} title="${res.snapshot.media?.title || ""}" publicUrl=${res.snapshot.publicUrl || "pending"}`);
            pushBridgeEvent({ kind: "started", data: res });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg !== LAUNCH_CANCELLED_ERR && !cancelledLaunchIds.has(launchId)) {
                pushBridgeEvent({ kind: "error", error: msg });
            }
        }
    });
}

export async function setRuntimeOptions(_: IpcMainInvokeEvent, opts: { allowHevcPassthrough?: boolean; streamMode?: StreamShareMode; }) {
    if (typeof opts?.allowHevcPassthrough === "boolean") {
        setAllowHevcPassthrough(opts.allowHevcPassthrough);
    }
    if (opts?.streamMode === "tunnel" || opts?.streamMode === "torrent-direct") {
        lastStreamMode = opts.streamMode;
    }
    return { ok: true };
}

export async function openStremioView(
    _: IpcMainInvokeEvent,
    hostName: string,
    bounds: StremioBounds,
    ensureService = true,
    ensurePublicTunnel = true,
    forceReload = false
) {
    lastHostName = hostName || "Host";
    lastEnsureTunnel = Boolean(ensurePublicTunnel);
    ensureBridgeIpcRegistered();

    if (ensureService) {
        await startStremioService().catch(() => {});
    }
    await ensureCinemaHttpServer();

    const win = getMainDiscordWindow();
    if (!win) {
        throw new Error("No se encontró la ventana principal de Discord.");
    }

    const preloadPath = (globalThis as { __CINEMACORD_PRELOAD_PATH__?: string; }).__CINEMACORD_PRELOAD_PATH__;
    const webPrefs = {
        preload: preloadPath || undefined,
        partition: "persist:cinemacord-stremio",
        contextIsolation: true,
        sandbox: false
    };

    if (!stremioView || stremioView.webContents?.isDestroyed?.()) {
        if (typeof WebContentsView === "function" && win.contentView?.addChildView) {
            stremioView = new WebContentsView({ webPreferences: webPrefs });
            stremioViewIsModern = true;
        } else if (typeof BrowserView === "function" && win.addBrowserView) {
            stremioView = new BrowserView({ webPreferences: webPrefs });
            stremioViewIsModern = false;
        } else {
            throw new Error("Electron WebContentsView/BrowserView no disponible.");
        }
        stremioUrlLoaded = false;
        ensureStremioSessionCorsBypass((stremioView.webContents as any)?.session);

        stremioView.webContents.setWindowOpenHandler(({ url }: { url: string; }) => {
            if (/^https:\/\//i.test(url)) {
                return {
                    action: "allow",
                    overrideBrowserWindowOptions: {
                        width: 600,
                        height: 700,
                        autoHideMenuBar: true,
                        backgroundColor: "#0e0b1a",
                        webPreferences: {
                            partition: "persist:cinemacord-stremio",
                            contextIsolation: true
                        }
                    }
                };
            }
            return { action: "deny" };
        });

        stremioView.webContents.on("before-input-event", (_e: unknown, input: { type?: string; key?: string; }) => {
            if (input?.type === "keyDown" && input?.key === "Escape") {
                detachStremioView();
                pushBridgeEvent({ kind: "escape" });
            }
        });
    }

    if (!stremioViewAttached) {
        if (stremioViewIsModern && win.contentView?.addChildView) {
            win.contentView.addChildView(stremioView);
        } else if (win.addBrowserView) {
            win.addBrowserView(stremioView);
        }
        stremioViewAttached = true;
    }

    applyBoundsToView(win, bounds);

    if (!stremioUrlLoaded || forceReload) {
        stremioUrlLoaded = true;
        void stremioView.webContents.loadURL("https://web.stremio.com/");
    }

    const stremio = await getStremioStatus();
    return { ok: true, seq: bridgeSeq, stremio, serviceInstalled: Boolean(findStremioServiceExecutable()) };
}

export async function updateStremioViewBounds(_: IpcMainInvokeEvent, bounds: StremioBounds | null) {
    const win = getMainDiscordWindow();
    if (!win || !stremioView) return { ok: false };
    if (!bounds) {
        detachStremioView();
        return { ok: true };
    }
    if (!stremioViewAttached) {
        if (stremioViewIsModern && win.contentView?.addChildView) {
            win.contentView.addChildView(stremioView);
        } else if (win.addBrowserView) {
            win.addBrowserView(stremioView);
        }
        stremioViewAttached = true;
    }
    applyBoundsToView(win, bounds);
    return { ok: true };
}

export async function hideStremioView(_: IpcMainInvokeEvent) {
    detachStremioView();
    return { ok: true };
}

export async function pollBridgeEvents(_: IpcMainInvokeEvent, afterSeq = 0) {
    return bridgeEvents.filter(e => e.seq > afterSeq);
}

export async function getLaunchTelemetry(_: IpcMainInvokeEvent): Promise<LaunchTelemetry> {
    if (!currentTelemetry.active) {
        return currentTelemetry;
    }

    const tunnel = getTunnelState();
    const room = roomManager.getActiveRoom();
    const snap = room ? roomManager.getSnapshot(room) : null;
    let next = {
        ...currentTelemetry,
        tunnelReady: Boolean(tunnel.running && tunnel.publicUrl)
    };

    if (snap?.hls) {
        const mode = snap.hls.mode;
        next.modeLabel = mode === "direct-play"
            ? "Direct Play (0% CPU)"
            : mode === "remux"
                ? "Remux Passthrough"
                : "RTX 1080p NVENC";
        if (tunnel.status === "starting" || (lastEnsureTunnel && !tunnel.running)) {
            next.phase = "starting-tunnel";
            next.phaseLabel = "Abriendo túnel Cloudflare P2P para amigos…";
            next.pct = Math.max(next.pct, 86);
        } else {
            next.phase = "preparing-pipeline";
            next.phaseLabel = `Inicializando reproducción (${next.modeLabel})…`;
            next.pct = Math.max(next.pct, 76);
        }
    }

    if (next.isTorrent && next.infoHash) {
        try {
            const resp = await fetch(`${getStremioServerUrl()}/${next.infoHash}/stats.json`, {
                signal: AbortSignal.timeout(700)
            });
            if (resp.ok) {
                const stats = await resp.json() as {
                    name?: string;
                    peers?: number;
                    unchoked?: number;
                    queued?: number;
                    downloaded?: number;
                    downloadSpeed?: number;
                    wires?: Array<{ isSeeder?: boolean; upSpeed?: number; }>;
                    files?: Array<{ length?: number; }>;
                } | null;
                if (stats) {
                    const peers = Number(stats.peers || 0);
                    const unchoked = Number(stats.unchoked || 0);
                    const queued = Number(stats.queued || 0);
                    const dlSpeed = Math.max(0, Number(stats.downloadSpeed || 0));
                    const wires = Array.isArray(stats.wires) ? stats.wires : [];
                    const ulSpeed = wires.reduce((acc, w) => acc + Math.max(0, Number(w?.upSpeed || 0)), 0);
                    const seeds = wires.filter(w => Boolean(w?.isSeeder)).length;
                    const downloaded = Math.max(0, Number(stats.downloaded || 0));
                    const files = Array.isArray(stats.files) ? stats.files : [];
                    const targetFile = files[next.fileIdx ?? 0] || files[0];
                    const totalBytes = Math.max(0, Number(targetFile?.length || 0));

                    if ((next.title === "Conectando torrent…" || next.title === "Stream directo") && typeof stats.name === "string" && stats.name.trim()) {
                        next.title = stats.name.trim();
                    }

                    const elapsedMs = Date.now() - activeLaunchStartedAt;
                    let torrentStatus: LaunchTelemetry["torrentStatus"] = "searching";
                    let torrentHealthLabel = "Buscando seeds en DHT/trackers…";

                    if (dlSpeed > 25_000 || (downloaded > 512_000 && (unchoked > 0 || peers > 0))) {
                        torrentStatus = "downloading";
                        torrentHealthLabel = seeds > 0
                            ? `Torrent activo · ${seeds} seeds`
                            : "Torrent activo · Descargando buffer";
                    } else if (peers > 0 || unchoked > 0 || queued > 0) {
                        torrentStatus = "searching";
                        torrentHealthLabel = `Conectando con peers (${peers} conectados${seeds > 0 ? `, ${seeds} seeds` : ""})`;
                    } else if (elapsedMs > 7000) {
                        torrentStatus = "stalled";
                        torrentHealthLabel = "Sin seeds todavía (0 peers activos — puede estar caído)";
                    }

                    const headerProgress = Math.min(1, downloaded / (6 * 1024 * 1024));
                    const dynamicPct = downloaded > 0
                        ? Math.round(28 + headerProgress * 44)
                        : (peers > 0 ? Math.min(34, 24 + Math.min(10, peers)) : Math.min(26, 14 + Math.floor(elapsedMs / 1000)));

                    next = {
                        ...next,
                        peers,
                        unchoked,
                        queued,
                        seeds,
                        downloadSpeedBps: dlSpeed,
                        uploadSpeedBps: ulSpeed,
                        downloadedBytes: downloaded,
                        totalBytes,
                        torrentStatus,
                        torrentHealthLabel,
                        pct: Math.max(next.pct, Math.min(94, dynamicPct))
                    };

                    if (!room && downloaded > 2 * 1024 * 1024 && next.phase === "torrent-connecting") {
                        next.phase = "probing-media";
                        next.phaseLabel = "Analizando pistas y preparando reproducción…";
                    }
                }
            }
        } catch {}
    } else if (!room) {
        const elapsedSec = (Date.now() - activeLaunchStartedAt) / 1000;
        next.pct = Math.max(next.pct, Math.min(72, Math.round(20 + elapsedSec * 12)));
    }

    currentTelemetry = next;
    return currentTelemetry;
}

export async function cancelLaunch(_: IpcMainInvokeEvent) {
    if (activeLaunchId > 0) {
        cancelledLaunchIds.add(activeLaunchId);
    }
    try { activeLaunchAbort?.abort(); } catch {}
    activeLaunchAbort = null;
    lastPlayKey = "";
    roomManager.closeActiveRoom();
    telemetrySeq += 1;
    currentTelemetry = {
        ...currentTelemetry,
        active: false,
        seq: telemetrySeq,
        phase: "cancelled",
        phaseLabel: "Carga cancelada por el usuario",
        pct: 0
    };
    return { ok: true };
}

export async function initCinema(_: IpcMainInvokeEvent, stremioServerUrl?: string, autoStartService = false) {
    if (stremioServerUrl) {
        setStremioServerUrl(stremioServerUrl);
    }
    if (autoStartService) {
        await startStremioService().catch(() => {});
    }
    const { port } = await ensureCinemaHttpServer();
    const stremio = await getStremioStatus();
    const tunnel = getTunnelState();
    const active = roomManager.getActiveRoom();
    return {
        port,
        stremio,
        serviceInstalled: Boolean(findStremioServiceExecutable()),
        tunnel,
        activeRoom: active ? roomManager.getSnapshot(active) : null,
        hostSecret: (active && !active.isMirror) ? active.hostSecret : null
    };
}

export async function ensureStremioService(_: IpcMainInvokeEvent) {
    const res = await startStremioService();
    const stremio = await getStremioStatus();
    return { ...res, stremio };
}

export async function stopOwnedStremioService(_: IpcMainInvokeEvent) {
    const res = stopStremioServiceIfOwned();
    const stremio = await getStremioStatus();
    return { ...res, stremio };
}

export async function getCinemaServerPortIpc(_: IpcMainInvokeEvent): Promise<{ port: number }> {
    return { port: getCinemaServerPort() };
}

export async function getStatus(_: IpcMainInvokeEvent) {
    const stremio = await getStremioStatus();
    const tunnel = getTunnelState();
    const active = roomManager.getActiveRoom();
    return {
        stremio,
        tunnel,
        activeRoom: active ? roomManager.getSnapshot(active) : null,
        hostSecret: (active && !active.isMirror) ? active.hostSecret : null
    };
}

export async function stremioLogin(_: IpcMainInvokeEvent, email: string, password: string) {
    return loginStremioAccount(email, password);
}

export async function stremioLogout(_: IpcMainInvokeEvent) {
    logoutStremioAccount();
    return { ok: true };
}

export async function stremioSyncAddons(_: IpcMainInvokeEvent) {
    return syncAddonsFromStremioAccount();
}

export async function stremioGetAddons(_: IpcMainInvokeEvent) {
    return getInstalledAddons();
}

export async function stremioAddAddon(_: IpcMainInvokeEvent, manifestUrl: string) {
    return addCustomAddonUrl(manifestUrl);
}

export async function stremioRemoveAddon(_: IpcMainInvokeEvent, transportUrl: string) {
    removeCustomAddonUrl(transportUrl);
    return { ok: true };
}

export async function stremioBrowse(_: IpcMainInvokeEvent, type: MediaType, query?: string, catalogId?: string, genre?: string) {
    return browseCatalog(type, query, catalogId, genre);
}

export async function stremioLibrary(_: IpcMainInvokeEvent) {
    return getStremioLibrary();
}

export async function stremioGetStreams(_: IpcMainInvokeEvent, type: MediaType, id: string) {
    return getStreamsForMedia(type, id);
}

export async function stremioMeta(_: IpcMainInvokeEvent, type: MediaType, id: string) {
    return getMetaDetail(type, id);
}

export async function stremioStreams(_: IpcMainInvokeEvent, type: MediaType, id: string) {
    return getStreamsForMedia(type, id);
}

export async function startTunnel(_: IpcMainInvokeEvent) {
    return startCinemaTunnel();
}

export async function stopTunnel(_: IpcMainInvokeEvent) {
    stopCinemaTunnel();
    return getTunnelState();
}

export async function startCloudflareLogin(_: IpcMainInvokeEvent) {
    return startCloudflareLoginFlow();
}

export async function getCloudflareAuthState(_: IpcMainInvokeEvent) {
    return readCloudflareAuthState();
}

export async function setCloudflareTunnelConfig(_: IpcMainInvokeEvent, name: string, hostname: string) {
    setCloudflareTunnelConfigValues(name, hostname);
    return { ok: true };
}

export async function startCinemaSession(
    _: IpcMainInvokeEvent,
    hostName: string,
    media: Omit<CinemaMediaInfo, "sourceUrl"> & { logo?: string; },
    stream: StremioStreamItem,
    ensurePublicTunnel = true
) {
    const id = ++activeLaunchId;
    activeLaunchStartedAt = Date.now();
    try { activeLaunchAbort?.abort(); } catch {}
    const ac = new AbortController();
    activeLaunchAbort = ac;

    const isTorrent = Boolean(stream.infoHash || (stream.url && /11470\/[a-f0-9]{40}/i.test(stream.url)));
    const infoHashMatch = stream.infoHash?.toLowerCase() || stream.url?.match(/([a-f0-9]{40})\/(\d+)/i)?.[1]?.toLowerCase();
    const metaId = String(media.id || "").split(":")[0];
    const logoUrl = media.logo || (metaId.startsWith("tt") ? `https://images.metahub.space/logo/medium/${encodeURIComponent(metaId)}/img` : undefined);

    telemetrySeq += 1;
    currentTelemetry = {
        active: true,
        seq: telemetrySeq,
        phase: isTorrent ? "torrent-connecting" : "probing-media",
        phaseLabel: isTorrent ? "Conectando swarm P2P del torrent…" : "Analizando stream y códecs…",
        pct: 18,
        title: sanitizeMediaTitle(media.title) || "CinemaCord",
        subtitle: media.subtitle,
        logoUrl,
        isTorrent,
        infoHash: infoHashMatch,
        fileIdx: stream.fileIdx ?? 0,
        torrentStatus: isTorrent ? "searching" : "direct",
        torrentHealthLabel: isTorrent ? "Buscando seeds en DHT/trackers…" : "Stream HTTPS directo",
        downloadSpeedBps: 0,
        uploadSpeedBps: 0,
        downloadedBytes: 0,
        totalBytes: Number(stream.behaviorHints?.videoSize || 0),
        peers: 0,
        unchoked: 0,
        queued: 0,
        seeds: 0,
        modeLabel: "Direct Play / Remux / RTX GPU",
        tunnelReady: Boolean(getTunnelState().running)
    };

    try {
        const res = await hostStartStremioCinema(
            hostName,
            media,
            stream,
            ensurePublicTunnel,
            ac.signal,
            stage => {
                if (stage === "warming") {
                    setTelemetryPhase(id, isTorrent ? "torrent-connecting" : "probing-media", 30,
                        isTorrent ? "Descargando cabecera del torrent…" : "Conectando al stream…");
                } else {
                    setTelemetryPhase(id, "probing-media", 58, "Analizando códecs e inicializando sala Zero-CPU / RTX…");
                }
            },
            (_tunnel, publicShareUrl, token) => {
                appendRuntimeLog(`tunnel-ready publicUrl=${publicShareUrl} token=${token}`);
                pushBridgeEvent({ kind: "tunnel-ready", data: { publicUrl: publicShareUrl, title: media.title, token } });
            }
        );

        if (cancelledLaunchIds.has(id) || id !== activeLaunchId) {
            // Keep the newer launch's room alive (see startCinemaFromPayloadCore).
            throw new Error(LAUNCH_CANCELLED_ERR);
        }

        const mode = res.snapshot.hls?.mode;
        const modeLabel = mode === "direct-play"
            ? "Direct Play (0% CPU)"
            : mode === "remux"
                ? "Remux Passthrough"
                : "RTX 1080p NVENC";
        setTelemetryPhase(id, "ready", 100, "Sala lista", {
            active: false,
            modeLabel,
            tunnelReady: Boolean(res.snapshot.publicUrl || res.tunnel?.publicUrl)
        });
        return res;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === LAUNCH_CANCELLED_ERR) {
            currentTelemetry = { ...currentTelemetry, active: false, phase: "cancelled", phaseLabel: "Carga cancelada", pct: 0 };
        } else {
            telemetrySeq += 1;
            currentTelemetry = {
                ...currentTelemetry,
                active: false,
                seq: telemetrySeq,
                phase: "error",
                phaseLabel: "Error preparando stream",
                error: msg
            };
        }
        throw err;
    }
}

let externalStremioWin: BrowserWindow | null = null;

export async function openExternalStremioWindow(
    _: IpcMainInvokeEvent,
    hostName: string,
    ensurePublicTunnel = true,
    streamMode?: StreamShareMode
) {
    lastHostName = hostName || "Host";
    lastEnsureTunnel = Boolean(ensurePublicTunnel);
    if (streamMode === "tunnel" || streamMode === "torrent-direct") {
        lastStreamMode = streamMode;
    }
    ensureBridgeIpcRegistered();
    appendRuntimeLog(`openExternalStremioWindow host=${lastHostName} tunnel=${lastEnsureTunnel} mode=${lastStreamMode}`);
    await startStremioService().catch(() => {});
    await ensureCinemaHttpServer();
    if (lastEnsureTunnel) {
        void startCinemaTunnel().catch(() => {});
    }

    if (externalStremioWin && !externalStremioWin.isDestroyed()) {
        const w = externalStremioWin as unknown as { isMinimized?: () => boolean; restore?: () => void; focus?: () => void; };
        if (w.isMinimized?.()) w.restore?.();
        w.focus?.();
        return { ok: true };
    }

    closingForStartedPlayback = false;
    const preloadPath = (globalThis as { __CINEMACORD_PRELOAD_PATH__?: string; }).__CINEMACORD_PRELOAD_PATH__;
    const iconFile = process.platform === "win32" ? "cinemacord.ico" : "cinemacord.png";
    const iconPath = [
        path.join(__dirname, iconFile),
        path.join(__dirname, "cinemacord.png"),
        path.join(process.cwd(), "installer", "assets", iconFile),
        path.join(process.cwd(), "installer", "assets", "cinemacord.png")
    ].find(p => fs.existsSync(p));
    externalStremioWin = new BrowserWindow({
        width: 1180,
        height: 760,
        minWidth: 880,
        minHeight: 560,
        backgroundColor: "#0e0b1a",
        autoHideMenuBar: true,
        icon: iconPath,
        title: "Stremio · CinemaCord",
        webPreferences: {
            preload: preloadPath || undefined,
            partition: "persist:cinemacord-stremio",
            contextIsolation: true,
            sandbox: false
        }
    });
    ensureStremioSessionCorsBypass((externalStremioWin.webContents as any)?.session);
    externalStremioWin.on("closed", () => {
        externalStremioWin = null;
        if (closingForStartedPlayback) {
            closingForStartedPlayback = false;
            return;
        }
        // User manually closed Stremio Web -> cancel everything silently with zero prompts
        cancelActiveLaunchSilently();
        // Notify plugin to clear loading state if no stream was started yet
        if (activeLaunchId > 0 && !cancelledLaunchIds.has(activeLaunchId)) {
            pushBridgeEvent({ kind: "cancel" });
        }
    });
    void externalStremioWin.loadURL("https://web.stremio.com/");
    return { ok: true };
}

const LOCAL_VIDEO_EXTENSIONS = new Set([
    ".mkv", ".mp4", ".webm", ".mov", ".avi", ".m4v", ".ts", ".m2ts", ".flv", ".wmv", ".ogv"
]);

function normalizeLocalPathInput(raw?: string): string | null {
    const trimmed = String(raw || "").trim().replace(/^["']|["']$/g, "");
    if (!trimmed || /^https?:\/\//i.test(trimmed) || /^magnet:/i.test(trimmed)) {
        return null;
    }
    if (/^file:\/\//i.test(trimmed)) {
        try {
            const url = new URL(trimmed);
            let p = decodeURIComponent(url.pathname || "");
            if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
            return path.normalize(p);
        } catch {
            return null;
        }
    }
    if (/^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("/")) {
        return path.normalize(trimmed);
    }
    return null;
}

export function parseLocalMediaFilename(filePath: string): {
    cleanTitle: string;
    mediaType: MediaType;
    season?: number;
    episode?: number;
    year?: string;
} {
    const stem = path.basename(filePath, path.extname(filePath));
    const seMatch = stem.match(/\bS(\d{1,2})E(\d{1,3})\b/i) || stem.match(/\b(\d{1,2})x(\d{1,3})\b/i);
    const season = seMatch ? Number(seMatch[1]) : undefined;
    const episode = seMatch ? Number(seMatch[2]) : undefined;
    const yearMatch = stem.match(/\b(19\d{2}|20\d{2})\b/);
    const year = yearMatch ? yearMatch[1] : undefined;

    let namePart = seMatch && seMatch.index !== undefined ? stem.slice(0, seMatch.index) : stem;
    if (yearMatch && yearMatch.index !== undefined && (!seMatch || yearMatch.index < seMatch.index!)) {
        namePart = namePart.slice(0, yearMatch.index);
    }
    const cleanTitle = namePart
        .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
        .replace(/[._]+/g, " ")
        .replace(/\b(2160p|1080p|720p|480p|4k|uhd|hdr10?|dv|dovi|bluray|bdrip|brrip|web-?dl|webrip|hdrip|remux|x264|x265|h\.?264|h\.?265|hevc|av1|aac|ac3|eac3|dts|truehd|atmos|10bit|dual|latino|castellano|sub|eng|spa|multi)\b.*$/i, "")
        .replace(/[-–]+$/, "")
        .replace(/\s+/g, " ")
        .trim() || stem;

    return {
        cleanTitle,
        mediaType: season && episode ? "series" : "movie",
        season,
        episode,
        year
    };
}

async function resolveLocalMediaMeta(filePath: string) {
    const parsed = parseLocalMediaFilename(filePath);
    let imdbId: string | undefined;
    let videoId: string | undefined;
    let poster: string | undefined;
    const epTag = parsed.season && parsed.episode
        ? ` · S${String(parsed.season).padStart(2, "0")}E${String(parsed.episode).padStart(2, "0")}`
        : "";
    let title = `${parsed.cleanTitle}${epTag}`;

    try {
        const items = await Promise.race([
            browseCatalog(parsed.mediaType, parsed.cleanTitle),
            new Promise<never[]>((_, reject) => setTimeout(() => reject(new Error("timeout")), 2200))
        ]);
        const hit = items.find(i => i.id?.startsWith("tt")) || items[0];
        if (hit) {
            imdbId = hit.id?.startsWith("tt") ? hit.id : undefined;
            poster = hit.poster;
            if (hit.name) title = `${hit.name}${epTag}`;
            if (imdbId && parsed.season && parsed.episode) {
                videoId = `${imdbId}:${parsed.season}:${parsed.episode}`;
            }
        }
    } catch {}

    return { ...parsed, title, imdbId, videoId, poster };
}

async function launchLocalFileCore(hostName: string, rawPath: string, ensurePublicTunnel = true) {
    const filePath = normalizeLocalPathInput(rawPath) || path.normalize(String(rawPath || "").trim());
    if (!filePath || !fs.existsSync(filePath)) {
        throw new Error(`No se encontró el archivo local: ${rawPath}`);
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
        throw new Error("La ruta seleccionada no corresponde a un archivo.");
    }
    const ext = path.extname(filePath).toLowerCase();
    if (ext && !LOCAL_VIDEO_EXTENSIONS.has(ext)) {
        throw new Error(`Formato no compatible (${ext}). Usa MKV, MP4, WebM, MOV, AVI, M4V o TS.`);
    }

    lastStreamMode = "tunnel";
    const meta = await resolveLocalMediaMeta(filePath);
    return startCinemaFromPayloadCore(
        hostName,
        {
            sourceUrl: filePath,
            title: meta.title,
            poster: meta.poster,
            mediaType: meta.mediaType,
            imdbId: meta.imdbId,
            videoId: meta.videoId,
            filename: path.basename(filePath)
        },
        ensurePublicTunnel,
        undefined,
        "tunnel"
    );
}

export async function pickLocalMediaFile(_: IpcMainInvokeEvent): Promise<{ filePath: string; filename: string; } | null> {
    const win = getMainDiscordWindow();
    const res = await dialog.showOpenDialog(win ?? undefined, {
        title: "Elegir vídeo local para compartir en llamada",
        properties: ["openFile"],
        filters: [
            {
                name: "Vídeos compatibles",
                extensions: ["mkv", "mp4", "webm", "mov", "avi", "m4v", "ts", "m2ts", "flv", "wmv", "ogv"]
            },
            { name: "Todos los archivos", extensions: ["*"] }
        ]
    });
    if (res.canceled || !res.filePaths?.length) return null;
    const filePath = res.filePaths[0];
    return { filePath, filename: path.basename(filePath) };
}

export async function startCinemaFromLocalFile(
    _: IpcMainInvokeEvent,
    hostName: string,
    filePath: string,
    ensurePublicTunnel = true
) {
    return launchLocalFileCore(hostName, filePath, ensurePublicTunnel);
}

export async function startCinemaFromUrl(
    _: IpcMainInvokeEvent,
    hostName: string,
    payload: {
        sourceUrl: string;
        title?: string;
        mediaType?: MediaType;
        imdbId?: string;
        videoId?: string;
        infoHash?: string;
        fileIdx?: number;
    },
    ensurePublicTunnel = true,
    streamMode?: StreamShareMode
) {
    const localPath = normalizeLocalPathInput(payload.sourceUrl);
    if (localPath) {
        return launchLocalFileCore(hostName, localPath, ensurePublicTunnel);
    }
    if (streamMode === "tunnel" || streamMode === "torrent-direct") {
        lastStreamMode = streamMode;
    }
    return startCinemaFromPayloadCore(hostName, payload, ensurePublicTunnel, undefined, lastStreamMode);
}

export async function joinTorrentDirectRoom(
    _: IpcMainInvokeEvent,
    viewerName: string,
    roomUrl: string
) {
    await ensureCinemaHttpServer();

    // No tragamos el error: si Stremio Service no arranca, fallamos temprano con
    // un mensaje claro en vez de dejar que resolveStreamPlaybackUrl / warmTorrentStream
    // lancen un críptico "TypeError: fetch failed" contra 127.0.0.1:11470.
    const stremio = await startStremioService();
    if (!stremio.ok) {
        throw new Error(
            `No se pudo iniciar Stremio Service: ${stremio.error || "error desconocido"}. ` +
            "Instala Stremio Service y asegúrate de que está ejecutándose antes de usar Torrent Directo."
        );
    }

    const snapshot = await roomManager.startViewerMirror(viewerName, roomUrl);
    appendRuntimeLog(`joinTorrentDirectRoom localToken=${snapshot.token} title="${snapshot.media?.title || ""}"`);
    return { snapshot };
}

export async function closeViewerMirror(_: IpcMainInvokeEvent) {
    roomManager.closeViewerMirrorIfAny();
    return { ok: true };
}

export async function fetchPosterImage(_: IpcMainInvokeEvent, posterUrl?: string): Promise<{ base64: string; mime: string; filename: string; } | null> {
    if (!posterUrl || !/^https?:\/\//i.test(posterUrl)) return null;
    try {
        const res = await fetch(posterUrl, {
            signal: AbortSignal.timeout(7000),
            headers: { "User-Agent": "CinemaCord/1.0" }
        });
        if (!res.ok) return null;
        const mime = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
        if (!mime.startsWith("image/")) return null;
        const ab = await res.arrayBuffer();
        if (!ab.byteLength || ab.byteLength > 8 * 1024 * 1024) return null;
        const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
        return {
            base64: Buffer.from(ab).toString("base64"),
            mime,
            filename: `poster.${ext}`
        };
    } catch {
        return null;
    }
}

export async function closeCinemaSession(_: IpcMainInvokeEvent) {
    destroyStremioView();
    if (externalStremioWin && !externalStremioWin.isDestroyed()) {
        try { externalStremioWin.close(); } catch {}
        externalStremioWin = null;
    }
    try { activeLaunchAbort?.abort(); } catch {}
    roomManager.closeActiveRoom();
    stopStremioServiceIfOwned();
    stopStremioPlaybackPolling();
    return { ok: true };
}

/* ============================================================================
 * Stremio Playback Detection (Auto-detect play in native Stremio app)
 * Polls /playback endpoint and emits "stremio-playback-detected" bridge event
 * ==========================================================================*/

let stremioPlaybackPollTimer: NodeJS.Timeout | null = null;
let lastDetectedPlaybackKey: string | null = null;
const STREMIO_PLAYBACK_POLL_INTERVAL_MS = 4000; // 4 seconds

function generatePlaybackKey(info: StremioPlaybackInfo): string {
    const parts = [
        info.title || "",
        info.type || "",
        info.imdbId || "",
        info.tmdbId || "",
        String(info.season ?? ""),
        String(info.episode ?? ""),
        String(info.fileIdx ?? ""),
        info.infoHash || ""
    ];
    return parts.filter(Boolean).join("|");
}

async function pollStremioPlaybackOnce(): Promise<void> {
    try {
        console.log("[CinemaCord] Polling Stremio playback...");
        const info = await getStremioPlaybackInfo();
        console.log("[CinemaCord] Stremio playback info:", info);
        if (!info) {
            // No playback - reset last detected key so we can detect next play
            lastDetectedPlaybackKey = null;
            return;
        }

        const key = generatePlaybackKey(info);
        if (key === lastDetectedPlaybackKey) return; // Already notified for this playback

        lastDetectedPlaybackKey = key;

        // Emit bridge event for plugin to show toast
        pushBridgeEvent({
            kind: "stremio-playback-detected",
            data: {
                title: info.title,
                type: info.type,
                imdbId: info.imdbId,
                tmdbId: info.tmdbId,
                season: info.season,
                episode: info.episode,
                fileIdx: info.fileIdx,
                infoHash: info.infoHash,
                progress: info.progress,
                timestamp: info.timestamp
            }
        });
    } catch (err) {
        console.warn("[CinemaCord] Stremio playback poll error:", err);
    }
}

function startStremioPlaybackPolling(): void {
    if (stremioPlaybackPollTimer) return; // Already running
    lastDetectedPlaybackKey = null;
    stremioPlaybackPollTimer = setInterval(pollStremioPlaybackOnce, STREMIO_PLAYBACK_POLL_INTERVAL_MS);
    // Run once immediately
    pollStremioPlaybackOnce();
}

function stopStremioPlaybackPolling(): void {
    if (stremioPlaybackPollTimer) {
        clearInterval(stremioPlaybackPollTimer);
        stremioPlaybackPollTimer = null;
    }
    lastDetectedPlaybackKey = null;
}

export async function startStremioPlaybackDetection(_: IpcMainInvokeEvent): Promise<{ ok: boolean }> {
    console.log("[CinemaCord] Starting Stremio playback detection polling");
    startStremioPlaybackPolling();
    return { ok: true };
}

export async function stopStremioPlaybackDetection(_: IpcMainInvokeEvent): Promise<{ ok: boolean }> {
    console.log("[CinemaCord] Stopping Stremio playback detection polling");
    stopStremioPlaybackPolling();
    return { ok: true };
}

export async function getStremioPlaybackStatus(_: IpcMainInvokeEvent): Promise<StremioPlaybackInfo | null> {
    return getStremioPlaybackInfo();
}
