import { ChildProcess, execFile, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import { ConnectSrc, CspPolicies, ImageAndMediaSrc } from "@main/csp";
import { app, BrowserView, BrowserWindow, dialog, IpcMainInvokeEvent, ipcMain, shell, WebContentsView } from "electron";

import { daemonRequest, ensureDaemonStarted, findDaemonBinary, getDaemonHandleSync, getDataDir, stopDaemon } from "./daemonClient";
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
    TunnelState,
    YouTubeSearchResult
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
// YouTube thumbnails, IFrame Player & SponsorBlock
CspPolicies["https://i.ytimg.com"] = ImageAndMediaSrc;
CspPolicies["https://*.ytimg.com"] = ImageAndMediaSrc;
CspPolicies["https://s.ytimg.com"] = FrameAndMedia;
CspPolicies["https://yt3.ggpht.com"] = ImageAndMediaSrc;
CspPolicies["https://*.ggpht.com"] = ImageAndMediaSrc;
CspPolicies["https://www.youtube.com"] = FrameAndMedia;
CspPolicies["https://www.youtube-nocookie.com"] = FrameAndMedia;
CspPolicies["https://sponsor.ajay.app"] = ConnectSrc;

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

let isAppQuitting = false;

app.once("before-quit", () => {
    isAppQuitting = true;
    cancelActiveYouTubeAuthSession();
    closePipPopoutSilent();
    destroyStremioView();
    if (externalStremioWin && !externalStremioWin.isDestroyed()) {
        try { externalStremioWin.close(); } catch {}
    }
    if (youtubeWin && !youtubeWin.isDestroyed()) {
        try { youtubeWin.destroy(); } catch {}
        youtubeWin = null;
    }
    stopDaemon();
});

type StremioBounds = { x: number; y: number; width: number; height: number; };

const LAUNCH_CANCELLED_ERR = "__CINEMACORD_CANCELLED__";
let stremioHostWin: BrowserWindow | null = null;
let stremioView: any = null;
let stremioViewIsModern = false;
let stremioViewAttached = false;
let stremioUrlLoaded = false;
let externalStremioWin: BrowserWindow | null = null;

// YouTube Watch Together Window
let youtubeWin: BrowserWindow | null = null;
let youtubeWinBounds: { x: number; y: number; width: number; height: number; } | null = null;
let youtubeNavHandlerRegistered = false;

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

type BridgeEventKind = "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "pip-popout-closed" | "pip-presence" | "pip-hud" | "pip-volume" | "rpc-join" | "youtube-video-selected";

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
            for (let i = 0; i < 30; i++) {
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
        safeHttpsOnly?: boolean;
        vpnGuardTorrents?: boolean;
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
            safeHttpsOnly: opts?.safeHttpsOnly,
            vpnGuardTorrents: opts?.vpnGuardTorrents,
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

/* ============================================================================
 * YouTube Watch Together — Native BrowserWindow with Persistent Session
 * ============================================================================ */

function getYouTubeDataDir(): string {
    return path.join(getDataDir(), "youtube-session");
}

function getYouTubeCookiesPath(): string {
    return path.join(getDataDir(), "yt-cookies.txt");
}

function ensureYouTubeSessionDir() {
    const dir = getYouTubeDataDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
}

let lastSelectedYouTubeVideoKey = "";
let lastSelectedYouTubeVideoAt = 0;
let youtubeSuppressVideoDetectUntil = 0;

function extractYouTubeVideoId(rawUrl: string): string | null {
    try {
        const u = new URL(rawUrl);
        const hostname = u.hostname.toLowerCase();
        let videoId: string | null = null;
        if (hostname === "www.youtube.com" || hostname === "youtube.com" || hostname === "m.youtube.com" || hostname === "music.youtube.com") {
            if (u.pathname === "/watch") {
                videoId = u.searchParams.get("v");
            } else if (u.pathname.startsWith("/shorts/")) {
                videoId = u.pathname.split("/")[2] || null;
            } else if (u.pathname.startsWith("/live/")) {
                videoId = u.pathname.split("/")[2] || null;
            }
        } else if (hostname === "youtu.be") {
            videoId = u.pathname.slice(1).split("/")[0] || null;
        }
        return videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId) ? videoId : null;
    } catch {
        return null;
    }
}

function isYouTubeCatalogUrl(rawUrl: string): boolean {
    if (!rawUrl || rawUrl === "about:blank") return false;
    try {
        const u = new URL(rawUrl);
        const host = u.hostname.toLowerCase();
        if (host !== "www.youtube.com" && host !== "youtube.com" && host !== "m.youtube.com") return false;
        if (extractYouTubeVideoId(rawUrl)) return false;
        const p = u.pathname.toLowerCase();
        if (p.startsWith("/signin") || p.startsWith("/logout") || p.startsWith("/servicelogin")) return false;
        return true;
    } catch {
        return false;
    }
}

function silenceYouTubeWindowMedia(win: BrowserWindow | null) {
    if (!win || win.isDestroyed()) return;
    void win.webContents.executeJavaScript(`
        (() => {
            try {
                document.querySelectorAll('video, audio').forEach(el => {
                    try { el.pause(); el.muted = true; } catch {}
                });
            } catch {}
        })()
    `).catch(() => {});
}

function returnYouTubeWindowToCatalogInBackground(win: BrowserWindow | null) {
    if (!win || win.isDestroyed()) return;
    const wc = win.webContents as any;
    youtubeSuppressVideoDetectUntil = Date.now() + 1400;
    try {
        const canBack = Boolean(wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack?.());
        if (canBack) {
            if (typeof wc.navigationHistory?.goBack === "function") wc.navigationHistory.goBack();
            else if (typeof wc.goBack === "function") wc.goBack();
            setTimeout(() => {
                if (!win || win.isDestroyed()) return;
                const cur = win.webContents.getURL?.() || "";
                if (!isYouTubeCatalogUrl(cur)) {
                    void win.loadURL("https://www.youtube.com/").catch(() => {});
                } else {
                    silenceYouTubeWindowMedia(win);
                }
            }, 260);
            return;
        }
    } catch {}
    void win.loadURL("https://www.youtube.com/").catch(() => {});
}

function hideYouTubeWindowKeepWarm(returnToCatalog = false) {
    if (!youtubeWin || youtubeWin.isDestroyed()) return;
    try {
        if (!(youtubeWin as any).isMaximized?.()) {
            youtubeWinBounds = youtubeWin.getBounds();
        }
    } catch {}
    silenceYouTubeWindowMedia(youtubeWin);
    try { youtubeWin.hide(); } catch {}
    if (returnToCatalog) {
        returnYouTubeWindowToCatalogInBackground(youtubeWin);
    }
    const ses = (youtubeWin.webContents as any)?.session;
    if (ses) {
        void saveYouTubeSessionBackup(ses).catch(() => {});
    }
}

function focusMainDiscordWindow() {
    const mainWin = getMainDiscordWindow();
    if (!mainWin || mainWin.isDestroyed()) return;
    try {
        const mw = mainWin as unknown as { isMinimized?: () => boolean; restore?: () => void; show?: () => void; focus?: () => void; };
        if (mw.isMinimized?.()) mw.restore?.();
        mw.show?.();
        mw.focus?.();
    } catch {}
}

function registerYouTubeNavHandlers() {
    if (youtubeNavHandlerRegistered || !youtubeWin) return;
    youtubeNavHandlerRegistered = true;

    const wc = youtubeWin.webContents;

    // Detect navigation to a video page (/watch?v=, /shorts/, /live/, youtu.be)
    const checkVideoNavigation = (url: string) => {
        if (Date.now() < youtubeSuppressVideoDetectUntil) return;
        const videoId = extractYouTubeVideoId(url);
        if (!videoId) return;

        const now = Date.now();
        if (videoId === lastSelectedYouTubeVideoKey && now - lastSelectedYouTubeVideoAt < 1800) {
            return;
        }
        lastSelectedYouTubeVideoKey = videoId;
        lastSelectedYouTubeVideoAt = now;

        // Immediately mute/pause and hide YouTube window + focus Discord for zero-latency transition
        silenceYouTubeWindowMedia(youtubeWin);
        const winRef = youtubeWin;

        wc.executeJavaScript(`
            (() => {
                try {
                    const h1 = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, ytd-watch-metadata h1, #title h1');
                    const h1Text = (h1 && h1.textContent ? h1.textContent : '').trim();
                    const docTitle = String(document.title || '').replace(/\\s*-\\s*YouTube$/i, '').trim();
                    const picked = h1Text || (docTitle && !/^YouTube$/i.test(docTitle) ? docTitle : '');
                    return { title: picked, thumb: 'https://i.ytimg.com/vi/${videoId}/hqdefault.jpg' };
                } catch {
                    return { title: '', thumb: 'https://i.ytimg.com/vi/${videoId}/hqdefault.jpg' };
                }
            })()
        `).then((meta: any) => {
            const cleanTitle = typeof meta?.title === "string" && meta.title.trim()
                ? meta.title.trim()
                : undefined;
            pushBridgeEvent({
                kind: "youtube-video-selected",
                data: {
                    videoId,
                    title: cleanTitle,
                    thumbnail: meta?.thumb || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
                }
            });
        }).catch(() => {
            pushBridgeEvent({
                kind: "youtube-video-selected",
                data: {
                    videoId,
                    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
                }
            });
        });

        if (winRef && !winRef.isDestroyed()) {
            hideYouTubeWindowKeepWarm(true);
            focusMainDiscordWindow();
        }
    };

    // Intercept Google auth popups (open isolated single-account popup instead of Electron BrowserWindow)
    wc.setWindowOpenHandler(({ url }: { url: string }) => {
        if (/^https:\/\//i.test(url)) {
            try {
                const hostname = new URL(url).hostname.toLowerCase();
                if (hostname === "accounts.google.com" || /ServiceLogin|AccountChooser|AddSession/i.test(url)) {
                    void startIsolatedYouTubeLogin();
                    return { action: "deny" };
                }
                if (extractYouTubeVideoId(url)) {
                    checkVideoNavigation(url);
                    return { action: "deny" };
                }
            } catch {}
        }
        return { action: "deny" };
    });

    wc.on("did-navigate", (_e: any, url: string) => {
        if (/logout|signout/i.test(url || "")) {
            clearYouTubeSessionBackup();
            return;
        }
        checkVideoNavigation(url);
    });
    wc.on("did-navigate-in-page", (_e: any, url: string) => checkVideoNavigation(url));
}

function closeYouTubeWindowInternal() {
    cancelActiveYouTubeAuthSession();
    hideYouTubeWindowKeepWarm(false);
}

async function exportYouTubeCookies(): Promise<string> {
    const cookiesPath = getYouTubeCookiesPath();
    ensureYouTubeSessionDir();

    const ses = youtubeWin?.webContents?.session ?? app.session?.fromPartition("persist:cinemacord-youtube");
    if (!ses?.cookies) return cookiesPath;
    const cookies = await ses.cookies.get({});

    // Filter relevant domains for YouTube/Google video playback
    const relevant = cookies.filter((c: any) => {
        const d = c.domain.toLowerCase();
        return d.includes("youtube.com") || d.includes("googlevideo.com") || d.includes("google.com") || d.includes("ytimg.com");
    });

    // Netscape HTTP Cookie File format
    const lines = [
        "# Netscape HTTP Cookie File",
        "# This file was generated by CinemaCord for yt-dlp",
        "# DO NOT EDIT - will be regenerated on each YouTube window open"
    ];

    for (const c of relevant) {
        const domain = c.domain.startsWith(".") ? c.domain : "." + c.domain;
        const secure = c.secure ? "TRUE" : "FALSE";
        const httpOnly = c.httpOnly ? "TRUE" : "FALSE";
        const expiry = Math.floor(c.expirationDate || (Date.now() / 1000) + 86400 * 30);
        lines.push(`${domain}\tTRUE\t${c.path}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
    }

    fs.writeFileSync(cookiesPath, lines.join("\n") + "\n", "utf8");
    appendRuntimeLog(`Exported ${relevant.length} YouTube cookies to ${cookiesPath}`);
    void saveYouTubeSessionBackup(ses).catch(() => {});
    return cookiesPath;
}

const adblockedSessions = new WeakSet<object>();
const stealthSessions = new WeakSet<object>();
const YT_AD_URL_FILTERS = [
    "*://*.doubleclick.net/*",
    "*://*.g.doubleclick.net/*",
    "*://*.googlesyndication.com/*",
    "*://*.googleadservices.com/*",
    "*://*.google.com/pagead/*",
    "*://*.youtube.com/pagead/*",
    "*://*.youtube.com/api/stats/ads*",
    "*://*.youtube.com/api/stats/qoe?*adformat*",
    "*://*.youtube.com/ptracking*",
    "*://*.youtube.com/get_midroll_*",
    "*://*.youtube.com/youtubei/v1/player/ad_break*",
    "*://*.youtube-nocookie.com/pagead/*",
    "*://*.youtube-nocookie.com/api/stats/ads*",
    "*://*.youtube-nocookie.com/ptracking*"
];

const ZEN_YOUTUBE_CSS = `
:root, html, html[dark], body, ytd-app {
    --yt-spec-base-background: #0d0f16 !important;
    --yt-spec-general-background-a: #0d0f16 !important;
    --yt-spec-general-background-b: #10131c !important;
    --yt-spec-raised-background: rgba(22, 25, 36, 0.90) !important;
    --yt-spec-menu-background: rgba(18, 20, 30, 0.96) !important;
    --yt-spec-additive-background: rgba(255, 255, 255, 0.08) !important;
    --yt-spec-badge-chip-background: rgba(255, 255, 255, 0.10) !important;
    --yt-spec-brand-background-primary: rgba(16, 18, 26, 0.92) !important;
    --yt-spec-brand-background-solid: #121520 !important;
}
html, body, ytd-app {
    background: #0d0f16 !important;
}
#masthead-container, ytd-masthead, #masthead, #background.ytd-masthead {
    background: rgba(13, 15, 22, 0.92) !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07) !important;
}
#guide-content, #guide-inner-content, ytd-mini-guide-renderer, tp-yt-app-drawer #contentContainer {
    background: #0d0f16 !important;
    border-right: 1px solid rgba(255, 255, 255, 0.06) !important;
}
ytd-mini-guide-entry-renderer {
    background: transparent !important;
}
#frosted-glass, #frosted-glass.with-chipbar {
    background: rgba(13, 15, 22, 0.92) !important;
}
#chips-wrapper.ytd-feed-filter-chip-bar-renderer {
    background: rgba(13, 15, 22, 0.94) !important;
    z-index: 2020 !important;
}
yt-chip-cloud-chip-renderer[chip-style="STYLE_HOME_FILTER"],
yt-chip-cloud-chip-renderer[chip-style="STYLE_DEFAULT"] {
    background: rgba(255, 255, 255, 0.08) !important;
    border: 1px solid rgba(255, 255, 255, 0.08) !important;
    border-radius: 10px !important;
}
yt-chip-cloud-chip-renderer[selected] {
    background: rgba(255, 255, 255, 0.22) !important;
}
#search-form #container, ytd-searchbox #container, .ytSearchboxComponentInputBox {
    background: rgba(255, 255, 255, 0.07) !important;
    border: 1px solid rgba(255, 255, 255, 0.12) !important;
}
ytd-rich-item-renderer, ytd-compact-video-renderer, ytd-video-renderer, ytd-playlist-panel-renderer #container {
    border-radius: 14px !important;
    transition: background 0.16s ease, box-shadow 0.16s ease !important;
}
ytd-rich-item-renderer:hover, ytd-compact-video-renderer:hover, ytd-video-renderer:hover {
    background: rgba(255, 255, 255, 0.05) !important;
}
ytd-thumbnail #thumbnail, .yt-thumbnail-view-model {
    border-radius: 12px !important;
    overflow: hidden !important;
}
/* Zen Adblock & Distraction Cleaner (also collapse parent grid slots so no blank box remains) */
ytd-rich-item-renderer:has(ytd-ad-slot-renderer),
ytd-rich-item-renderer:has(ytd-in-feed-ad-layout-renderer),
ytd-rich-item-renderer:has(ytd-display-ad-renderer),
ytd-rich-item-renderer:has(ytd-promoted-sparkles-web-renderer),
ytd-rich-item-renderer:has(ad-slot-renderer),
ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-banner-promo-renderer,
ytd-statement-banner-renderer, #masthead-ad, ytd-display-ad-renderer,
ytd-promoted-sparkles-web-renderer, ytd-companion-slot-renderer,
ytd-action-companion-ad-renderer, .ytp-ad-module, .ytp-ad-overlay-container,
ytd-merch-shelf-renderer, #player-ads, .ytd-mealbar-promo-renderer {
    display: none !important;
}
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.20); border-radius: 999px; }
::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.34); }
`;

const ZEN_YT_LOGIN_INTERCEPT_JS = `(() => {
  if (window.__ccZenLoginInstalled) return;
  window.__ccZenLoginInstalled = true;

  window.__ccSetLoginStatus = (msg, isError) => {
    const el = document.getElementById('cc-yt-login-status');
    if (el) {
      el.textContent = msg || '';
      el.style.color = isError ? '#ff7a8a' : '#8be9fd';
    }
  };

  window.__ccCloseLoginModal = () => {
    const old = document.getElementById('cc-yt-login-backdrop');
    if (old) old.remove();
  };

  window.__ccOpenLoginModal = () => {
    const old = document.getElementById('cc-yt-login-backdrop');
    if (old) old.remove();
    const bg = document.createElement('div');
    bg.id = 'cc-yt-login-backdrop';
    bg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(5,7,12,0.72);backdrop-filter:blur(10px);font-family:system-ui,-apple-system,sans-serif;';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(410px,92vw);background:#141724;border:1px solid rgba(255,255,255,0.14);border-radius:16px;padding:20px 22px;box-shadow:0 24px 64px rgba(0,0,0,0.65);color:#f3f4fa;display:flex;flex-direction:column;gap:12px;';
    card.onclick = e => e.stopPropagation();

    const h = document.createElement('div');
    h.textContent = 'Iniciar sesión en YouTube';
    h.style.cssText = 'font-size:16px;font-weight:700;';

    const p = document.createElement('div');
    p.textContent = 'Completa el inicio de sesión en la ventana emergente. Al terminar, se cerrará automáticamente y volverás aquí con tu cuenta activa.';
    p.style.cssText = 'font-size:13px;line-height:1.5;color:rgba(235,238,250,0.82);';

    const status = document.createElement('div');
    status.id = 'cc-yt-login-status';
    status.style.cssText = 'font-size:12.5px;min-height:18px;color:#8be9fd;';
    status.textContent = 'Esperando a que completes el inicio de sesión...';

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:4px;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancelar';
    cancelBtn.style.cssText = 'padding:8px 16px;border-radius:9px;border:none;background:rgba(255,255,255,0.12);color:#e2e5f0;font-size:13px;font-weight:500;cursor:pointer;';
    cancelBtn.onclick = () => {
      bg.remove();
      window.location.hash = '#cc-yt-cancel-login-' + Date.now();
    };

    row.append(cancelBtn);
    card.append(h, p, status, row);
    bg.appendChild(card);
    document.body.appendChild(bg);
  };

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    const link = target.closest('a[href*="accounts.google.com"], a[href*="ServiceLogin"], a[href*="AddSession"], a[href*="AccountChooser"], ytd-button-renderer a[aria-label*="Iniciar"], ytd-button-renderer a[aria-label*="Acceder"], ytd-button-renderer a[aria-label*="Sign in"]');
    if (!link) return;
    const href = String(link.getAttribute('href') || '');
    if (/logout|signout/i.test(href)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    window.__ccOpenLoginModal();
    window.location.hash = '#cc-yt-start-login-' + Date.now();
  }, true);
})();`;

const ZEN_YT_ADSKIP_JS = `(() => {
  if (window.__ccZenAdSkipInstalled) return;
  window.__ccZenAdSkipInstalled = true;
  const cleanAds = () => {
    try {
      document.querySelectorAll('ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-display-ad-renderer, ytd-promoted-sparkles-web-renderer, ad-slot-renderer').forEach(el => {
        const richItem = el.closest('ytd-rich-item-renderer');
        if (richItem) richItem.remove();
        else el.remove();
      });
      document.querySelectorAll('#masthead-ad, #player-ads, ytd-banner-promo-renderer, ytd-statement-banner-renderer').forEach(el => el.remove());
      const skip = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
      if (skip) skip.click();
      const player = document.querySelector('.html5-video-player');
      const vid = document.querySelector('video');
      if (player && player.classList.contains('ad-showing') && vid && Number.isFinite(vid.duration) && vid.duration > 0) {
        vid.muted = true;
        vid.currentTime = vid.duration;
      }
    } catch {}
  };
  setInterval(cleanAds, 500);
  cleanAds();
})();`;

function ensureYouTubeAdblock(ses: any) {
    if (!ses || adblockedSessions.has(ses)) return;
    adblockedSessions.add(ses);
    try {
        ses.webRequest?.onBeforeRequest?.({ urls: YT_AD_URL_FILTERS }, (_details: any, callback: (res: { cancel?: boolean }) => void) => {
            callback({ cancel: true });
        });
    } catch {}
}

function ensureYouTubeSessionStealth(ses: any, cleanUa: string) {
    if (!ses || stealthSessions.has(ses)) return;
    stealthSessions.add(ses);
    const chromeMatch = /Chrome\/(\d+)/i.exec(cleanUa);
    const chromeMajor = chromeMatch ? chromeMatch[1] : "131";
    try {
        ses.setUserAgent?.(cleanUa);
    } catch {}
    try {
        ses.webRequest?.onBeforeSendHeaders?.((details: any, callback: (res: { requestHeaders?: Record<string, string> }) => void) => {
            const headers = { ...(details?.requestHeaders || {}) };
            headers["User-Agent"] = cleanUa;
            if ("sec-ch-ua" in headers || "Sec-CH-UA" in headers) {
                delete headers["sec-ch-ua"];
                headers["Sec-CH-UA"] = `"Google Chrome";v="${chromeMajor}", "Chromium";v="${chromeMajor}", "Not_A Brand";v="24"`;
            }
            if ("sec-ch-ua-full-version-list" in headers || "Sec-CH-UA-Full-Version-List" in headers) {
                delete headers["sec-ch-ua-full-version-list"];
                headers["Sec-CH-UA-Full-Version-List"] = `"Google Chrome";v="${chromeMajor}.0.0.0", "Chromium";v="${chromeMajor}.0.0.0", "Not_A Brand";v="24.0.0.0"`;
            }
            if ("sec-ch-ua-platform" in headers || "Sec-CH-UA-Platform" in headers) {
                delete headers["sec-ch-ua-platform"];
                headers["Sec-CH-UA-Platform"] = '"Windows"';
            }
            delete headers["X-Requested-With"];
            delete headers["x-requested-with"];
            callback({ requestHeaders: headers });
        });
    } catch {}
}

function getCleanChromeUserAgent(rawUa: string): string {
    const cleaned = (rawUa || "")
        .replace(/\s*Electron\/[\d.]+/gi, "")
        .replace(/\s*Discord\/[\d.]+/gi, "")
        .trim();
    if (!cleaned || /Electron|Discord/i.test(cleaned)) {
        return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    }
    return cleaned;
}

type StoredYouTubeCookie = {
    domain: string;
    path: string;
    name: string;
    value: string;
    secure: boolean;
    httpOnly: boolean;
    sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
    expirationDate?: number;
};

type CdpCookie = {
    name?: string;
    value?: string;
    domain?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    session?: boolean;
    sameSite?: string;
    partitionKey?: unknown;
};

const YT_HTTPONLY_COOKIE_NAMES = new Set([
    "LOGIN_INFO", "HSID", "SSID", "LSID", "OSID", "NID", "YSC", "VISITOR_INFO1_LIVE", "VISITOR_PRIVACY_METADATA",
    "__Secure-1PSID", "__Secure-3PSID", "__Secure-1PSIDTS", "__Secure-3PSIDTS",
    "__Secure-1PSIDCC", "__Secure-3PSIDCC", "__Secure-ENID", "__Secure-YENID",
    "__Secure-YEC", "__Secure-OSID", "__Host-GAPS", "__Host-1PLSID", "__Host-3PLSID"
]);

function isRelevantYouTubeDomain(domain: string): boolean {
    const low = String(domain || "").toLowerCase();
    return low.includes("youtube.com") || low.includes("google.com") || low.includes("googlevideo.com") || low.includes("ytimg.com");
}

function mapCdpSameSite(raw?: string): StoredYouTubeCookie["sameSite"] {
    const v = String(raw || "").toLowerCase();
    if (v === "none" || v === "no_restriction") return "no_restriction";
    if (v === "lax") return "lax";
    if (v === "strict") return "strict";
    return undefined;
}

function convertCdpCookiesToStored(rawCookies: CdpCookie[]): StoredYouTubeCookie[] {
    const nowSec = Date.now() / 1000;
    const out: StoredYouTubeCookie[] = [];
    for (const c of rawCookies || []) {
        if (!c || !c.name || !c.domain) continue;
        if (c.partitionKey) continue;
        if (!isRelevantYouTubeDomain(c.domain)) continue;
        const exp = typeof c.expires === "number" && Number.isFinite(c.expires) && c.expires > 0 && !c.session
            ? c.expires
            : undefined;
        if (exp !== undefined && exp <= nowSec) continue;
        out.push({
            domain: String(c.domain),
            path: String(c.path || "/").startsWith("/") ? String(c.path || "/") : "/",
            name: String(c.name),
            value: String(c.value ?? ""),
            secure: Boolean(c.secure),
            httpOnly: Boolean(c.httpOnly),
            sameSite: mapCdpSameSite(c.sameSite),
            expirationDate: exp
        });
    }
    return out;
}

function hasStoredYouTubeAuthCookies(cookies: StoredYouTubeCookie[]): boolean {
    const ytNames = new Set(
        cookies
            .filter(c => c.domain.toLowerCase().includes("youtube.com") && c.value.length > 0)
            .map(c => c.name)
    );
    if (ytNames.has("LOGIN_INFO") && (ytNames.has("SAPISID") || ytNames.has("SID") || ytNames.has("__Secure-3PSID"))) {
        return true;
    }
    if (ytNames.has("SAPISID") && ytNames.has("SID")) {
        return true;
    }
    return false;
}

async function hasSessionYouTubeAuth(ses: any): Promise<boolean> {
    if (!ses?.cookies) return false;
    try {
        const list = await ses.cookies.get({ domain: "youtube.com" });
        const names = new Set(
            (list || [])
                .filter((c: any) => String(c.value || "").length > 0)
                .map((c: any) => String(c.name || ""))
        );
        return names.has("LOGIN_INFO") || (names.has("SAPISID") && names.has("SID"));
    } catch {
        return false;
    }
}

async function applyCookiesToYouTubeSession(
    ses: any,
    cookies: StoredYouTubeCookie[],
    opts?: { clearExisting?: boolean }
): Promise<number> {
    if (!ses?.cookies) return 0;
    if (opts?.clearExisting) {
        try {
            if (typeof ses.clearStorageData === "function") {
                await ses.clearStorageData({ storages: ["cookies"] });
            } else {
                const existing = await ses.cookies.get({});
                await Promise.all((existing || []).map(async (ec: any) => {
                    const d = String(ec.domain || "").toLowerCase();
                    if (!isRelevantYouTubeDomain(d)) return;
                    const host = d.replace(/^\./, "");
                    const p = ec.path || "/";
                    const scheme = ec.secure ? "https" : "http";
                    try { await ses.cookies.remove(`${scheme}://${host}${p}`, ec.name); } catch {}
                    if (scheme === "http") {
                        try { await ses.cookies.remove(`https://${host}${p}`, ec.name); } catch {}
                    }
                }));
            }
        } catch {}
    }

    const nowSec = Date.now() / 1000;
    let imported = 0;
    let failed = 0;
    const failedSamples: string[] = [];

    await Promise.all(cookies.map(async c => {
        const domain = String(c.domain || "");
        const cleanHost = domain.replace(/^\./, "");
        if (!cleanHost || !c.name) return;
        const cookiePath = String(c.path || "/").startsWith("/") ? String(c.path || "/") : "/";
        const isHostCookie = c.name.startsWith("__Host-") || !domain.startsWith(".");
        const is3P = c.name.startsWith("__Secure-3P");
        const sameSite = c.sameSite || (is3P ? "no_restriction" : undefined);
        const isSecure = Boolean(c.secure) || c.name.startsWith("__Secure-") || c.name.startsWith("__Host-") || sameSite === "no_restriction";
        const isHttpOnly = Boolean(c.httpOnly) || YT_HTTPONLY_COOKIE_NAMES.has(c.name);
        const scheme = isSecure ? "https" : "http";
        const url = `${scheme}://${cleanHost}${cookiePath}`;

        const details: Record<string, any> = {
            url,
            name: c.name,
            value: c.value,
            path: c.name.startsWith("__Host-") ? "/" : cookiePath,
            secure: isSecure,
            httpOnly: isHttpOnly
        };
        if (sameSite) {
            details.sameSite = sameSite;
        }
        if (!isHostCookie) {
            details.domain = domain;
        }
        if (typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate) && c.expirationDate > nowSec) {
            details.expirationDate = c.expirationDate;
        }
        try {
            if (!opts?.clearExisting) {
                try { await ses.cookies.remove(url, c.name); } catch {}
            }
            await ses.cookies.set(details);
            imported++;
        } catch (err: any) {
            failed++;
            if (failedSamples.length < 6) {
                failedSamples.push(`${domain}:${c.name}(${String(err?.message || err)})`);
            }
        }
    }));

    try { await ses.cookies.flushStore?.(); } catch {}
    appendRuntimeLog(`[yt-login] applyCookies total=${cookies.length} ok=${imported} failed=${failed}${failedSamples.length ? " errs=" + failedSamples.join("; ") : ""}`);
    return imported;
}

