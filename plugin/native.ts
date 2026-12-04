import * as fs from "node:fs";
import * as path from "node:path";

import { ConnectSrc, CspPolicies, ImageAndMediaSrc } from "@main/csp";
import { app, BrowserView, BrowserWindow, dialog, IpcMainInvokeEvent, ipcMain, WebContentsView } from "electron";

import { daemonRequest, ensureDaemonStarted, getDaemonHandleSync, getDataDir, stopDaemon } from "./daemonClient";
import type {
    CinemaMediaInfo,
    CinemaRoomSnapshot,
    CloudflareAuthState,
    LaunchTelemetry,
    MediaType,
    NextEpisodeInfo,
    StreamShareMode,
    StremioAddonManifest,
    StremioCatalogItem,
    StremioMetaDetail,
    StremioServerStatus,
    StremioStreamItem,
    TunnelState
} from "./types";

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
CspPolicies["cdn.discordapp.com"] = ImageAndMediaSrc;
CspPolicies["https://cdn.discordapp.com"] = ImageAndMediaSrc;

let currentNamedCspHost: string | null = null;
function syncNamedTunnelCsp(publicUrl?: string | null) {
    if (!publicUrl || /\.trycloudflare\.com\b/i.test(publicUrl)) return;
    try {
        const parsed = new URL(publicUrl);
        const host = `${parsed.protocol}//${parsed.host}`;
        if (currentNamedCspHost && currentNamedCspHost !== host) {
            delete CspPolicies[currentNamedCspHost];
        }
        CspPolicies[host] = FrameAndMedia;
        currentNamedCspHost = host;
    } catch {}
}

type PersistedPrefs = {
    volumePercent?: number;
    streamMode?: StreamShareMode;
};

function getPrefsFilePath(): string {
    return path.join(getDataDir(), "cinemacord-prefs.json");
}

function readPersistedPrefs(): PersistedPrefs {
    try {
        const parsed = JSON.parse(fs.readFileSync(getPrefsFilePath(), "utf8"));
        if (!parsed || typeof parsed !== "object") return {};
        const out: PersistedPrefs = {};
        const vp = Number((parsed as any).volumePercent);
        if (Number.isFinite(vp) && vp >= 0 && vp <= 100) out.volumePercent = Math.round(vp);
        if ((parsed as any).streamMode === "tunnel" || (parsed as any).streamMode === "torrent-direct") {
            out.streamMode = (parsed as any).streamMode;
        }
        return out;
    } catch {
        return {};
    }
}

function writePersistedPrefs(patch: Partial<PersistedPrefs>) {
    try {
        const cur = readPersistedPrefs();
        const next: PersistedPrefs = { ...cur };
        if (typeof patch.volumePercent === "number" && Number.isFinite(patch.volumePercent)) {
            next.volumePercent = Math.max(0, Math.min(100, Math.round(patch.volumePercent)));
        }
        if (patch.streamMode === "tunnel" || patch.streamMode === "torrent-direct") {
            next.streamMode = patch.streamMode;
        }
        const fp = getPrefsFilePath();
        fs.mkdirSync(path.dirname(fp), { recursive: true });
        fs.writeFileSync(fp, JSON.stringify(next, null, 2), "utf8");
    } catch {}
}

function appendRuntimeLog(msg: string) {
    try {
        const logPath = path.join(getDataDir(), "addon-runtime.log");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] [native] ${msg}\n`, "utf8");
    } catch {}
}

app.once("before-quit", () => {
    closePipPopoutSilent();
    destroyStremioView();
    if (externalStremioWin && !externalStremioWin.isDestroyed()) {
        try { externalStremioWin.close(); } catch {}
    }
    stopDaemon();
});

type StremioBounds = { x: number; y: number; width: number; height: number; };
type BridgeEventKind = "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "pip-popout-closed" | "pip-presence" | "pip-hud" | "pip-volume" | "rpc-join";

const LAUNCH_CANCELLED_ERR = "__CINEMACORD_CANCELLED__";
let stremioHostWin: BrowserWindow | null = null;
let stremioView: any = null;
let stremioViewIsModern = false;
let stremioViewAttached = false;
let stremioUrlLoaded = false;
let externalStremioWin: BrowserWindow | null = null;
let bridgeRegistered = false;
let lastHostName = "Host";
let lastEnsureTunnel = true;
let lastStreamMode: StreamShareMode = "tunnel";
let lastPlayKey = "";
let lastPlayAt = 0;
let bridgeSeq = 0;
let activeLaunchId = 0;
let activeLaunchAbort: AbortController | null = null;
let closingForStartedPlayback = false;
let pendingWebTitle = "";
let pendingTitleResolvers: Array<(title: string) => void> = [];
let stremioSessionCorsConfigured = false;
const cancelledLaunchIds = new Set<number>();
const bridgeEvents: Array<{ seq: number; kind: BridgeEventKind; data?: unknown; error?: string; }> = [];

function pushBridgeEvent(ev: { kind: BridgeEventKind; data?: unknown; error?: string; }) {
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

function extractTorrentFromPayload(payload: { sourceUrl?: string; infoHash?: string; fileIdx?: number; }) {
    if (payload.infoHash && /^[a-f0-9]{40}$/i.test(payload.infoHash)) {
        return { infoHash: payload.infoHash.toLowerCase(), fileIdx: payload.fileIdx };
    }
    const src = String(payload.sourceUrl || "");
    const localMatch = src.match(/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/([a-f0-9]{40})\/(\d+)/i);
    if (localMatch) return { infoHash: localMatch[1].toLowerCase(), fileIdx: Number(localMatch[2]) };
    const magnetMatch = src.match(/btih:([a-f0-9]{40})/i);
    if (magnetMatch) return { infoHash: magnetMatch[1].toLowerCase(), fileIdx: payload.fileIdx };
    return null;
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
                return h !== "web.stremio.com" && h !== "app.strem.io";
            } catch {
                return false;
            }
        };
        const getHeaderCI = (headers: Record<string, string | string[]> | undefined, name: string): string => {
            if (!headers) return "";
            const target = name.toLowerCase();
            for (const [k, v] of Object.entries(headers)) {
                if (k.toLowerCase() === target) return Array.isArray(v) ? String(v[0] || "") : String(v || "");
            }
            return "";
        };

        stremioSes.webRequest.onBeforeRequest((details: any, callback: any) => {
            try {
                const rawUrl = String(details.url || "");
                const method = String(details.method || "GET").toUpperCase();
                if (/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\//i.test(rawUrl)) {
                    const isSettings = /^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/settings(?:\/?(?:\?.*)?)?$/i.test(rawUrl);
                    const dh = getDaemonHandleSync();
                    if (isSettings && dh?.mediaPort) {
                        callback({ redirectURL: `http://127.0.0.1:${dh.mediaPort}/compat/stremio/settings` });
                        return;
                    }
                    const isHlsV2 = /^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/hlsv2\//i.test(rawUrl);
                    const isDirectMedia = (method === "GET" || method === "HEAD")
                        && /^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/[a-f0-9]{40}\/\d+(?:\/?(?:\?.*)?)?$/i.test(rawUrl);
                    if (isHlsV2 || isDirectMedia) {
                        callback({ cancel: true });
                        return;
                    }
                }
            } catch {}
            callback({ cancel: false });
        });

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
                if (low.startsWith("access-control-")) continue;
                headers[k] = Array.isArray(v) ? v.map(String) : [String(v)];
            }
            headers["Access-Control-Allow-Origin"] = [meta?.origin || "https://web.stremio.com"];
            headers["Access-Control-Allow-Methods"] = ["GET, POST, PUT, DELETE, HEAD, OPTIONS"];
            headers["Access-Control-Allow-Headers"] = [meta?.reqHeaders || "*"];
            headers["Access-Control-Allow-Credentials"] = ["true"];
            headers["Access-Control-Allow-Private-Network"] = ["true"];
            headers["Access-Control-Expose-Headers"] = ["*"];
            if (details.method === "OPTIONS" && details.statusCode >= 400) {
                callback({ statusLine: "HTTP/1.1 204 No Content", responseHeaders: headers });
                return;
            }
            callback({ responseHeaders: headers });
        });
    } catch {}
}