const YT_ISOLATED_LOGIN_URL = "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fwww.youtube.com%252F";

type ActiveYouTubeAuthSession = {
    id: number;
    port: number;
    tmpProfileDir: string;
    child: ChildProcess;
    pollTimer: NodeJS.Timeout | null;
    completing: boolean;
    cancelled: boolean;
    startedAt: number;
    probeInFlight: boolean;
};

let activeYtAuthSession: ActiveYouTubeAuthSession | null = null;
let ytAuthSessionSeq = 0;

function cleanupTempProfileDir(dir: string) {
    if (!dir) return;
    const tryRemove = (attempt: number) => {
        try {
            if (fs.existsSync(dir)) {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        } catch {
            if (attempt < 4) {
                setTimeout(() => tryRemove(attempt + 1), attempt === 0 ? 350 : attempt === 1 ? 1000 : 2200);
            }
        }
    };
    tryRemove(0);
}

function cleanupStaleAuthProfiles() {
    try {
        const tmp = os.tmpdir();
        const cutoff = Date.now() - 3_600_000;
        for (const ent of fs.readdirSync(tmp, { withFileTypes: true })) {
            if (!ent.isDirectory() || !ent.name.startsWith("cinemacord-yt-auth-")) continue;
            const full = path.join(tmp, ent.name);
            try {
                const st = fs.statSync(full);
                if (st.mtimeMs < cutoff) {
                    fs.rmSync(full, { recursive: true, force: true });
                }
            } catch {}
        }
    } catch {}
}

function findFreeLoopbackPort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const addr = srv.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;
            srv.close(() => {
                if (port > 0) resolve(port);
                else reject(new Error("No se pudo reservar un puerto local libre."));
            });
        });
    });
}

function httpGetJson<T>(url: string, timeoutMs = 2000): Promise<T> {
    return new Promise((resolve, reject) => {
        const req = http.get(url, { timeout: timeoutMs }, res => {
            if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
                res.resume();
                reject(new Error(`HTTP ${res.statusCode}`));
                return;
            }
            const chunks: Buffer[] = [];
            res.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
            res.on("end", () => {
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
                } catch (err) {
                    reject(err);
                }
            });
        });
        req.on("timeout", () => {
            req.destroy(new Error("HTTP timeout"));
        });
        req.on("error", reject);
    });
}

function cdpSendCommand(wsUrl: string, method: string, params: Record<string, unknown> = {}, timeoutMs = 5000): Promise<any> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const done = (err: Error | null, val?: any) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { sock.destroy(); } catch {}
            if (err) reject(err);
            else resolve(val);
        };

        let parsedUrl: URL;
        try {
            parsedUrl = new URL(wsUrl);
        } catch (err: any) {
            reject(err);
            return;
        }

        const sock = net.createConnection({
            host: parsedUrl.hostname,
            port: Number(parsedUrl.port || 80)
        }, () => {
            const key = crypto.randomBytes(16).toString("base64");
            const reqPath = `${parsedUrl.pathname}${parsedUrl.search}`;
            sock.write(
                `GET ${reqPath} HTTP/1.1\r\n` +
                `Host: ${parsedUrl.host}\r\n` +
                `Upgrade: websocket\r\n` +
                `Connection: Upgrade\r\n` +
                `Sec-WebSocket-Key: ${key}\r\n` +
                `Sec-WebSocket-Version: 13\r\n\r\n`
            );
        });

        const timer = setTimeout(() => done(new Error(`CDP timeout (${method})`)), timeoutMs);

        const writeMaskedFrame = (opcode: number, payload: Buffer) => {
            const mask = crypto.randomBytes(4);
            let hdr: Buffer;
            if (payload.length < 126) {
                hdr = Buffer.alloc(6);
                hdr[0] = 0x80 | (opcode & 0x0f);
                hdr[1] = 0x80 | payload.length;
                mask.copy(hdr, 2);
            } else if (payload.length < 65536) {
                hdr = Buffer.alloc(8);
                hdr[0] = 0x80 | (opcode & 0x0f);
                hdr[1] = 0x80 | 126;
                hdr.writeUInt16BE(payload.length, 2);
                mask.copy(hdr, 4);
            } else {
                hdr = Buffer.alloc(14);
                hdr[0] = 0x80 | (opcode & 0x0f);
                hdr[1] = 0x80 | 127;
                hdr.writeBigUInt64BE(BigInt(payload.length), 2);
                mask.copy(hdr, 10);
            }
            const masked = Buffer.alloc(payload.length);
            for (let i = 0; i < payload.length; i++) {
                masked[i] = payload[i] ^ mask[i & 3];
            }
            sock.write(Buffer.concat([hdr, masked]));
        };

        let upgraded = false;
        let buf = Buffer.alloc(0);
        let fragChunks: Buffer[] = [];

        sock.on("data", chunk => {
            buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
            if (!upgraded) {
                const idx = buf.indexOf("\r\n\r\n");
                if (idx === -1) return;
                const head = buf.subarray(0, idx).toString("utf8");
                if (!/^HTTP\/1\.[01]\s+101\b/i.test(head)) {
                    done(new Error("WebSocket upgrade failed"));
                    return;
                }
                upgraded = true;
                buf = buf.subarray(idx + 4);
                writeMaskedFrame(0x1, Buffer.from(JSON.stringify({ id: 1, method, params }), "utf8"));
            }

            while (buf.length >= 2) {
                const fin = (buf[0] & 0x80) !== 0;
                const opcode = buf[0] & 0x0f;
                const isMasked = (buf[1] & 0x80) !== 0;
                let payloadLen = buf[1] & 0x7f;
                let offset = 2;
                if (payloadLen === 126) {
                    if (buf.length < 4) return;
                    payloadLen = buf.readUInt16BE(2);
                    offset = 4;
                } else if (payloadLen === 127) {
                    if (buf.length < 10) return;
                    payloadLen = Number(buf.readBigUInt64BE(2));
                    offset = 10;
                }
                const maskLen = isMasked ? 4 : 0;
                if (buf.length < offset + maskLen + payloadLen) return;
                let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
                if (isMasked) {
                    const maskKey = buf.subarray(offset, offset + 4);
                    const unmasked = Buffer.alloc(payloadLen);
                    for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ maskKey[i & 3];
                    payload = unmasked;
                }
                buf = buf.subarray(offset + maskLen + payloadLen);

                if (opcode === 0x8) {
                    done(new Error("WebSocket closed before response"));
                    return;
                }
                if (opcode === 0x9) {
                    writeMaskedFrame(0xa, payload);
                    continue;
                }
                if (opcode === 0xa) continue;

                if (opcode === 0x1 || opcode === 0x0) {
                    fragChunks.push(payload);
                    if (fin) {
                        const text = Buffer.concat(fragChunks).toString("utf8");
                        fragChunks = [];
                        try {
                            const parsed = JSON.parse(text);
                            if (parsed && parsed.id === 1) {
                                if (parsed.error) {
                                    done(new Error(parsed.error.message || JSON.stringify(parsed.error)));
                                } else {
                                    done(null, parsed.result);
                                }
                                return;
                            }
                        } catch {}
                    }
                }
            }
        });

        sock.on("error", err => done(err));
        sock.on("close", () => done(new Error("CDP socket closed")));
    });
}