function applyBoundsToView(win: BrowserWindow, bounds: StremioBounds) {
    if (!stremioView) return;
    let zoom = 1;
    try { zoom = win.webContents.getZoomFactor?.() || 1; } catch {}
    stremioView.setBounds({
        x: Math.max(0, Math.round(bounds.x * zoom)),
        y: Math.max(0, Math.round(bounds.y * zoom)),
        width: Math.max(100, Math.round(bounds.width * zoom)),
        height: Math.max(100, Math.round(bounds.height * zoom))
    });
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

async function waitForResolvedWebTitle(signal: AbortSignal, timeoutMs = 2000): Promise<string> {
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

async function startCinemaViaDaemon(
    hostName: string,
    payload: {
        sourceUrl?: string;
        title?: string;
        subtitle?: string;
        logo?: string;
        poster?: string;
        background?: string;
        mediaType?: MediaType;
        imdbId?: string;
        videoId?: string;
        infoHash?: string;
        fileIdx?: number;
        sources?: string[];
        filename?: string;
        localNextPath?: string;
        localSeason?: number;
        localEpisode?: number;
    },
    ensurePublicTunnel = true,
    launchId?: number,
    streamMode: StreamShareMode = lastStreamMode
): Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }> {
    const id = launchId ?? ++activeLaunchId;
    try { activeLaunchAbort?.abort(); } catch {}
    const ac = new AbortController();
    activeLaunchAbort = ac;

    const torrent = extractTorrentFromPayload(payload);
    const mediaType: MediaType = payload.mediaType === "series" ? "series" : "movie";
    const metaId = payload.imdbId || "";
    let title = sanitizeMediaTitle(payload.title)
        || (torrent ? "Conectando torrent…" : payload.sourceUrl ? path.basename(payload.sourceUrl) : "Stream directo");
    let subtitle = payload.subtitle;
    let logo = payload.logo || (metaId.startsWith("tt") ? `https://images.metahub.space/logo/medium/${encodeURIComponent(metaId)}/img` : undefined);
    let poster = payload.poster || (metaId.startsWith("tt") ? `https://images.metahub.space/poster/medium/${encodeURIComponent(metaId)}/img` : undefined);
    let background = payload.background;
    let nextEpisode: NextEpisodeInfo | undefined;

    if (metaId.startsWith("tt")) {
        try {
            const meta = await daemonRequest<StremioMetaDetail | null>("/control/stremio/meta", {
                body: { type: mediaType, id: metaId },
                timeoutMs: 3500,
                signal: ac.signal
            });
            if (meta) {
                poster = meta.poster || poster;
                background = meta.background || background;
                logo = meta.logo || logo;
                const ep = payload.videoId ? meta.videos?.find(v => v.id === payload.videoId) : undefined;
                title = ep ? `${meta.name} · S${ep.season ?? 1}E${ep.episode ?? 1}` : meta.name;
                subtitle = ep?.title || meta.releaseInfo || subtitle;
                pushBridgeEvent({
                    kind: "starting",
                    data: {
                        title,
                        logoUrl: logo || "",
                        backgroundUrl: background || "",
                        isTorrent: Boolean(torrent)
                    }
                });

                if (mediaType === "series" && ep && Array.isArray(meta.videos) && meta.videos.length > 1) {
                    const nowMs = Date.now();
                    const ordered = meta.videos
                        .filter(v => {
                            const s = Number(v.season ?? 0);
                            const e = Number(v.episode ?? 0);
                            if (s <= 0 || e <= 0) return false;
                            if (v.released) {
                                const relMs = Date.parse(v.released);
                                if (Number.isFinite(relMs) && relMs > nowMs + 86_400_000) return false;
                            }
                            return true;
                        })
                        .sort((a, b) => ((a.season ?? 0) - (b.season ?? 0)) || ((a.episode ?? 0) - (b.episode ?? 0)));
                    const curIdx = ordered.findIndex(v => v.id === ep.id);
                    const nxt = curIdx >= 0 ? ordered[curIdx + 1] : undefined;
                    if (nxt && typeof nxt.season === "number" && typeof nxt.episode === "number") {
                        nextEpisode = {
                            id: nxt.id,
                            imdbId: metaId,
                            seriesName: meta.name,
                            season: nxt.season,
                            episode: nxt.episode,
                            label: `S${nxt.season}E${nxt.episode}`,
                            title: nxt.title || undefined,
                            stremioUrl: `https://web.stremio.com/#/detail/series/${encodeURIComponent(metaId)}/${encodeURIComponent(nxt.id)}`,
                            localPath: payload.localNextPath
                        };
                    }
                }
            }
        } catch {}
    }

    if (!nextEpisode && mediaType === "series" && payload.localNextPath && payload.localSeason && payload.localEpisode) {
        nextEpisode = {
            id: `local:s${payload.localSeason}e${payload.localEpisode}`,
            imdbId: metaId || undefined,
            seriesName: title.split(" · ")[0] || title,
            season: payload.localSeason,
            episode: payload.localEpisode,
            label: `S${payload.localSeason}E${payload.localEpisode}`,
            localPath: payload.localNextPath
        };
    }

    if (cancelledLaunchIds.has(id) || id !== activeLaunchId) {
        throw new Error(LAUNCH_CANCELLED_ERR);
    }

    const res = await daemonRequest<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>("/control/launch/start", {
        body: {
            hostName: hostName || "Host",
            ensurePublicTunnel,
            streamMode,
            media: {
                id: payload.videoId || metaId || "direct",
                type: mediaType,
                title,
                subtitle,
                poster,
                background,
                logo,
                sourceUrl: torrent ? "" : (payload.sourceUrl || ""),
                filename: payload.filename,
                nextEpisode
            },
            stream: {
                addonName: torrent ? "Rust BT" : "CinemaCord",
                url: torrent ? undefined : payload.sourceUrl,
                infoHash: torrent?.infoHash,
                fileIdx: torrent?.fileIdx,
                sources: payload.sources
            }
        },
        timeoutMs: 90_000,
        signal: ac.signal
    });

    if (cancelledLaunchIds.has(id) || id !== activeLaunchId) {
        throw new Error(LAUNCH_CANCELLED_ERR);
    }

    syncNamedTunnelCsp(res.tunnel?.publicUrl || res.snapshot?.publicUrl);

    // If public tunnel wasn't ready within initial 2.5s window, watch once and emit tunnel-ready
    if (ensurePublicTunnel && !res.snapshot.publicUrl) {
        const roomTok = res.snapshot.token;
        const roomTitle = res.snapshot.media?.title || title;
        const roomPoster = res.snapshot.media?.poster || poster;
        void (async () => {
            for (let i = 0; i < 12; i++) {
                await new Promise(r => setTimeout(r, 2000));
                if (cancelledLaunchIds.has(id) || id !== activeLaunchId) return;
                try {
                    const st = await daemonRequest<{ tunnel: TunnelState; room: CinemaRoomSnapshot | null; }>("/control/status", { timeoutMs: 4000 });
                    if (st.room?.token === roomTok && st.room.publicUrl) {
                        syncNamedTunnelCsp(st.room.publicUrl);
                        pushBridgeEvent({
                            kind: "tunnel-ready",
                            data: { publicUrl: st.room.publicUrl, title: roomTitle, token: roomTok, poster: roomPoster, streamMode }
                        });
                        return;
                    }
                } catch { return; }
            }
        })();
    }

    return res;
}

function cancelActiveLaunchSilently() {
    if (activeLaunchId > 0) cancelledLaunchIds.add(activeLaunchId);
    try { activeLaunchAbort?.abort(); } catch {}
    activeLaunchAbort = null;
    lastPlayKey = "";
    pendingWebTitle = "";
    const resolvers = pendingTitleResolvers;
    pendingTitleResolvers = [];
    for (const r of resolvers) r("");

    void (async () => {
        try {
            const st = await daemonRequest<{ room: CinemaRoomSnapshot | null; }>("/control/status", { timeoutMs: 2500 });
            if (st?.room?.hls?.ready) {
                appendRuntimeLog("Stremio Web closed by user -> keeping active cinema room running");
                return;
            }
            await daemonRequest("/control/launch/cancel", { method: "POST", timeoutMs: 2500 });
            await daemonRequest("/control/session/close", { method: "POST", timeoutMs: 2500 });
        } catch {}
        pushBridgeEvent({ kind: "cancel" });
    })();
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
    });

    ipcMain.removeAllListeners("cinemacord:stremio-play");
    ipcMain.on("cinemacord:stremio-play", async (_ev, payload: any) => {
        if (!payload || (!payload.sourceUrl && !payload.infoHash)) return;
        const sourceUrl = payload.sourceUrl || `torrent://${String(payload.infoHash).toLowerCase()}/${payload.fileIdx ?? 0}`;
        const key = `${sourceUrl}|${payload.videoId || ""}`;
        const now = Date.now();
        if (key === lastPlayKey && now - lastPlayAt < 3000) return;
        lastPlayKey = key;
        lastPlayAt = now;

        const launchId = ++activeLaunchId;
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
        const initialBackground = typeof payload.background === "string" && payload.background
            ? payload.background
            : (metaId.startsWith("tt") ? `https://images.metahub.space/background/medium/${encodeURIComponent(metaId)}/img` : "");

        // Immediately close the Stremio window and focus Discord so the user never sees
        // Stremio's "Streaming server is not available." screen and instead watches the title load inside Discord!
        if (externalStremioWin && !externalStremioWin.isDestroyed()) {
            closingForStartedPlayback = true;
            try { externalStremioWin.close(); } catch {}
            externalStremioWin = null;
        }
        const mainWin = getMainDiscordWindow();
        if (mainWin && !mainWin.isDestroyed()) {
            try {
                const mw = mainWin as unknown as { isMinimized?: () => boolean; restore?: () => void; show?: () => void; focus?: () => void; };
                if (mw.isMinimized?.()) mw.restore?.();
                mw.show?.();
                mw.focus?.();
            } catch {}
        }

        pushBridgeEvent({
            kind: "starting",
            data: {
                title: cleanInitial || "",
                logoUrl: initialLogo,
                backgroundUrl: initialBackground,
                isTorrent: Boolean(payload.infoHash || /11470\/[a-f0-9]{40}|torrent:\/\//i.test(sourceUrl))
            }
        });

        try {
            const res = await startCinemaViaDaemon(lastHostName, {
                sourceUrl,
                title: cleanInitial || undefined,
                logo: initialLogo || undefined,
                poster: initialPoster || undefined,
                background: initialBackground || undefined,
                mediaType: payload.mediaType,
                imdbId: payload.imdbId,
                videoId: payload.videoId,
                infoHash: payload.infoHash,
                fileIdx: payload.fileIdx,
                sources: Array.isArray(payload.sources) ? payload.sources : undefined,
                filename: typeof payload.filename === "string" ? payload.filename : undefined
            }, lastEnsureTunnel, launchId, lastStreamMode);

            if (cancelledLaunchIds.has(launchId) || launchId !== activeLaunchId) return;

            if (/^(Conectando|Stream directo|CinemaCord)/i.test(res.snapshot.media?.title || "") && activeLaunchAbort) {
                const resolved = await waitForResolvedWebTitle(activeLaunchAbort.signal, 800);
                if (resolved && res.snapshot.media) res.snapshot.media.title = resolved;
            }
            if (cancelledLaunchIds.has(launchId) || launchId !== activeLaunchId) return;

            appendRuntimeLog(`started rust room token=${res.snapshot.token} title="${res.snapshot.media?.title || ""}" publicUrl=${res.snapshot.publicUrl || "pending"}`);
            pushBridgeEvent({ kind: "started", data: res });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg !== LAUNCH_CANCELLED_ERR && !cancelledLaunchIds.has(launchId)) {
                pushBridgeEvent({ kind: "error", error: msg });
            }
        }
    });
}