function bringYouTubeWindowToFront() {
    if (!youtubeWin || youtubeWin.isDestroyed()) return;
    try {
        if ((youtubeWin as any).isMinimized?.()) (youtubeWin as any).restore?.();
        try { (app as any).focus?.({ steal: true }); } catch {}
        youtubeWin.show();
        (youtubeWin as any).moveTop?.();
        (youtubeWin as any).setAlwaysOnTop?.(true, "screen-saver");
        youtubeWin.focus();
        setTimeout(() => {
            try { (youtubeWin as any)?.setAlwaysOnTop?.(false); } catch {}
        }, 300);
    } catch {}
}

function getYouTubeSessionBackupPath(): string {
    return path.join(getDataDir(), "yt-session-cookies.json");
}

function clearYouTubeSessionBackup() {
    try {
        const p = getYouTubeSessionBackupPath();
        if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
    try {
        const txt = getYouTubeCookiesPath();
        if (fs.existsSync(txt)) fs.unlinkSync(txt);
    } catch {}
}

async function saveYouTubeSessionBackup(ses: any): Promise<boolean> {
    if (!ses?.cookies) return false;
    try {
        const all = await ses.cookies.get({});
        const relevant: StoredYouTubeCookie[] = (all || [])
            .filter((c: any) => isRelevantYouTubeDomain(String(c.domain || "")))
            .map((c: any) => ({
                domain: String(c.domain || ""),
                path: String(c.path || "/"),
                name: String(c.name || ""),
                value: String(c.value || ""),
                secure: Boolean(c.secure),
                httpOnly: Boolean(c.httpOnly),
                sameSite: c.sameSite ? mapCdpSameSite(String(c.sameSite)) : undefined,
                expirationDate: typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate) ? c.expirationDate : undefined
            }));
        if (!hasStoredYouTubeAuthCookies(relevant)) return false;
        fs.mkdirSync(getDataDir(), { recursive: true });
        fs.writeFileSync(getYouTubeSessionBackupPath(), JSON.stringify({
            savedAt: Date.now(),
            cookies: relevant
        }), "utf8");
        return true;
    } catch {
        return false;
    }
}

async function restoreYouTubeSessionBackupIfNeeded(ses: any): Promise<boolean> {
    if (!ses?.cookies) return false;
    try {
        if (await hasSessionYouTubeAuth(ses)) return false;
        const p = getYouTubeSessionBackupPath();
        if (!fs.existsSync(p)) return false;
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        const list = Array.isArray(parsed?.cookies) ? parsed.cookies as StoredYouTubeCookie[] : [];
        if (list.length === 0) return false;
        const restored = await applyCookiesToYouTubeSession(ses, list, { clearExisting: false });
        if (restored > 0) {
            appendRuntimeLog(`[yt-login] Restored ${restored} saved YouTube session cookies from backup`);
            return true;
        }
    } catch {}
    return false;
}

function resolveDefaultBrowserExecutableWin(): Promise<string | null> {
    if (process.platform !== "win32") return Promise.resolve(null);
    return new Promise(resolve => {
        execFile(
            "reg",
            ["query", "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice", "/v", "ProgId"],
            { timeout: 2500, windowsHide: true },
            (_err, stdout) => {
                const m = /ProgId\s+REG_SZ\s+([^\r\n]+)/i.exec(String(stdout || ""));
                const progId = m ? m[1].trim() : "";
                if (!progId) return resolve(null);
                execFile(
                    "reg",
                    ["query", `HKCR\\${progId}\\shell\\open\\command`, "/ve"],
                    { timeout: 2500, windowsHide: true },
                    (_err2, stdout2) => {
                        const raw = String(stdout2 || "");
                        const quoted = /"([^"]+\.exe)"/i.exec(raw);
                        if (quoted && fs.existsSync(quoted[1])) return resolve(quoted[1]);
                        const plain = /([A-Za-z]:\\[^\r\n"]+\.exe)/i.exec(raw);
                        if (plain && fs.existsSync(plain[1])) return resolve(plain[1]);
                        resolve(null);
                    }
                );
            }
        );
    });
}