/* ============================================================================
 * Exported Vencord Native IPC Methods (100% compatible with plugin/index.tsx)
 * ==========================================================================*/

export async function setRuntimeOptions(
    _: IpcMainInvokeEvent,
    opts: {
        allowHevcPassthrough?: boolean;
        streamMode?: StreamShareMode;
        languagePriority1?: string;
        languagePriority2?: string;
        subtitlePriority1?: string;
        subtitlePriority2?: string;
        enableP2pSwarm?: boolean;
        savedVolumePercent?: number;
    }
) {
    if (opts?.streamMode === "tunnel" || opts?.streamMode === "torrent-direct") {
        lastStreamMode = "tunnel";
    }
    if (typeof opts?.savedVolumePercent === "number" && Number.isFinite(opts.savedVolumePercent)) {
        writePersistedPrefs({ volumePercent: opts.savedVolumePercent });
    }
    await daemonRequest("/control/options", {
        body: {
            allowHevcPassthrough: opts?.allowHevcPassthrough,
            languagePriority1: opts?.languagePriority1 || opts?.subtitlePriority1,
            languagePriority2: opts?.languagePriority2 || opts?.subtitlePriority2,
            enableP2pSwarm: opts?.enableP2pSwarm
        },
        timeoutMs: 5000
    }).catch(() => {});
    return { ok: true };
}