async function findChromiumBrowserForAuth(): Promise<{ exePath: string; name: string } | null> {
    if (process.platform === "win32") {
        const defExe = await resolveDefaultBrowserExecutableWin();
        if (defExe) {
            const base = path.basename(defExe).toLowerCase();
            if (base === "chrome.exe" || base === "msedge.exe" || base === "brave.exe" || base === "vivaldi.exe" || base === "opera.exe") {
                return { exePath: defExe, name: base };
            }
        }
        const pf = process.env.ProgramFiles || "C:\\Program Files";
        const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
        const local = process.env.LOCALAPPDATA || "";
        const candidates = [
            path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
            path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
            path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
            path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
            path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
            path.join(local, "Microsoft", "Edge", "Application", "msedge.exe"),
            path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            path.join(pf86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            path.join(local, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            path.join(local, "Vivaldi", "Application", "vivaldi.exe"),
            path.join(pf, "Vivaldi", "Application", "vivaldi.exe"),
            path.join(local, "Chromium", "Application", "chrome.exe")
        ];
        for (const p of candidates) {
            if (p && fs.existsSync(p)) {
                return { exePath: p, name: path.basename(p).toLowerCase() };
            }
        }
        return null;
    }

    if (process.platform === "darwin") {
        const macCandidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Chromium.app/Contents/MacOS/Chromium"
        ];
        for (const p of macCandidates) {
            if (fs.existsSync(p)) return { exePath: p, name: path.basename(p) };
        }
        return null;
    }

    const linuxCandidates = [
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/microsoft-edge",
        "/usr/bin/brave-browser"
    ];
    for (const p of linuxCandidates) {
        if (fs.existsSync(p)) return { exePath: p, name: path.basename(p) };
    }
    return null;
}

function isYouTubeLoginCompleteUrl(rawUrl: string): boolean {
    if (!rawUrl) return false;
    try {
        const u = new URL(rawUrl);
        const host = u.hostname.toLowerCase();
        if (host !== "www.youtube.com" && host !== "youtube.com" && host !== "m.youtube.com") {
            return false;
        }
        const p = u.pathname.toLowerCase();
        if (
            p.startsWith("/signin") ||
            p.startsWith("/servicelogin") ||
            p.startsWith("/logout") ||
            p.startsWith("/channel_switcher") ||
            p.startsWith("/account_transfer") ||
            p.startsWith("/verify") ||
            p.startsWith("/oops")
        ) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

async function closeIsolatedAuthBrowser(session: ActiveYouTubeAuthSession) {
    if (session.pollTimer) {
        clearInterval(session.pollTimer);
        session.pollTimer = null;
    }
    try {
        const ver = await httpGetJson<{ webSocketDebuggerUrl?: string }>(`http://127.0.0.1:${session.port}/json/version`, 1200);
        if (ver?.webSocketDebuggerUrl) {
            await cdpSendCommand(ver.webSocketDebuggerUrl, "Browser.close", {}, 1500).catch(() => {});
        }
    } catch {}
    setTimeout(() => {
        try {
            if (!session.child.killed && session.child.exitCode === null) {
                session.child.kill();
            }
        } catch {}
    }, 650);
    setTimeout(() => cleanupTempProfileDir(session.tmpProfileDir), 450);
}

function cancelActiveYouTubeAuthSession() {
    const sess = activeYtAuthSession;
    if (!sess) return;
    activeYtAuthSession = null;
    sess.cancelled = true;
    if (sess.pollTimer) {
        clearInterval(sess.pollTimer);
        sess.pollTimer = null;
    }
    void closeIsolatedAuthBrowser(sess);
}

async function startIsolatedYouTubeLogin() {
    if (!youtubeWin || youtubeWin.isDestroyed()) return;

    // Never spawn duplicate popups or disturb an already-open login popup
    if (activeYtAuthSession && !activeYtAuthSession.cancelled && !activeYtAuthSession.completing) {
        return;
    }

    const setStatus = (msg: string, isErr = false) => {
        void youtubeWin?.webContents?.executeJavaScript?.(`window.__ccSetLoginStatus?.(${JSON.stringify(msg)}, ${isErr ? "true" : "false"})`).catch(() => {});
    };

    void youtubeWin.webContents.executeJavaScript(`window.__ccOpenLoginModal?.();`).catch(() => {});

    const browser = await findChromiumBrowserForAuth();
    if (!browser) {
        setStatus("No se encontró Chrome, Edge ni Brave instalado para iniciar sesión de forma segura.", true);
        appendRuntimeLog("[yt-login] No Chromium-based browser found for isolated auth popup");
        return;
    }

    let port: number;
    let tmpProfileDir: string;
    try {
        port = await findFreeLoopbackPort();
        tmpProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "cinemacord-yt-auth-"));
        // Empty "First Run" file suppresses Edge/Chrome first-run welcome & import dialogs cleanly
        try { fs.writeFileSync(path.join(tmpProfileDir, "First Run"), "", "utf8"); } catch {}
    } catch (err: any) {
        setStatus(`Error preparando ventana de inicio de sesión: ${err?.message || err}`, true);
        return;
    }

    cleanupStaleAuthProfiles();

    const popupW = 500;
    const popupH = 680;
    let popupX = 240;
    let popupY = 120;
    try {
        const b = youtubeWin.getBounds();
        popupX = Math.max(40, Math.round(b.x + (b.width - popupW) / 2));
        popupY = Math.max(40, Math.round(b.y + (b.height - popupH) / 2));
    } catch {}

    const args = [
        `--app=${YT_ISOLATED_LOGIN_URL}`,
        `--user-data-dir=${tmpProfileDir}`,
        `--remote-debugging-port=${port}`,
        `--window-size=${popupW},${popupH}`,
        `--window-position=${popupX},${popupY}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync"
    ];

    let child: ChildProcess;
    try {
        child = spawn(browser.exePath, args, {
            detached: false,
            stdio: "ignore",
            windowsHide: false
        });
    } catch (err: any) {
        cleanupTempProfileDir(tmpProfileDir);
        setStatus(`No se pudo abrir la ventana de inicio de sesión: ${err?.message || err}`, true);
        return;
    }

    const sessionId = ++ytAuthSessionSeq;
    const authSess: ActiveYouTubeAuthSession = {
        id: sessionId,
        port,
        tmpProfileDir,
        child,
        pollTimer: null,
        completing: false,
        cancelled: false,
        startedAt: Date.now(),
        probeInFlight: false
    };
    activeYtAuthSession = authSess;
    appendRuntimeLog(`[yt-login] Launched isolated single-account popup via ${browser.name} on CDP port ${port}`);

    child.once("exit", () => {
        if (authSess.pollTimer) {
            clearInterval(authSess.pollTimer);
            authSess.pollTimer = null;
        }
        setTimeout(() => cleanupTempProfileDir(authSess.tmpProfileDir), 400);
        if (activeYtAuthSession === authSess) {
            activeYtAuthSession = null;
        }
        if (!authSess.completing && !authSess.cancelled) {
            appendRuntimeLog("[yt-login] Isolated login popup closed by user");
            void youtubeWin?.webContents?.executeJavaScript?.(`window.__ccCloseLoginModal?.();`).catch(() => {});
        }
    });

    // Calm background observer: only queries lightweight loopback /json/list (never attaches to page during login,
    // never steals focus, never interrupts before YouTube finishes signing in).
    authSess.pollTimer = setInterval(() => {
        if (activeYtAuthSession !== authSess || authSess.cancelled || authSess.completing || authSess.probeInFlight) {
            return;
        }
        if (Date.now() - authSess.startedAt > 600_000) {
            cancelActiveYouTubeAuthSession();
            void youtubeWin?.webContents?.executeJavaScript?.(`window.__ccCloseLoginModal?.();`).catch(() => {});
            return;
        }
        authSess.probeInFlight = true;
        void (async () => {
            try {
                const targets = await httpGetJson<Array<{ type?: string; url?: string }>>(
                    `http://127.0.0.1:${authSess.port}/json/list`,
                    1500
                );
                const pageDone = (targets || []).some(t => t.type === "page" && isYouTubeLoginCompleteUrl(String(t.url || "")));
                if (!pageDone) return;

                const ver = await httpGetJson<{ webSocketDebuggerUrl?: string }>(
                    `http://127.0.0.1:${authSess.port}/json/version`,
                    1500
                );
                if (!ver?.webSocketDebuggerUrl) return;

                const firstRead = await cdpSendCommand(ver.webSocketDebuggerUrl, "Storage.getCookies", {}, 3500);
                const firstStored = convertCdpCookiesToStored(firstRead?.cookies || []);
                if (!hasStoredYouTubeAuthCookies(firstStored)) return;

                // Auth confirmed on YouTube home! Wait briefly for initial YouTube response cookies to settle, then finish.
                authSess.completing = true;
                if (authSess.pollTimer) {
                    clearInterval(authSess.pollTimer);
                    authSess.pollTimer = null;
                }
                if (activeYtAuthSession === authSess) {
                    activeYtAuthSession = null;
                }

                setStatus("Inicio de sesión completado. Aplicando tu cuenta...");
                await new Promise(r => setTimeout(r, 350));

                let finalStored = firstStored;
                try {
                    const finalRead = await cdpSendCommand(ver.webSocketDebuggerUrl, "Storage.getCookies", {}, 3500);
                    const converted = convertCdpCookiesToStored(finalRead?.cookies || []);
                    if (hasStoredYouTubeAuthCookies(converted)) {
                        finalStored = converted;
                    }
                } catch {}

                // Close ONLY the isolated login popup window automatically
                await cdpSendCommand(ver.webSocketDebuggerUrl, "Browser.close", {}, 1500).catch(() => {});
                setTimeout(() => {
                    try {
                        if (!authSess.child.killed && authSess.child.exitCode === null) {
                            authSess.child.kill();
                        }
                    } catch {}
                }, 600);
                setTimeout(() => cleanupTempProfileDir(authSess.tmpProfileDir), 500);

                if (youtubeWin && !youtubeWin.isDestroyed()) {
                    const ses = (youtubeWin.webContents as any)?.session;
                    const count = await applyCookiesToYouTubeSession(ses, finalStored, { clearExisting: true });
                    appendRuntimeLog(`[yt-login] Single-account login completed (${count} cookies imported)`);
                    void saveYouTubeSessionBackup(ses).catch(() => {});
                    await youtubeWin.loadURL("https://www.youtube.com/");
                    bringYouTubeWindowToFront();
                    setTimeout(() => exportYouTubeCookies().catch(() => {}), 1200);
                }
            } catch {
                // Browser still booting or closing; ignore quietly
            } finally {
                authSess.probeInFlight = false;
            }
        })();
    }, 350);
}

async function handleYouTubeHashAction(url: string) {
    if (!youtubeWin || youtubeWin.isDestroyed()) return;

    // Strip internal hash cleanly so Back navigation never retriggers login modal
    void youtubeWin.webContents.executeJavaScript(
        `try { if (location.hash.startsWith('#cc-yt-')) history.replaceState(null, '', location.pathname + location.search); } catch {}`
    ).catch(() => {});

    if (url.includes("#cc-yt-cancel-login")) {
        cancelActiveYouTubeAuthSession();
        return;
    }

    if (url.includes("#cc-yt-start-login")) {
        await startIsolatedYouTubeLogin();
    }
}

export async function openYouTubeWindow(
    _: IpcMainInvokeEvent,
    hostName: string,
    bounds?: { x?: number; y?: number; width?: number; height?: number; }
) {
    lastHostName = hostName || "Host";
    lastSelectedYouTubeVideoKey = "";
    ensureBridgeIpcRegistered();
    void ensureDaemonStarted().catch(() => {});

    const win = getMainDiscordWindow();
    if (!win) throw new Error("No se encontró la ventana principal de Discord.");

    // Warm window reuse: instant 0ms return to YouTube catalog with active session intact!
    if (youtubeWin && !youtubeWin.isDestroyed()) {
        try {
            if (bounds) {
                youtubeWin.setBounds({
                    x: bounds.x ?? youtubeWinBounds?.x ?? Math.round((win.getBounds().width - 1120) / 2),
                    y: bounds.y ?? youtubeWinBounds?.y ?? Math.round((win.getBounds().height - 740) / 2),
                    width: bounds.width ?? 1120,
                    height: bounds.height ?? 740
                });
            }
            const curUrl = youtubeWin.webContents.getURL?.() || "";
            if (isYouTubeCatalogUrl(curUrl)) {
                bringYouTubeWindowToFront();
                return { ok: true, seq: bridgeSeq };
            }
            bringYouTubeWindowToFront();
            void youtubeWin.loadURL("https://www.youtube.com/").catch(() => {});
            return { ok: true, seq: bridgeSeq };
        } catch {}
    }

    const iconFile = process.platform === "win32" ? "cinemacord.ico" : "cinemacord.png";
    const iconPath = [
        path.join(__dirname, iconFile),
        path.join(__dirname, "cinemacord.png"),
        path.join(process.cwd(), "installer", "assets", iconFile),
        path.join(process.cwd(), "installer", "assets", "cinemacord.png")
    ].find(p => fs.existsSync(p));

    // Create clean native BrowserWindow with persistent partition (Zen dark styling)
    youtubeWin = new BrowserWindow({
        x: bounds?.x ?? youtubeWinBounds?.x ?? Math.round((win.getBounds().width - 1120) / 2),
        y: bounds?.y ?? youtubeWinBounds?.y ?? Math.round((win.getBounds().height - 740) / 2),
        width: bounds?.width ?? 1120,
        height: bounds?.height ?? 740,
        minWidth: 900,
        minHeight: 600,
        backgroundColor: "#0d0f16",
        autoHideMenuBar: true,
        icon: iconPath,
        title: "CinemaCord — YouTube",
        show: false,
        webPreferences: {
            partition: "persist:cinemacord-youtube",
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            spellcheck: false
        }
    });

    // Save bounds only when not maximized (maximized bounds on Windows have negative offsets)
    const saveNormalBounds = () => {
        try {
            if (youtubeWin && !youtubeWin.isDestroyed() && !(youtubeWin as any).isMaximized?.()) {
                youtubeWinBounds = youtubeWin.getBounds();
            }
        } catch {}
    };
    youtubeWin.on("move", saveNormalBounds);
    youtubeWin.on("resize", saveNormalBounds);
    const triggerGridReflow = () => {
        setTimeout(() => {
            void youtubeWin?.webContents?.executeJavaScript?.(`window.dispatchEvent(new Event('resize'));`).catch(() => {});
        }, 80);
    };
    youtubeWin.on("maximize", triggerGridReflow);
    youtubeWin.on("unmaximize", triggerGridReflow);

    // Clean Chrome Desktop UA matching Discord's exact Chromium version
    const cleanUa = getCleanChromeUserAgent(youtubeWin.webContents.getUserAgent?.() || "");
    try { youtubeWin.webContents.setUserAgent?.(cleanUa); } catch {}
    const ytSession = (youtubeWin.webContents as any)?.session;
    ensureYouTubeSessionStealth(ytSession, cleanUa);
    ensureYouTubeAdblock(ytSession);
    ensureYouTubeAdblock((win.webContents as any)?.session);

    // Register navigation handlers for video detection & auth interception
    registerYouTubeNavHandlers();

    const applyZenYouTube = () => {
        try {
            const cur = youtubeWin?.webContents?.getURL?.() || "";
            if (/youtube\.com/i.test(cur)) {
                void youtubeWin?.webContents?.insertCSS?.(ZEN_YOUTUBE_CSS).catch(() => {});
                void youtubeWin?.webContents?.executeJavaScript?.(ZEN_YT_ADSKIP_JS).catch(() => {});
                void youtubeWin?.webContents?.executeJavaScript?.(ZEN_YT_LOGIN_INTERCEPT_JS).catch(() => {});
            }
        } catch {}
    };

    youtubeWin.webContents.on("will-navigate", (e: any, navUrl: string) => {
        if (/logout|signout/i.test(navUrl || "")) {
            clearYouTubeSessionBackup();
            return;
        }
        if (/^https:\/\/accounts\.google\.com\//i.test(navUrl || "")) {
            e.preventDefault();
            void startIsolatedYouTubeLogin();
        }
    });

    youtubeWin.webContents.on("dom-ready", applyZenYouTube);
    youtubeWin.webContents.on("did-navigate-in-page", (_e: any, navUrl: string) => {
        if (/#cc-yt-(start-login|cancel-login)/i.test(navUrl || "")) {
            void handleYouTubeHashAction(navUrl);
            return;
        }
        applyZenYouTube();
    });

    // Keep window warm on close so reopening is instant; allow real close on app quit
    youtubeWin.on("close", (e: any) => {
        cancelActiveYouTubeAuthSession();
        if (isAppQuitting) return;
        if (youtubeWin && !youtubeWin.isDestroyed()) {
            e.preventDefault();
            hideYouTubeWindowKeepWarm(false);
        }
    });

    youtubeWin.on("closed", () => {
        cancelActiveYouTubeAuthSession();
        youtubeWin = null;
        youtubeNavHandlerRegistered = false;
    });

    youtubeWin.webContents.on("did-fail-load", (_e: any, _code: number, _desc: string, _url: string) => {
        appendRuntimeLog(`YouTube window load failed: ${_url}`);
    });

    let initialShown = false;
    const showInitialWindow = () => {
        if (initialShown || !youtubeWin || youtubeWin.isDestroyed()) return;
        initialShown = true;
        if (!activeYtAuthSession) {
            bringYouTubeWindowToFront();
        }
    };
    youtubeWin.on("ready-to-show", showInitialWindow);

    youtubeWin.webContents.on("did-finish-load", () => {
        const cur = youtubeWin?.webContents?.getURL?.() || "";
        if (!cur || cur === "about:blank") return;
        applyZenYouTube();
        showInitialWindow();
    });

    // Restore persisted single-account backup ONLY if partition doesn't already have active session (< 5ms)
    await restoreYouTubeSessionBackupIfNeeded(ytSession);

    // Load YouTube directly with active session immediately
    void youtubeWin.loadURL("https://www.youtube.com/").catch(() => {});

    // Export cookies in background if needed by fallback tools
    setTimeout(() => exportYouTubeCookies().catch(() => {}), 2500);

    return { ok: true, seq: bridgeSeq };
}