export async function openStremioView(
    _: IpcMainInvokeEvent,
    hostName: string,
    bounds: StremioBounds,
    _ensureService = true,
    ensurePublicTunnel = true,
    forceReload = false
) {
    lastHostName = hostName || "Host";
    lastEnsureTunnel = Boolean(ensurePublicTunnel);
    ensureBridgeIpcRegistered();
    await ensureDaemonStarted();

    const win = getMainDiscordWindow();
    if (!win) throw new Error("No se encontró la ventana principal de Discord.");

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
                        webPreferences: { partition: "persist:cinemacord-stremio", contextIsolation: true }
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
        if (stremioViewIsModern && win.contentView?.addChildView) win.contentView.addChildView(stremioView);
        else if (win.addBrowserView) win.addBrowserView(stremioView);
        stremioViewAttached = true;
    }

    applyBoundsToView(win, bounds);
    if (!stremioUrlLoaded || forceReload) {
        stremioUrlLoaded = true;
        void stremioView.webContents.loadURL("https://web.stremio.com/");
    }

    const stremio = await daemonRequest<StremioServerStatus>("/control/stremio/status", { timeoutMs: 5000 });
    return { ok: true, seq: bridgeSeq, stremio, serviceInstalled: true };
}

export async function updateStremioViewBounds(_: IpcMainInvokeEvent, bounds: StremioBounds | null) {
    const win = getMainDiscordWindow();
    if (!win || !stremioView) return { ok: false };
    if (!bounds) { detachStremioView(); return { ok: true }; }
    if (!stremioViewAttached) {
        if (stremioViewIsModern && win.contentView?.addChildView) win.contentView.addChildView(stremioView);
        else if (win.addBrowserView) win.addBrowserView(stremioView);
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
    if (!getDaemonHandleSync()) {
        return {
            active: false, seq: 0, phase: "idle", phaseLabel: "", pct: 0, title: "",
            isTorrent: false, torrentStatus: "none", torrentHealthLabel: "",
            downloadSpeedBps: 0, uploadSpeedBps: 0, downloadedBytes: 0, totalBytes: 0,
            peers: 0, unchoked: 0, queued: 0, seeds: 0, modeLabel: "Rust BT · RAM HLS", tunnelReady: false
        };
    }
    return daemonRequest<LaunchTelemetry>("/control/telemetry", { timeoutMs: 4000 });
}

export async function cancelLaunch(_: IpcMainInvokeEvent) {
    if (activeLaunchId > 0) cancelledLaunchIds.add(activeLaunchId);
    try { activeLaunchAbort?.abort(); } catch {}
    activeLaunchAbort = null;
    lastPlayKey = "";
    await daemonRequest("/control/launch/cancel", { method: "POST", timeoutMs: 3000 }).catch(() => {});
    await daemonRequest("/control/session/close", { method: "POST", timeoutMs: 3000 }).catch(() => {});
    return { ok: true };
}

export async function initCinema(_: IpcMainInvokeEvent, stremioServerUrl?: string, _autoStartService = false) {
    const h = await ensureDaemonStarted();
    if (stremioServerUrl) {
        await daemonRequest("/control/options", { body: { stremioServerUrl }, timeoutMs: 4000 }).catch(() => {});
    }
    const persisted = readPersistedPrefs();
    lastStreamMode = "tunnel";
    const st = await daemonRequest<{
        stremio: StremioServerStatus;
        tunnel: TunnelState;
        room: CinemaRoomSnapshot | null;
        hostSecret: string | null;
    }>("/control/status", { timeoutMs: 6000 });
    return {
        port: h.mediaPort,
        stremio: st.stremio,
        serviceInstalled: true,
        tunnel: st.tunnel,
        activeRoom: st.room,
        hostSecret: (st.room && !st.room.isMirror) ? st.hostSecret : null,
        savedVolumePercent: typeof persisted.volumePercent === "number" ? persisted.volumePercent : 50,
        savedStreamMode: "tunnel" as StreamShareMode
    };
}

export async function ensureStremioService(_: IpcMainInvokeEvent) {
    const stremio = await daemonRequest<StremioServerStatus>("/control/stremio/status", { timeoutMs: 5000 });
    return { ok: true, alreadyRunning: true, managed: true, stremio };
}

export async function stopOwnedStremioService(_: IpcMainInvokeEvent) {
    const stremio = await daemonRequest<StremioServerStatus>("/control/stremio/status", { timeoutMs: 5000 });
    return { stopped: false, stremio };
}

export async function getStatus(_: IpcMainInvokeEvent) {
    const st = await daemonRequest<{
        stremio: StremioServerStatus;
        tunnel: TunnelState;
        room: CinemaRoomSnapshot | null;
        hostSecret: string | null;
    }>("/control/status", { timeoutMs: 5000 });
    return {
        stremio: st.stremio,
        tunnel: st.tunnel,
        activeRoom: st.room,
        hostSecret: (st.room && !st.room.isMirror) ? st.hostSecret : null
    };
}

export async function stremioLogin(_: IpcMainInvokeEvent, email: string, password: string) {
    return daemonRequest("/control/stremio/login", { body: { email, password }, timeoutMs: 12_000 });
}

export async function stremioLogout(_: IpcMainInvokeEvent) {
    return daemonRequest("/control/stremio/logout", { method: "POST", timeoutMs: 5000 });
}

export async function stremioSyncAddons(_: IpcMainInvokeEvent) {
    return daemonRequest<StremioAddonManifest[]>("/control/stremio/sync-addons", { method: "POST", timeoutMs: 12_000 });
}

export async function stremioGetAddons(_: IpcMainInvokeEvent) {
    return daemonRequest<StremioAddonManifest[]>("/control/stremio/addons", { timeoutMs: 8000 });
}

export async function stremioAddAddon(_: IpcMainInvokeEvent, manifestUrl: string) {
    return daemonRequest("/control/stremio/addons", { body: { manifestUrl }, timeoutMs: 12_000 });
}

export async function stremioRemoveAddon(_: IpcMainInvokeEvent, transportUrl: string) {
    return daemonRequest("/control/stremio/addons/remove", { body: { transportUrl }, timeoutMs: 5000 });
}

export async function stremioBrowse(_: IpcMainInvokeEvent, type: MediaType, query?: string, catalogId?: string, genre?: string) {
    return daemonRequest<StremioCatalogItem[]>("/control/stremio/browse", {
        body: { type, query, catalogId, genre },
        timeoutMs: 12_000
    });
}

export async function stremioLibrary(_: IpcMainInvokeEvent) {
    return daemonRequest<StremioCatalogItem[]>("/control/stremio/library", { timeoutMs: 10_000 });
}

export async function stremioMeta(_: IpcMainInvokeEvent, type: MediaType, id: string) {
    return daemonRequest<StremioMetaDetail | null>("/control/stremio/meta", { body: { type, id }, timeoutMs: 10_000 });
}

export async function stremioStreams(_: IpcMainInvokeEvent, type: MediaType, id: string) {
    return daemonRequest<StremioStreamItem[]>("/control/stremio/streams", { body: { type, id }, timeoutMs: 12_000 });
}

export async function startTunnel(_: IpcMainInvokeEvent) {
    const st = await daemonRequest<TunnelState>("/control/tunnel/start", { method: "POST", timeoutMs: 30_000 });
    syncNamedTunnelCsp(st.publicUrl);
    return st;
}

export async function stopTunnel(_: IpcMainInvokeEvent) {
    if (currentNamedCspHost) {
        delete CspPolicies[currentNamedCspHost];
        currentNamedCspHost = null;
    }
    return daemonRequest<TunnelState>("/control/tunnel/stop", { method: "POST", timeoutMs: 8000 });
}

export async function startCloudflareLogin(_: IpcMainInvokeEvent) {
    return daemonRequest("/control/tunnel/login", { method: "POST", timeoutMs: 15_000 });
}

export async function getCloudflareAuthState(_: IpcMainInvokeEvent) {
    return daemonRequest<CloudflareAuthState>("/control/tunnel/auth-state", { timeoutMs: 6000 });
}

export async function getStremioServiceInstallInfo(_: IpcMainInvokeEvent) {
    return {
        installed: true,
        running: true,
        platform: process.platform,
        shellLabel: "Motor BitTorrent Rust integrado (librqbit)",
        command: "",
        releasesUrl: ""
    };
}

export async function setCloudflareTunnelConfig(_: IpcMainInvokeEvent, name: string, hostname: string) {
    return daemonRequest("/control/tunnel/config", { body: { name, hostname }, timeoutMs: 5000 });
}

export async function startCinemaSession(
    _: IpcMainInvokeEvent,
    hostName: string,
    media: Omit<CinemaMediaInfo, "sourceUrl"> & { logo?: string; },
    stream: StremioStreamItem,
    ensurePublicTunnel = true
) {
    return startCinemaViaDaemon(hostName, {
        sourceUrl: stream.url,
        title: media.title,
        subtitle: media.subtitle,
        logo: media.logo,
        poster: media.poster,
        background: media.background,
        mediaType: media.type,
        imdbId: media.id?.split(":")[0],
        videoId: media.id,
        infoHash: stream.infoHash,
        fileIdx: stream.fileIdx,
        sources: stream.sources,
        filename: media.filename || stream.behaviorHints?.filename
    }, ensurePublicTunnel);
}

export async function openExternalStremioWindow(
    _: IpcMainInvokeEvent,
    hostName: string,
    ensurePublicTunnel = true,
    _streamMode?: StreamShareMode,
    targetUrl?: string
) {
    lastHostName = hostName || "Host";
    lastEnsureTunnel = Boolean(ensurePublicTunnel);
    lastStreamMode = "tunnel";
    ensureBridgeIpcRegistered();
    const desiredUrl = (typeof targetUrl === "string" && /^https:\/\/(?:web\.stremio\.com|app\.strem\.io)\//i.test(targetUrl))
        ? targetUrl
        : "https://web.stremio.com/";
    appendRuntimeLog(`openExternalStremioWindow host=${lastHostName} tunnel=${lastEnsureTunnel} url=${desiredUrl}`);
    await ensureDaemonStarted();
    if (lastEnsureTunnel) {
        void daemonRequest<TunnelState>("/control/tunnel/start", { method: "POST", timeoutMs: 30_000 })
            .then(t => syncNamedTunnelCsp(t.publicUrl))
            .catch(() => {});
    }

    if (externalStremioWin && !externalStremioWin.isDestroyed()) {
        const w = externalStremioWin as unknown as { isMinimized?: () => boolean; restore?: () => void; focus?: () => void; loadURL?: (u: string) => Promise<void>; };
        if (w.isMinimized?.()) w.restore?.();
        w.focus?.();
        if (targetUrl && desiredUrl !== "https://web.stremio.com/") {
            void w.loadURL?.(desiredUrl);
        }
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
        cancelActiveLaunchSilently();
    });
    void externalStremioWin.loadURL(desiredUrl);
    return { ok: true };
}

const LOCAL_VIDEO_EXTENSIONS = new Set([
    ".mkv", ".mp4", ".webm", ".mov", ".avi", ".m4v", ".ts", ".m2ts", ".flv", ".wmv", ".ogv"
]);

function normalizeLocalPathInput(raw?: string): string | null {
    const trimmed = String(raw || "").trim().replace(/^["']|["']$/g, "");
    if (!trimmed || /^https?:\/\//i.test(trimmed) || /^magnet:/i.test(trimmed)) return null;
    if (/^file:\/\//i.test(trimmed)) {
        try {
            const url = new URL(trimmed);
            let p = decodeURIComponent(url.pathname || "");
            if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
            return path.normalize(p);
        } catch { return null; }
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

    return { cleanTitle, mediaType: season && episode ? "series" : "movie", season, episode, year };
}

async function launchLocalFileCore(hostName: string, rawPath: string, ensurePublicTunnel = true) {
    const filePath = normalizeLocalPathInput(rawPath) || path.normalize(String(rawPath || "").trim());
    if (!filePath || !fs.existsSync(filePath)) throw new Error(`No se encontró el archivo local: ${rawPath}`);
    if (!fs.statSync(filePath).isFile()) throw new Error("La ruta seleccionada no corresponde a un archivo.");
    const ext = path.extname(filePath).toLowerCase();
    if (ext && !LOCAL_VIDEO_EXTENSIONS.has(ext)) {
        throw new Error(`Formato no compatible (${ext}). Usa MKV, MP4, WebM, MOV, AVI, M4V o TS.`);
    }

    const parsed = parseLocalMediaFilename(filePath);
    let imdbId: string | undefined;
    let videoId: string | undefined;
    let poster: string | undefined;
    const epTag = parsed.season && parsed.episode
        ? ` · S${String(parsed.season).padStart(2, "0")}E${String(parsed.episode).padStart(2, "0")}`
        : "";
    let title = `${parsed.cleanTitle}${epTag}`;

    try {
        const items = await daemonRequest<StremioCatalogItem[]>("/control/stremio/browse", {
            body: { type: parsed.mediaType, query: parsed.cleanTitle },
            timeoutMs: 2500
        });
        const hit = items.find(i => i.id?.startsWith("tt")) || items[0];
        if (hit) {
            imdbId = hit.id?.startsWith("tt") ? hit.id : undefined;
            poster = hit.poster;
            if (hit.name) title = `${hit.name}${epTag}`;
            if (imdbId && parsed.season && parsed.episode) videoId = `${imdbId}:${parsed.season}:${parsed.episode}`;
        }
    } catch {}

    // If playing a local series episode, scan the same folder for SxxE(yy+1) or S(xx+1)E01
    let localNextPath: string | undefined;
    let localNextSeason: number | undefined;
    let localNextEpisode: number | undefined;
    if (parsed.mediaType === "series" && parsed.season && parsed.episode) {
        try {
            const dir = path.dirname(filePath);
            const entries = fs.readdirSync(dir);
            const wantPairs: Array<[number, number]> = [
                [parsed.season, parsed.episode + 1],
                [parsed.season + 1, 1]
            ];
            for (const [ws, we] of wantPairs) {
                const hitFile = entries.find(name => {
                    const full = path.join(dir, name);
                    if (full.toLowerCase() === filePath.toLowerCase()) return false;
                    if (!LOCAL_VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase())) return false;
                    const p2 = parseLocalMediaFilename(full);
                    return p2.season === ws && p2.episode === we;
                });
                if (hitFile) {
                    localNextPath = path.join(dir, hitFile);
                    localNextSeason = ws;
                    localNextEpisode = we;
                    break;
                }
            }
        } catch {}
    }

    return startCinemaViaDaemon(hostName, {
        sourceUrl: filePath,
        title,
        poster,
        mediaType: parsed.mediaType,
        imdbId,
        videoId,
        filename: path.basename(filePath),
        localNextPath,
        localSeason: localNextSeason,
        localEpisode: localNextEpisode
    }, ensurePublicTunnel, undefined, "tunnel");
}

export async function pickLocalMediaFile(_: IpcMainInvokeEvent): Promise<{ filePath: string; filename: string; } | null> {
    const win = getMainDiscordWindow();
    const res = await dialog.showOpenDialog(win ?? undefined, {
        title: "Elegir vídeo local para compartir en llamada",
        properties: ["openFile"],
        filters: [
            { name: "Vídeos compatibles", extensions: ["mkv", "mp4", "webm", "mov", "avi", "m4v", "ts", "m2ts", "flv", "wmv", "ogv"] },
            { name: "Todos los archivos", extensions: ["*"] }
        ]
    });
    if (res.canceled || !res.filePaths?.length) return null;
    return { filePath: res.filePaths[0], filename: path.basename(res.filePaths[0]) };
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
    if (localPath) return launchLocalFileCore(hostName, localPath, ensurePublicTunnel);
    if (streamMode === "tunnel" || streamMode === "torrent-direct") lastStreamMode = streamMode;
    return startCinemaViaDaemon(hostName, payload, ensurePublicTunnel, undefined, lastStreamMode);
}

export async function joinTorrentDirectRoom(_: IpcMainInvokeEvent, viewerName: string, roomUrl: string) {
    const res = await daemonRequest<{ ok: boolean; snapshot: CinemaRoomSnapshot; }>("/control/mirror/join", {
        body: { viewerName, roomUrl },
        timeoutMs: 90_000
    });
    appendRuntimeLog(`joinTorrentDirectRoom rust localToken=${res.snapshot.token}`);
    return { snapshot: res.snapshot };
}

export async function closeViewerMirror(_: IpcMainInvokeEvent) {
    await daemonRequest("/control/mirror/close", { method: "POST", timeoutMs: 5000 }).catch(() => {});
    return { ok: true };
}

export async function fetchPosterImage(_: IpcMainInvokeEvent, posterUrl?: string): Promise<{ base64: string; mime: string; filename: string; } | null> {
    if (!posterUrl || !/^https?:\/\//i.test(posterUrl)) return null;
    try {
        return await daemonRequest("/control/poster", { body: { posterUrl }, timeoutMs: 8000 });
    } catch {
        return null;
    }
}

/* ============================================================================
 * Electron Native Frameless PiP Popout & Rich Presence External URL Hook
 * ==========================================================================*/

type PipBrowserWindow = BrowserWindow & {
    setPosition?: (x: number, y: number, animate?: boolean) => void;
    setBounds?: (bounds: { x: number; y: number; width: number; height: number; }, animate?: boolean) => void;
    getBounds?: () => { x: number; y: number; width: number; height: number; };
    setAspectRatio?: (aspectRatio: number) => void;
    setAlwaysOnTop?: (flag: boolean, level?: string) => void;
    setMenuBarVisibility?: (visible: boolean) => void;
    isFullScreen?: () => boolean;
    setFullScreen?: (flag: boolean) => void;
    on?: (event: string, listener: (...args: any[]) => void) => void;
    loadURL?: (url: string) => Promise<void>;
    close?: () => void;
};

let pipPopoutWin: PipBrowserWindow | null = null;
let pipPopoutAspectRatio = 16 / 9;
let pipPopoutIpcRegistered = false;
let pipPopoutCloseReason: "dock" | "close" | "silent" = "dock";
let lastPipPopoutBounds: { x: number; y: number; width: number; height: number; } | null = null;
let pipDragOrigin: { cursorX: number; cursorY: number; x: number; y: number; width: number; height: number; } | null = null;
let pipResizeOrigin: {
    cursorX: number; cursorY: number; x: number; y: number; width: number; height: number;
    anchorLeft: boolean; anchorTop: boolean;
} | null = null;

function getElectronScreen(): { getCursorScreenPoint?: () => { x: number; y: number; }; } | null {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const electronMod = require("electron") as { screen?: { getCursorScreenPoint?: () => { x: number; y: number; }; }; };
        return electronMod?.screen || null;
    } catch { return null; }
}

function clampAspectRatio(raw?: number): number {
    if (!Number.isFinite(raw) || !raw || raw <= 0) return 16 / 9;
    return Math.max(0.4, Math.min(3.2, Number(raw)));
}

function closePipPopoutSilent() {
    pipDragOrigin = null;
    pipResizeOrigin = null;
    if (!pipPopoutWin || pipPopoutWin.isDestroyed()) { pipPopoutWin = null; return; }
    try {
        const b = pipPopoutWin.getBounds?.();
        if (b && b.width >= 200 && b.height >= 100) lastPipPopoutBounds = b;
    } catch {}
    pipPopoutCloseReason = "silent";
    try { pipPopoutWin.close?.(); } catch {}
    pipPopoutWin = null;
}

function ensurePipPopoutIpcRegistered() {
    if (pipPopoutIpcRegistered) return;
    pipPopoutIpcRegistered = true;

    ipcMain.on("cinemacord:pip-drag-start", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed() || pipPopoutWin.isFullScreen?.()) return;
        const pt = getElectronScreen()?.getCursorScreenPoint?.();
        const b = pipPopoutWin.getBounds?.();
        if (!pt || !b) return;
        pipResizeOrigin = null;
        pipDragOrigin = { cursorX: pt.x, cursorY: pt.y, x: b.x, y: b.y, width: b.width, height: b.height };
    });
    ipcMain.on("cinemacord:pip-drag-move", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed() || !pipDragOrigin || pipPopoutWin.isFullScreen?.()) return;
        const pt = getElectronScreen()?.getCursorScreenPoint?.();
        if (!pt) return;
        const next = {
            x: Math.round(pipDragOrigin.x + (pt.x - pipDragOrigin.cursorX)),
            y: Math.round(pipDragOrigin.y + (pt.y - pipDragOrigin.cursorY)),
            width: pipDragOrigin.width,
            height: pipDragOrigin.height
        };
        try { pipPopoutWin.setBounds?.(next, false); lastPipPopoutBounds = next; } catch {}
    });
    ipcMain.on("cinemacord:pip-drag-end", () => { pipDragOrigin = null; });
    ipcMain.on("cinemacord:pip-resize-start", (_ev, info: { relX?: number; relY?: number; }) => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed() || pipPopoutWin.isFullScreen?.()) return;
        const pt = getElectronScreen()?.getCursorScreenPoint?.();
        const b = pipPopoutWin.getBounds?.();
        if (!pt || !b) return;
        pipDragOrigin = null;
        pipResizeOrigin = {
            cursorX: pt.x, cursorY: pt.y, x: b.x, y: b.y, width: b.width, height: b.height,
            anchorLeft: (typeof info?.relX === "number" ? info.relX : 0.9) < 0.5,
            anchorTop: (typeof info?.relY === "number" ? info.relY : 0.9) < 0.5
        };
    });
    ipcMain.on("cinemacord:pip-resize-move", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed() || !pipResizeOrigin || pipPopoutWin.isFullScreen?.()) return;
        const pt = getElectronScreen()?.getCursorScreenPoint?.();
        if (!pt) return;
        const o = pipResizeOrigin;
        const ar = pipPopoutAspectRatio;
        const signedDx = o.anchorLeft ? -(pt.x - o.cursorX) : (pt.x - o.cursorX);
        const signedDy = o.anchorTop ? -(pt.y - o.cursorY) : (pt.y - o.cursorY);
        const deltaW = Math.abs(signedDx) >= Math.abs(signedDy * ar) ? signedDx : (signedDy * ar);
        const nextW = Math.max(240, Math.min(1920, Math.round(o.width + deltaW)));
        const nextH = Math.max(110, Math.round(nextW / ar));
        const next = {
            x: o.anchorLeft ? Math.round(o.x + o.width - nextW) : o.x,
            y: o.anchorTop ? Math.round(o.y + o.height - nextH) : o.y,
            width: nextW,
            height: nextH
        };
        try { pipPopoutWin.setBounds?.(next, false); lastPipPopoutBounds = next; } catch {}
    });
    ipcMain.on("cinemacord:pip-resize-end", () => { pipResizeOrigin = null; });
    ipcMain.on("cinemacord:pip-move", (_ev, pos: { x?: number; y?: number; }) => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed()) return;
        const x = Number(pos?.x); const y = Number(pos?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        try {
            const cur = pipPopoutWin.getBounds?.();
            if (cur) pipPopoutWin.setBounds?.({ x: Math.round(x), y: Math.round(y), width: cur.width, height: cur.height }, false);
            else pipPopoutWin.setPosition?.(Math.round(x), Math.round(y), false);
        } catch {}
    });
    ipcMain.on("cinemacord:pip-resize", (_ev, b: { x?: number; y?: number; width?: number; height?: number; }) => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed()) return;
        const x = Number(b?.x); const y = Number(b?.y);
        const width = Math.max(240, Math.round(Number(b?.width) || 420));
        const height = Math.max(120, Math.round(width / pipPopoutAspectRatio));
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        try { pipPopoutWin.setBounds?.({ x: Math.round(x), y: Math.round(y), width, height }, false); } catch {}
    });
    ipcMain.on("cinemacord:pip-aspect", (_ev, ratio: number) => {
        const next = clampAspectRatio(ratio);
        if (Math.abs(next - pipPopoutAspectRatio) < 0.005) return;
        pipPopoutAspectRatio = next;
        if (!pipPopoutWin || pipPopoutWin.isDestroyed() || pipPopoutWin.isFullScreen?.()) return;
        try {
            pipPopoutWin.setAspectRatio?.(next);
            const cur = pipPopoutWin.getBounds?.();
            if (cur) {
                const nextH = Math.max(110, Math.round(cur.width / next));
                if (Math.abs(nextH - cur.height) >= 2) {
                    pipPopoutWin.setBounds?.({ x: cur.x, y: cur.y, width: cur.width, height: nextH }, false);
                }
            }
        } catch {}
    });
    ipcMain.on("cinemacord:pip-dock", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed()) return;
        pipPopoutCloseReason = "dock";
        try { pipPopoutWin.close?.(); } catch {}
    });
    ipcMain.on("cinemacord:pip-close-room", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed()) return;
        pipPopoutCloseReason = "close";
        try { pipPopoutWin.close?.(); } catch {}
    });
    ipcMain.on("cinemacord:pip-fs", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed()) return;
        try { pipPopoutWin.setFullScreen?.(!pipPopoutWin.isFullScreen?.()); } catch {}
    });
    ipcMain.on("cinemacord:pip-hud", (_ev, enabled: boolean) => {
        pushBridgeEvent({ kind: "pip-hud", data: { enabled: Boolean(enabled) } });
    });
    ipcMain.on("cinemacord:pip-presence", (_ev, data: unknown) => {
        if (data && typeof data === "object") pushBridgeEvent({ kind: "pip-presence", data });
    });
    ipcMain.on("cinemacord:pip-volume", (_ev, volume: number) => {
        const v = Number(volume);
        if (Number.isFinite(v) && v >= 0 && v <= 1) {
            const pct = Math.round(v * 100);
            writePersistedPrefs({ volumePercent: pct });
            pushBridgeEvent({ kind: "pip-volume", data: { volume: pct / 100 } });
        }
    });
}