export async function closeYouTubeWindow(_: IpcMainInvokeEvent) {
    closeYouTubeWindowInternal();
    return { ok: true };
}

export async function getYouTubeCookies(_: IpcMainInvokeEvent): Promise<{ cookiesPath: string }> {
    const cookiesPath = await exportYouTubeCookies();
    return { cookiesPath };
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
    void daemonRequest("/control/tunnel/prewarm", { method: "POST", timeoutMs: 4000 }).catch(() => {});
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

export async function youtubeSearch(
    _: IpcMainInvokeEvent,
    query: string
): Promise<YouTubeSearchResult[]> {
    const res = await daemonRequest<{ results: YouTubeSearchResult[] }>("/control/youtube/search", {
        body: { query },
        timeoutMs: 40_000
    });
    return res?.results ?? [];
}

function watchTunnelReadyForRoom(roomToken: string, roomTitle: string, roomPoster: string, streamMode: StreamShareMode = "tunnel") {
    void (async () => {
        for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 2000));
            try {
                const st = await daemonRequest<{ tunnel?: TunnelState; room?: CinemaRoomSnapshot | null; }>("/control/status", { timeoutMs: 4000 });
                if (!st?.room || st.room.token !== roomToken) return;
                const base = st.tunnel?.running ? (st.tunnel?.publicUrl || "") : "";
                const roomUrl = st.room.publicUrl || "";
                const fullUrl = (roomUrl && /^https:\/\//i.test(roomUrl))
                    ? roomUrl
                    : (base && /^https:\/\//i.test(base)
                        ? `${base.replace(/\/+$/, "")}/cinema/${encodeURIComponent(roomToken)}`
                        : "");
                if (fullUrl) {
                    syncNamedTunnelCsp(base || fullUrl);
                    pushBridgeEvent({
                        kind: "tunnel-ready",
                        data: {
                            token: roomToken,
                            publicUrl: fullUrl,
                            title: st.room.media?.title || roomTitle,
                            poster: st.room.media?.poster || roomPoster,
                            streamMode
                        }
                    });
                    return;
                }
            } catch {}
        }
    })();
}

export async function startCinemaFromYouTube(
    _: IpcMainInvokeEvent,
    hostName: string,
    videoId: string,
    ensurePublicTunnel = true
): Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }> {
    const res = await daemonRequest<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>("/control/youtube/start", {
        body: { videoId, hostName, ensurePublicTunnel },
        timeoutMs: 90_000
    });
    if (res?.tunnel?.publicUrl) {
        syncNamedTunnelCsp(res.tunnel.publicUrl);
    } else if (ensurePublicTunnel && res?.snapshot?.token && !res.snapshot.publicUrl) {
        watchTunnelReadyForRoom(
            res.snapshot.token,
            res.snapshot.media?.title || "YouTube",
            res.snapshot.media?.poster || "",
            "tunnel"
        );
    }
    return res;
}

export async function startYouTubeSyncRoom(
    _: IpcMainInvokeEvent,
    hostName: string,
    videoId: string,
    title?: string,
    thumbnail?: string,
    ensurePublicTunnel = true
): Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }> {
    const win = getMainDiscordWindow();
    if (win) ensureYouTubeAdblock((win.webContents as any)?.session);
    const res = await daemonRequest<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>("/control/youtube/sync-start", {
        body: { videoId, hostName, title, thumbnail, ensurePublicTunnel },
        timeoutMs: 20_000
    });
    if (res?.tunnel?.publicUrl) {
        syncNamedTunnelCsp(res.tunnel.publicUrl);
    } else if (ensurePublicTunnel && res?.snapshot?.token && !res.snapshot.publicUrl) {
        watchTunnelReadyForRoom(
            res.snapshot.token,
            res.snapshot.media?.title || title || "YouTube",
            res.snapshot.media?.poster || thumbnail || "",
            "tunnel"
        );
    }
    return res;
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

export async function getIrohTicket(_: IpcMainInvokeEvent) {
    try {
        return await daemonRequest<{
            enabled: boolean;
            alpn?: string;
            endpointId?: string;
            ticket?: string;
            error?: string;
        }>("/control/iroh/start", { method: "POST", timeoutMs: 8000 });
    } catch (e: any) {
        return { enabled: false, error: e?.message || String(e) };
    }
}

export async function joinIrohRoom(_: IpcMainInvokeEvent, ticket: string) {
    try {
        return await daemonRequest<{
            ok: boolean;
            session?: {
                sessionId: string;
                mode: string;
                rttMs?: number | null;
                localBaseUrl: string;
            };
            error?: string;
        }>("/control/iroh/join", {
            body: { ticket },
            timeoutMs: 20_000
        });
    } catch (e: any) {
        return { ok: false, error: e?.message || String(e) };
    }
}

export async function leaveIrohSession(_: IpcMainInvokeEvent, sessionId: string) {
    await daemonRequest("/control/iroh/leave", {
        body: { sessionId },
        timeoutMs: 4000
    }).catch(() => {});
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
let pipPopoutCloseReason: "dock" | "close" | "back-youtube" | "silent" = "dock";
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
    ipcMain.on("cinemacord:pip-back-youtube", () => {
        if (!pipPopoutWin || pipPopoutWin.isDestroyed()) return;
        pipPopoutCloseReason = "back-youtube";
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

export interface FirewallStatus {
    supported: boolean;
    allowed: boolean;
}

function escapePsSingleQuoted(value: string): string {
    return value.replace(/'/g, "''");
}

function runPowerShellReadOnly(script: string, timeoutMs = 10000): Promise<string> {
    return new Promise(resolve => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", script],
            { windowsHide: true, timeout: timeoutMs },
            (err, stdout) => {
                if (err) {
                    resolve("");
                    return;
                }
                resolve(String(stdout || "").trim());
            }
        );
    });
}

export async function checkFirewallStatus(_?: IpcMainInvokeEvent): Promise<FirewallStatus> {
    if (process.platform !== "win32") {
        return { supported: false, allowed: true };
    }
    const binPath = findDaemonBinary();
    if (!binPath) {
        return { supported: true, allowed: false };
    }
    const escaped = escapePsSingleQuoted(path.resolve(binPath));
    const script = [
        `$p = [System.IO.Path]::GetFullPath('${escaped}')`,
        "$filters = @(Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue)",
        "$rules = @($filters | Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' })",
        "$hasBlock = [bool]($rules | Where-Object { $_.Action -eq 'Block' })",
        "$allowRules = @($rules | Where-Object { $_.Action -eq 'Allow' })",
        "$hasTcp = [bool]($allowRules | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue | Where-Object { $_.Protocol -eq 'TCP' })",
        "$hasUdp = [bool]($allowRules | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue | Where-Object { $_.Protocol -eq 'UDP' })",
        "if ((-not $hasBlock) -and $hasTcp -and $hasUdp) { 'ALLOW' } else { 'MISSING' }"
    ].join("; ");
    const out = await runPowerShellReadOnly(script);
    return { supported: true, allowed: out === "ALLOW" };
}

export async function allowInFirewall(_?: IpcMainInvokeEvent): Promise<FirewallStatus> {
    if (process.platform !== "win32") {
        return { supported: false, allowed: true };
    }
    const binPath = findDaemonBinary();
    if (!binPath) {
        return { supported: true, allowed: false };
    }
    const escaped = escapePsSingleQuoted(path.resolve(binPath));
    const elevatedScript = [
        `$p = [System.IO.Path]::GetFullPath('${escaped}')`,
        "Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.Direction -eq 'Inbound' } | Remove-NetFirewallRule -ErrorAction SilentlyContinue",
        "Remove-NetFirewallRule -DisplayName 'CinemaCord (TCP)','CinemaCord (UDP)' -ErrorAction SilentlyContinue",
        "New-NetFirewallRule -DisplayName 'CinemaCord (TCP)' -Direction Inbound -Action Allow -Protocol TCP -Program $p -Profile Any -Enabled True | Out-Null",
        "New-NetFirewallRule -DisplayName 'CinemaCord (UDP)' -Direction Inbound -Action Allow -Protocol UDP -Program $p -Profile Any -Enabled True | Out-Null"
    ].join("; ");
    const encoded = Buffer.from(elevatedScript, "utf16le").toString("base64");
    const launcher = `Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' -Verb RunAs -Wait`;
    await runPowerShellReadOnly(launcher, 120000);
    return checkFirewallStatus();
}