let rpcExternalHookInstalled = false;
function installRpcExternalUrlHook() {
    if (rpcExternalHookInstalled) return;
    rpcExternalHookInstalled = true;
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const electronMod = require("electron") as { shell?: { openExternal?: (url: string, options?: unknown) => Promise<void>; }; };
        const sh = electronMod?.shell;
        if (!sh || typeof sh.openExternal !== "function") return;
        const origOpenExternal = sh.openExternal.bind(sh);
        sh.openExternal = async (rawUrl: string, options?: unknown) => {
            try {
                const s = String(rawUrl || "").trim();
                if (/^https?:\/\/[^\s]+\/cinema\/[A-Za-z0-9_-]+/i.test(s) && /[?&]rpc=1(?:&|$)/i.test(s)) {
                    const parsed = new URL(s);
                    parsed.searchParams.delete("rpc");
                    parsed.searchParams.delete("vc");
                    parsed.searchParams.delete("gc");
                    const mainWin = getMainDiscordWindow();
                    try { (mainWin as any)?.show?.(); (mainWin as any)?.focus?.(); } catch {}
                    pushBridgeEvent({ kind: "rpc-join", data: { url: parsed.toString() } });
                    return;
                }
            } catch {}
            return origOpenExternal(rawUrl, options);
        };
    } catch {}
}
try {
    void (app as unknown as { whenReady?: () => Promise<void>; })?.whenReady?.().then(() => installRpcExternalUrlHook());
} catch {}

export async function openPipPopoutWindow(
    _: IpcMainInvokeEvent,
    rawUrl: string,
    opts?: {
        x?: number; y?: number; width?: number; height?: number; aspectRatio?: number;
        title?: string; showNetworkHud?: boolean; uiLang?: "es" | "en";
        turnConfig?: { urls: string; username?: string; credential?: string; } | null;
        subtitlePrefs?: { defaultLang: string; priority1: string; priority2: string; disableOnPriority1Audio?: boolean; } | null;
    }
) {
    ensurePipPopoutIpcRegistered();
    closePipPopoutSilent();

    const url = String(rawUrl || "").trim();
    if (!/^https?:\/\//i.test(url)) throw new Error("URL de reproductor inválida para PiP externo.");
    const popoutUrl = /[?&]popout=1(?:&|$)/i.test(url) ? url : `${url}${url.includes("?") ? "&" : "?"}popout=1`;

    pipPopoutAspectRatio = clampAspectRatio(opts?.aspectRatio);
    const width = Math.max(260, Math.min(1280, Math.round(lastPipPopoutBounds?.width || Number(opts?.width) || 480)));
    const height = Math.max(110, Math.round(width / pipPopoutAspectRatio));
    const initX = lastPipPopoutBounds ? lastPipPopoutBounds.x : (Number.isFinite(opts?.x) ? Math.round(Number(opts!.x)) : undefined);
    const initY = lastPipPopoutBounds ? lastPipPopoutBounds.y : (Number.isFinite(opts?.y) ? Math.round(Number(opts!.y)) : undefined);
    const preloadPath = (globalThis as { __CINEMACORD_PRELOAD_PATH__?: string; }).__CINEMACORD_PRELOAD_PATH__;

    pipPopoutCloseReason = "dock";
    const win = new BrowserWindow({
        width, height,
        ...(typeof initX === "number" && typeof initY === "number" ? { x: initX, y: initY } : {}),
        minWidth: 240,
        minHeight: Math.max(110, Math.round(240 / pipPopoutAspectRatio)),
        frame: false, alwaysOnTop: true, resizable: true, movable: true,
        hasShadow: true, roundedCorners: true, backgroundColor: "#000000",
        title: opts?.title || "CinemaCord PiP", autoHideMenuBar: true,
        webPreferences: {
            preload: preloadPath || undefined, contextIsolation: true, sandbox: false,
            autoplayPolicy: "no-user-gesture-required"
        }
    }) as PipBrowserWindow;

    try { win.setMenuBarVisibility?.(false); } catch {}
    try { win.setAlwaysOnTop?.(true, "floating"); } catch {}
    try { win.setAspectRatio?.(pipPopoutAspectRatio); } catch {}

    win.on?.("will-resize", (event: any, newBounds: { x: number; y: number; width: number; height: number; }, details: any) => {
        if (win.isFullScreen?.()) return;
        const ar = pipPopoutAspectRatio;
        const cur = win.getBounds?.();
        if (!cur) return;
        const edge = String((details as { edge?: string; } | undefined)?.edge || "");
        let targetW = Math.max(240, newBounds.width);
        let targetH = Math.max(110, Math.round(targetW / ar));
        if (edge === "top" || edge === "bottom") {
            targetH = Math.max(110, newBounds.height);
            targetW = Math.max(240, Math.round(targetH * ar));
        }
        if (Math.abs(targetW - newBounds.width) > 2 || Math.abs(targetH - newBounds.height) > 2) {
            event.preventDefault();
            const x = edge.includes("left") ? (cur.x + cur.width - targetW) : newBounds.x;
            const y = edge.includes("top") ? (cur.y + cur.height - targetH) : newBounds.y;
            try { win.setBounds?.({ x: Math.round(x), y: Math.round(y), width: targetW, height: targetH }, false); } catch {}
        }
    });

    (win.webContents as any)?.on?.("did-finish-load", () => {
        const initMsg = {
            type: "CINEMACORD_HOST_STATE",
            pip: true, maximized: false, canPopout: false,
            showNetworkHud: Boolean(opts?.showNetworkHud),
            uiLang: opts?.uiLang || "es",
            turnConfig: opts?.turnConfig || null,
            subtitlePrefs: opts?.subtitlePrefs || null
        };
        try { void win.webContents.executeJavaScript(`window.postMessage(${JSON.stringify(initMsg)}, "*");`).catch(() => {}); } catch {}
    });

    win.on?.("closed", () => {
        pipDragOrigin = null;
        pipResizeOrigin = null;
        const reason = pipPopoutCloseReason;
        if (pipPopoutWin === win) pipPopoutWin = null;
        if (reason !== "silent") pushBridgeEvent({ kind: "pip-popout-closed", data: { reason } });
    });

    pipPopoutWin = win;
    void win.loadURL?.(popoutUrl);
    return { ok: true };
}

export async function updatePipPopoutAspectRatio(_: IpcMainInvokeEvent, ratio: number) {
    const next = clampAspectRatio(ratio);
    pipPopoutAspectRatio = next;
    if (pipPopoutWin && !pipPopoutWin.isDestroyed() && !pipPopoutWin.isFullScreen?.()) {
        try {
            pipPopoutWin.setAspectRatio?.(next);
            const cur = pipPopoutWin.getBounds?.();
            if (cur) {
                const nextH = Math.max(110, Math.round(cur.width / next));
                if (Math.abs(nextH - cur.height) >= 2) {
                    pipPopoutWin.setBounds?.({ x: cur.x, y: cur.y, width: cur.width, height: nextH }, false);
                }
            }
        } catch {}
    }
    return { ok: true };
}

export async function closePipPopoutWindow(_: IpcMainInvokeEvent) {
    closePipPopoutSilent();
    return { ok: true };
}

export async function closeCinemaSession(_: IpcMainInvokeEvent) {
    if (activeLaunchId > 0) cancelledLaunchIds.add(activeLaunchId);
    closePipPopoutSilent();
    destroyStremioView();
    if (externalStremioWin && !externalStremioWin.isDestroyed()) {
        try { externalStremioWin.close(); } catch {}
        externalStremioWin = null;
    }
    try { activeLaunchAbort?.abort(); } catch {}
    activeLaunchAbort = null;
    await daemonRequest("/control/session/close", { method: "POST", timeoutMs: 4000 }).catch(() => {});
    return { ok: true };
}
