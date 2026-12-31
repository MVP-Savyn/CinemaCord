import "./styles.css";

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { copyWithToast, getCurrentChannel, sendMessage } from "@utils/discord";
import definePlugin, { IconComponent } from "@utils/types";
import { React, showToast, UserStore } from "@webpack/common";

import { getInitialPluginLang, PLUGIN_STRINGS, type PluginLang, SETTINGS_I18N } from "./i18n";
import { applySettingsLocale, getPluginLang, onPluginLanguageChange, settings } from "./settings";
import type { CinemaRoomSnapshot, StreamShareMode, StremioServerStatus, TunnelState, YouTubeSearchResult } from "./types";
import { CinemaWebRTCSeeder } from "./webrtc";

const t = () => PLUGIN_STRINGS[getPluginLang()];

const CINEMA_LINK_RE = /https?:\/\/[^\s)"'<>]+\/cinema\/([A-Za-z0-9_-]+)(?:\?[^\s)>\]]*)?(?:#[^\s)>\]]*)?/i;
const CINEMA_P2P_RE = /https?:\/\/[^\s)"'<>]+\/p2p\/?#([^\s)>\]]+)/i;

const webrtcSeeder = new CinemaWebRTCSeeder();

function parseCinemaLink(raw: string): {
    url: string;
    token: string;
    peerId: string | null;
    irohTicket: string | null;
    isWebRtcPage: boolean;
} | null {
    const text = String(raw || "");
    const tunnelMatch = text.match(CINEMA_LINK_RE);
    if (tunnelMatch) {
        const url = tunnelMatch[0];
        const irohMatch = url.match(/#iroh=([A-Za-z0-9_%\-]+)/i);
        let irohTicket: string | null = null;
        if (irohMatch?.[1]) {
            try { irohTicket = decodeURIComponent(irohMatch[1]); } catch { irohTicket = irohMatch[1]; }
        }
        return {
            url,
            token: tunnelMatch[1],
            peerId: null,
            irohTicket,
            isWebRtcPage: false
        };
    }
    const p2pMatch = text.match(CINEMA_P2P_RE);
    if (p2pMatch) {
        try {
            const params = new URLSearchParams(p2pMatch[1]);
            const token = params.get("key") || "";
            const peerId = params.get("peer") || null;
            if (!token || !peerId) return null;
            return {
                url: p2pMatch[0],
                token,
                peerId,
                irohTicket: params.get("iroh") || null,
                isWebRtcPage: true
            };
        } catch {
            return null;
        }
    }
    return null;
}

type BridgeEventEntry = {
    seq?: number;
    kind?: "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "pip-popout-closed" | "pip-presence" | "pip-hud" | "pip-volume" | "rpc-join" | "youtube-video-selected";
    data?: any;
    error?: string;
};

type NativeApi = {
    initCinema: (stremioUrl?: string, autoStartService?: boolean) => Promise<{
        port: number;
        stremio: StremioServerStatus;
        serviceInstalled: boolean;
        tunnel: TunnelState;
        activeRoom: CinemaRoomSnapshot | null;
        hostSecret: string | null;
        savedVolumePercent?: number;
        savedStreamMode?: StreamShareMode;
    }>;
    setRuntimeOptions: (opts: {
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
    }) => Promise<{ ok: boolean; }>;
    openExternalStremioWindow: (hostName: string, ensurePublicTunnel?: boolean, streamMode?: StreamShareMode, targetUrl?: string) => Promise<{ ok: boolean; }>;
    pickLocalMediaFile: () => Promise<{ filePath: string; filename: string; } | null>;
    startCinemaFromLocalFile: (hostName: string, filePath: string, ensurePublicTunnel?: boolean) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    startCinemaFromUrl: (hostName: string, payload: { sourceUrl: string; title?: string; }, ensurePublicTunnel?: boolean, streamMode?: StreamShareMode) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    joinTorrentDirectRoom: (viewerName: string, roomUrl: string) => Promise<{ snapshot: CinemaRoomSnapshot; }>;
    closeViewerMirror: () => Promise<{ ok: boolean; }>;
    pollBridgeEvents: (afterSeq: number) => Promise<BridgeEventEntry[]>;
    getLaunchTelemetry: () => Promise<import("./types").LaunchTelemetry>;
    cancelLaunch: () => Promise<{ ok: boolean; }>;
    getStatus: () => Promise<{ stremio: StremioServerStatus; tunnel: TunnelState; activeRoom: CinemaRoomSnapshot | null; hostSecret: string | null; }>;
    fetchPosterImage: (posterUrl?: string) => Promise<{ base64: string; mime: string; filename: string; } | null>;
    closeCinemaSession: () => Promise<{ ok: boolean; }>;
    checkFirewallStatus: () => Promise<import("./types").FirewallStatus>;
    allowInFirewall: () => Promise<import("./types").FirewallStatus>;
    openPipPopoutWindow: (url: string, opts?: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        aspectRatio?: number;
        title?: string;
        showNetworkHud?: boolean;
        uiLang?: PluginLang;
        turnConfig?: { urls: string; username?: string; credential?: string; } | null;
        subtitlePrefs?: { defaultLang: string; priority1: string; priority2: string; disableOnPriority1Audio?: boolean; } | null;
    }) => Promise<{ ok: boolean; }>;
    updatePipPopoutAspectRatio: (ratio: number) => Promise<{ ok: boolean; }>;
    closePipPopoutWindow: () => Promise<{ ok: boolean; }>;
    // YouTube Watch Together — Native BrowserWindow
    openYouTubeWindow: (hostName: string, bounds?: { x?: number; y?: number; width?: number; height?: number; }) => Promise<{ ok: boolean; seq: number }>;
    closeYouTubeWindow: () => Promise<{ ok: boolean }>;
    getYouTubeCookies: () => Promise<{ cookiesPath: string }>;
    // YouTube Watch Together (legacy DOM modal - kept for fallback)
    youtubeSearch: (query: string) => Promise<YouTubeSearchResult[]>;
    startCinemaFromYouTube: (hostName: string, videoId: string, ensurePublicTunnel?: boolean) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    startYouTubeSyncRoom: (hostName: string, videoId: string, title?: string, thumbnail?: string, ensurePublicTunnel?: boolean) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    getIrohTicket?: () => Promise<{ enabled: boolean; endpointId?: string; ticket?: string; error?: string; }>;
    joinIrohRoom?: (ticket: string) => Promise<{ ok: boolean; session?: { sessionId: string; mode: string; rttMs?: number | null; localBaseUrl: string; }; error?: string; }>;
    leaveIrohSession?: (sessionId: string) => Promise<{ ok: boolean }>;
};

function getNative(): NativeApi | null {
    return (window.VencordNative?.pluginHelpers?.CinemaCord as NativeApi | undefined) ?? null;
}

const CinemaIcon: IconComponent = ({ height = 20, width = 20, className }) => (
    <svg viewBox="0 0 24 24" width={width} height={height} className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="4" width="20" height="16" rx="3" />
        <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none" />
    </svg>
);

function getHostDisplayName(): string {
    const user = UserStore?.getCurrentUser?.();
    return user?.globalName || user?.username || "Host";
}

function getCurrentDiscordProfile(): { name: string; avatar: string; } {
    const user = UserStore?.getCurrentUser?.() as {
        id?: string;
        username?: string;
        globalName?: string;
        avatar?: string | null;
        getAvatarURL?: (guildId?: string, size?: number, canAnimate?: boolean) => string;
    } | undefined;
    const name = String(user?.globalName || user?.username || t().guest).trim().slice(0, 42) || t().guest;
    let avatar = "";
    try {
        if (typeof user?.getAvatarURL === "function") {
            const raw = user.getAvatarURL(undefined, 64, false);
            if (typeof raw === "string" && /^https:\/\/cdn\.discordapp\.com\//i.test(raw)) {
                avatar = raw;
            }
        }
        if (!avatar && user?.id && user?.avatar) {
            const ext = String(user.avatar).startsWith("a_") ? "gif" : "png";
            avatar = `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.${ext}?size=64`;
        } else if (!avatar && user?.id) {
            const idx = Number((BigInt(user.id) >> 22n) % 6n);
            avatar = `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
        }
    } catch {}
    return { name, avatar };
}

const SAVED_VOLUME_STORAGE_KEY = "cinemacord_saved_volume";
let cachedSavedVolume: number | null = null;
let saveVolumeNativeTimer: number | null = null;

function getSavedPlayerVolume(): number {
    if (cachedSavedVolume !== null && Number.isFinite(cachedSavedVolume)) {
        return cachedSavedVolume;
    }
    try {
        const raw = window.localStorage?.getItem(SAVED_VOLUME_STORAGE_KEY);
        if (raw !== null && raw !== "") {
            const n = Number(raw);
            if (Number.isFinite(n) && n >= 0 && n <= 1) {
                cachedSavedVolume = Math.round(n * 100) / 100;
                return cachedSavedVolume;
            }
        }
    } catch {}
    return 0.5;
}

function setSavedPlayerVolume(vol: number, persistToNative = true) {
    const n = Number(vol);
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(0, Math.min(1, Math.round(n * 100) / 100));
    const pct = Math.round(clamped * 100);
    cachedSavedVolume = clamped;
    try { window.localStorage?.setItem(SAVED_VOLUME_STORAGE_KEY, String(clamped)); } catch {}
    if (persistToNative) {
        if (saveVolumeNativeTimer !== null) window.clearTimeout(saveVolumeNativeTimer);
        saveVolumeNativeTimer = window.setTimeout(() => {
            saveVolumeNativeTimer = null;
            void getNative()?.setRuntimeOptions?.({ savedVolumePercent: pct }).catch(() => {});
        }, 200);
    }
}

function getSubtitlePrefs(): { defaultLang: string; priority1: string; priority2: string; disableOnPriority1Audio: boolean; } {
    return {
        defaultLang: String(settings.store.defaultSubtitleLanguage || "off"),
        priority1: String(settings.store.languagePriority1 || "Español"),
        priority2: String(settings.store.languagePriority2 || "English"),
        disableOnPriority1Audio: settings.store.disableSubsIfPriority1Audio !== false
    };
}

function appendViewerProfileParams(rawUrl: string, includeSavedVolume = false): string {
    try {
        const u = new URL(rawUrl);
        const prof = getCurrentDiscordProfile();
        const subPrefs = getSubtitlePrefs();
        if (prof.name) u.searchParams.set("vn", prof.name);
        if (prof.avatar) u.searchParams.set("va", prof.avatar);
        u.searchParams.set("lang", getPluginLang());
        u.searchParams.set("subdef", subPrefs.defaultLang);
        u.searchParams.set("subp1", subPrefs.priority1);
        u.searchParams.set("subp2", subPrefs.priority2);
        u.searchParams.set("subnop1", subPrefs.disableOnPriority1Audio ? "1" : "0");
        if (includeSavedVolume) u.searchParams.set("vol", String(getSavedPlayerVolume()));
        return u.toString();
    } catch {
        return rawUrl;
    }
}

/* ============================================================================
 * Discord Rich Presence (Watching + Poster + Live Progress + Viewers + Join Button)
 * ==========================================================================*/
const CINEMACORD_RPC_APP_ID = "1026525568344264724";

type PresencePayload = {
    title?: string;
    subtitle?: string;
    poster?: string;
    positionSec?: number;
    durationSec?: number;
    paused?: boolean;
    viewers?: number;
    publicUrl?: string;
    token?: string;
};

const rpcPosterAssetCache = new Map<string, string>();
let rpcActive = false;
let rpcLastKey = "";
let rpcLastSentAtMs = 0;
let rpcLastBasePosSec = 0;
let rpcLastPaused = true;
let rpcLatestPayload: PresencePayload | null = null;

function getVencordWebpack(): any {
    return (window as unknown as { Vencord?: { Webpack?: any; }; }).Vencord?.Webpack;
}

function getFluxDispatcher(): { dispatch?: (action: any) => void; } | null {
    const wp = getVencordWebpack();
    return wp?.Common?.FluxDispatcher || null;
}

async function resolveRpcPosterAsset(posterUrl?: string): Promise<string | undefined> {
    const raw = String(posterUrl || "").trim();
    if (!raw || !/^https?:\/\//i.test(raw)) return undefined;
    if (rpcPosterAssetCache.has(raw)) {
        const cached = rpcPosterAssetCache.get(raw) || "";
        return cached || undefined;
    }
    try {
        const wp = getVencordWebpack();
        const assetUtils = wp?.Common?.ApplicationAssetUtils || wp?.findByProps?.("fetchAssetIds");
        if (assetUtils && typeof assetUtils.fetchAssetIds === "function") {
            const ids = await assetUtils.fetchAssetIds(CINEMACORD_RPC_APP_ID, [raw]);
            const resolved = Array.isArray(ids) && typeof ids[0] === "string" ? ids[0] : "";
            if (resolved) {
                rpcPosterAssetCache.set(raw, resolved);
                return resolved;
            }
        }
    } catch {}
    rpcPosterAssetCache.set(raw, "");
    return undefined;
}

function buildRpcJoinButtonUrl(rawPublicUrl?: string): string | null {
    const base = String(rawPublicUrl || activityState.shareUrl || "").trim();
    if (!/^https:\/\/[^\s]+\/cinema\/[A-Za-z0-9_-]+/i.test(base)) return null;
    try {
        const u = new URL(base);
        u.searchParams.set("rpc", "1");
        return u.toString();
    } catch {
        return null;
    }
}

function clearCinemaRichPresence() {
    rpcLatestPayload = null;
    if (!rpcActive) return;
    rpcActive = false;
    rpcLastKey = "";
    rpcLastSentAtMs = 0;
    try {
        getFluxDispatcher()?.dispatch?.({
            type: "LOCAL_ACTIVITY_UPDATE",
            activity: null,
            socketId: "CinemaCord"
        });
    } catch {}
}

async function updateCinemaRichPresence(payload: PresencePayload, force = false) {
    if (!settings.store.enableRichPresence || !activityState.joined) {
        clearCinemaRichPresence();
        return;
    }
    rpcLatestPayload = { ...(rpcLatestPayload || {}), ...payload };
    const p = rpcLatestPayload;
    const now = Date.now();
    const title = String(p.title || activityState.title || "CinemaCord").trim().slice(0, 100);
    const subtitle = String(p.subtitle || "").trim().slice(0, 40);
    const details = (subtitle ? `${title} · ${subtitle}` : title).slice(0, 128);
    const poster = String(p.poster || activityState.poster || "").trim();
    const posSec = Math.max(0, Number(p.positionSec || 0));
    const durSec = Math.max(0, Number(p.durationSec || 0));
    const paused = Boolean(p.paused);
    const viewers = Math.max(1, Math.floor(Number(p.viewers || 1)));
    const token = String(p.token || activityState.token || "room");
    const joinUrl = buildRpcJoinButtonUrl(p.publicUrl || activityState.shareUrl);

    const elapsedSinceLast = (now - rpcLastSentAtMs) / 1000;
    const predictedPos = rpcLastPaused ? rpcLastBasePosSec : (rpcLastBasePosSec + elapsedSinceLast);
    const driftSec = Math.abs(posSec - predictedPos);
    const key = `${details}|${poster}|${paused ? 1 : 0}|${viewers}|${Math.round(durSec)}|${joinUrl || ""}`;

    if (!force && rpcActive && key === rpcLastKey && driftSec < 3.5) {
        return;
    }
    if (!force && rpcActive && now - rpcLastSentAtMs < 2500 && key === rpcLastKey) {
        return;
    }

    const largeImage = await resolveRpcPosterAsset(poster);
    if (!activityState.joined || !settings.store.enableRichPresence) return;

    const s = t();
    const viewerText = viewers === 1 ? s.rpcViewersOne : s.rpcViewersMany(viewers);
    const stateText = paused ? `${viewerText}${s.rpcPausedSuffix}` : viewerText;

    const activity: Record<string, any> = {
        application_id: CINEMACORD_RPC_APP_ID,
        name: "CinemaCord",
        type: 3, // WATCHING
        status_display_type: 2, // Show movie/series title in status line
        details,
        state: stateText,
        flags: 1,
        party: {
            id: `cinemacord-${token}`,
            size: [viewers, Math.max(viewers, 10)]
        }
    };

    if (!paused) {
        const startMs = Math.round(now - posSec * 1000);
        activity.timestamps = durSec > posSec + 1
            ? { start: startMs, end: Math.round(now + (durSec - posSec) * 1000) }
            : { start: startMs };
    }

    if (largeImage) {
        activity.assets = {
            large_image: largeImage,
            large_text: details
        };
    }

    if (joinUrl) {
        activity.buttons = [s.rpcJoinBtn];
        activity.metadata = {
            button_urls: [joinUrl]
        };
    }

    try {
        getFluxDispatcher()?.dispatch?.({
            type: "LOCAL_ACTIVITY_UPDATE",
            activity,
            socketId: "CinemaCord"
        });
        rpcActive = true;
        rpcLastKey = key;
        rpcLastSentAtMs = now;
        rpcLastBasePosSec = posSec;
        rpcLastPaused = paused;
    } catch {}
}

async function handleRpcJoinRequest(data: { url?: string; }) {
    const roomUrl = String(data?.url || "").trim();
    const parsed = parseCinemaLink(roomUrl);
    if (parsed) {
        await joinActivityFromUrl(parsed.url, "CinemaCord");
    }
}

function resolveNativeFilePath(file: File): string | null {
    try {
        const p =
            (window as any).__CINEMACORD_PRELOAD__?.getPathForFile?.(file) ||
            (window as any).__DP2P_PRELOAD__?.getPathForFile?.(file) ||
            (file as any).path;
        return typeof p === "string" && p.trim() ? p.trim() : null;
    } catch {
        return null;
    }
}

async function launchLocalFileInCall(filePath: string, trigger: "chat" | "voice" = "voice") {
    const native = getNative();
    if (!native?.startCinemaFromLocalFile) {
        try { showToast?.(t().toastLocalUnavailable); } catch {}
        return;
    }
    captureActiveChatTargets(trigger);
    rememberSessionVoiceChannel();
    activityState.loading = true;
    activityState.joined = false;
    activityState.embedUrl = null;
    activityState.inviteUrl = null;
    activityState.maximized = false;
    activityState.pip = false;
    ensureTileMountAndRender();
    try {
        void native.setRuntimeOptions?.({
            allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
            safeHttpsOnly: Boolean(settings.store.safeHttpsOnly),
            vpnGuardTorrents: Boolean(settings.store.vpnGuardTorrents),
            streamMode: "tunnel",
            languagePriority1: String(settings.store.languagePriority1 || "Español"),
            languagePriority2: String(settings.store.languagePriority2 || "English"),
            enableP2pSwarm: settings.store.enableP2pSwarm !== false
        }).catch(() => {});
        const res = await native.startCinemaFromLocalFile(
            getHostDisplayName(),
            filePath,
            true
        );
        if (res?.snapshot) {
            await applyStartedRoom(res);
        } else {
            activityState.loading = false;
            ensureTileMountAndRender();
        }
    } catch (err) {
        activityState.loading = false;
        ensureTileMountAndRender();
        const msg = err instanceof Error ? err.message : t().toastLocalShareErr;
        try { showToast?.(`${t().toastErrorPrefix}${msg}`); } catch {}
    }
}

async function pickAndLaunchLocalFile(trigger: "chat" | "voice" = "voice") {
    const native = getNative();
    if (!native?.pickLocalMediaFile) {
        try { showToast?.(t().toastPickerUnavailable); } catch {}
        return;
    }
    const picked = await native.pickLocalMediaFile();
    if (!picked?.filePath) return;
    await launchLocalFileInCall(picked.filePath, trigger);
}

function launchNativeStremioWindow(trigger: "chat" | "voice" = "chat") {
    const native = getNative();
    if (!native) return;
    captureActiveChatTargets(trigger);
    void native.setRuntimeOptions?.({
        allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
        safeHttpsOnly: Boolean(settings.store.safeHttpsOnly),
        vpnGuardTorrents: Boolean(settings.store.vpnGuardTorrents),
        streamMode: "tunnel",
        languagePriority1: String(settings.store.languagePriority1 || "Español"),
        languagePriority2: String(settings.store.languagePriority2 || "English"),
        enableP2pSwarm: settings.store.enableP2pSwarm !== false
    }).catch(() => {});

    // Open integrated Stremio Web window (host always streams over Cloudflare Tunnel; clients may opt into Direct P2P)
    void native.openExternalStremioWindow?.(
        getHostDisplayName(),
        true,
        "tunnel"
    ).catch(() => {});
}

function openNativeStremio(trigger: "chat" | "voice" = "chat") {
    if (settings.store.hideStremioLegalNotice) {
        launchNativeStremioWindow(trigger);
        return;
    }

    const s = t();
    const existing = document.getElementById("cc-stremio-legal-backdrop");
    if (existing) existing.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "cc-stremio-legal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";
    backdrop.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(6,7,12,0.72);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:16px;";

    const modal = document.createElement("div");
    modal.className = "cc-url-modal";
    modal.style.cssText = "width:min(460px,92vw);background:#141620;border:1px solid rgba(255,255,255,0.14);border-radius:14px;padding:18px 20px;box-shadow:0 24px 64px rgba(0,0,0,0.65);color:#f5f3ff;display:flex;flex-direction:column;gap:12px;";
    modal.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.style.cssText = "font-size:15px;font-weight:700;color:#ffffff;";
    title.textContent = s.stremioLegalTitle;

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.style.cssText = "font-size:13px;line-height:1.55;color:rgba(236,232,255,0.86);margin:0;";
    desc.textContent = s.stremioLegalBody;

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cc-url-btn cancel";
    cancelBtn.textContent = s.cancel;

    const dontShowBtn = document.createElement("button");
    dontShowBtn.type = "button";
    dontShowBtn.className = "cc-url-btn pick";
    dontShowBtn.textContent = s.stremioLegalDontShow;

    const continueBtn = document.createElement("button");
    continueBtn.type = "button";
    continueBtn.className = "cc-url-btn confirm";
    continueBtn.textContent = s.stremioLegalContinue;

    const closeModal = () => {
        window.removeEventListener("keydown", onKey, true);
        backdrop.remove();
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
            ev.preventDefault();
            closeModal();
        }
    };

    cancelBtn.onclick = () => closeModal();
    dontShowBtn.onclick = () => {
        settings.store.hideStremioLegalNotice = true;
        closeModal();
        launchNativeStremioWindow(trigger);
    };
    continueBtn.onclick = () => {
        closeModal();
        launchNativeStremioWindow(trigger);
    };
    backdrop.onclick = ev => {
        if (ev.target === backdrop) closeModal();
    };

    actions.append(cancelBtn, dontShowBtn, continueBtn);
    modal.append(title, desc, actions);
    backdrop.append(modal);
    document.body.append(backdrop);
    window.addEventListener("keydown", onKey, true);
}

const MODE_ICONS = {
    tunnel: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.4-3.6"/></svg>',
    torrent: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/></svg>',
    local: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10 9.5 15.5 12 10 14.5 10 9.5" fill="currentColor" stroke="none"/></svg>',
    youtube: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>'
};

async function stopCurrentCinemaSession() {
    clearCinemaRichPresence();
    void deleteSharedInviteMessages();
    sessionConnectedVoiceId = null;
    voiceDisconnectSeenAtMs = null;
    const wasHost = activityState.isHost;
    const wasMirror = activityState.isMirror;
    if (activityState.token) {
        dismissedTokens.add(activityState.token);
        webrtcSeeder.removeSource(activityState.token);
    }
    if (wasHost && lastSharedToken) {
        dismissedTokens.add(lastSharedToken);
        webrtcSeeder.removeSource(lastSharedToken);
    }
    activityState.loading = false;
    activityState.joined = false;
    activityState.embedUrl = null;
    activityState.inviteUrl = null;
    activityState.pendingSecureTunnelUrl = null;
    activityState.secureTunnelActivated = false;
    activityState.token = null;
    activityState.isHost = false;
    activityState.isMirror = false;
    activityState.maximized = false;
    activityState.pip = false;
    activityState.popoutPip = false;
    ensureTileMountAndRender();
    await getNative()?.closePipPopoutWindow?.().catch(() => {});
    if (wasHost) {
        await getNative()?.closeCinemaSession?.().catch(() => {});
    } else if (wasMirror) {
        await getNative()?.closeViewerMirror?.().catch(() => {});
    }
}

function openStreamModeModal(trigger: "chat" | "voice" = "chat") {
    const s = t();
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = s.showtimeTitle;

    const grid = document.createElement("div");
    grid.className = "cc-mode-grid";

    const closeModal = () => {
        window.removeEventListener("keydown", onKey, true);
        backdrop.remove();
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
            ev.preventDefault();
            closeModal();
        }
    };

    const makeSectionLabel = (text: string) => {
        const el = document.createElement("div");
        el.className = "cc-mode-section";
        el.textContent = text;
        return el;
    };

    const makeCard = (opts: {
        iconSvg: string;
        accent: "tunnel" | "torrent" | "best" | "youtube";
        titleText: string;
        badgeText: string;
        descText: string;
        onClick: () => void;
    }) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cc-mode-card cc-mode-card-rich";

        const iconBox = document.createElement("div");
        iconBox.className = `cc-mode-icon ${opts.accent}`;
        iconBox.innerHTML = opts.iconSvg;

        const body = document.createElement("div");
        body.className = "cc-mode-body";

        const head = document.createElement("div");
        head.className = "cc-mode-card-head";

        const label = document.createElement("span");
        label.textContent = opts.titleText;

        const badge = document.createElement("span");
        badge.className = `cc-mode-pill ${opts.accent}`;
        badge.textContent = opts.badgeText;

        head.append(label, badge);

        const d = document.createElement("div");
        d.className = "cc-mode-card-desc";
        d.textContent = opts.descText;

        body.append(head, d);
        btn.append(iconBox, body);
        btn.onclick = opts.onClick;
        return btn;
    };

    const optStremio = makeCard({
        iconSvg: MODE_ICONS.torrent,
        accent: "torrent",
        titleText: s.stremioCardTitle,
        badgeText: s.stremioCardBadge,
        descText: s.stremioCardDesc,
        onClick: () => {
            closeModal();
            openNativeStremio(trigger);
        }
    });

    const optLocal = makeCard({
        iconSvg: MODE_ICONS.local,
        accent: "best",
        titleText: s.localCardTitle,
        badgeText: s.localCardBadge,
        descText: s.localCardDesc,
        onClick: () => {
            closeModal();
            void pickAndLaunchLocalFile(trigger);
        }
    });

    const optYouTube = makeCard({
        iconSvg: MODE_ICONS.youtube,
        accent: "youtube",
        titleText: s.youtubeCardTitle,
        badgeText: s.youtubeCardBadge,
        descText: s.youtubeCardDesc,
        onClick: () => {
            closeModal();
            const native = getNative();
            if (native) {
                native.openYouTubeWindow(getHostDisplayName()).catch(err => {
                    showToast?.(`${t().toastErrorPrefix}${err?.message || String(err)}`);
                });
            }
        }
    });

    const hasActiveSession = Boolean(activityState.joined || activityState.loading);
    if (hasActiveSession) {
        const activeLabel = makeSectionLabel(activityState.isHost ? s.activeHostSection : s.activeViewerSection);
        const activeRow = document.createElement("div");
        activeRow.className = "cc-active-session-row";

        const dot = document.createElement("span");
        dot.className = "cc-active-dot";

        const info = document.createElement("div");
        info.className = "cc-cf-info";

        const lbl = document.createElement("div");
        lbl.className = "cc-cf-label";
        lbl.textContent = activityState.title || "CinemaCord";

        const sub = document.createElement("div");
        sub.className = "cc-cf-sub";
        sub.textContent = activityState.isHost ? s.activeHostSub : s.activeViewerSub;
        info.append(lbl, sub);

        const stopBtn = document.createElement("button");
        stopBtn.type = "button";
        stopBtn.className = "cc-stop-btn";
        stopBtn.textContent = activityState.isHost ? s.stopHostBtn : s.leaveRoomBtn;

        optStremio.disabled = true;
        optLocal.disabled = true;

        stopBtn.onclick = async () => {
            stopBtn.disabled = true;
            stopBtn.textContent = s.closingBtn;
            await stopCurrentCinemaSession();
            activeLabel.remove();
            activeRow.remove();
            optStremio.disabled = false;
            optLocal.disabled = false;
            try { showToast?.(s.toastSessionEnded); } catch {}
        };

        activeRow.append(dot, info, stopBtn);
        grid.append(activeLabel, activeRow);
    }

    grid.append(
        makeSectionLabel(s.sourceSection),
        optStremio,
        optYouTube,
        optLocal
    );
    card.append(title, grid);
    backdrop.appendChild(card);
    backdrop.onclick = closeModal;
    getOverlayHost().appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);

    // Check Windows Firewall status asynchronously; show translucent banner if blocked/missing
    const fwNative = getNative();
    if (fwNative?.checkFirewallStatus) {
        fwNative.checkFirewallStatus().then(fw => {
            if (!fw?.supported || fw.allowed || !backdrop.isConnected) return;
            if (card.querySelector(".cc-fw-banner")) return;

            const banner = document.createElement("div");
            banner.className = "cc-fw-banner";

            const fwInfo = document.createElement("div");
            fwInfo.className = "cc-fw-info";

            const fwTitle = document.createElement("div");
            fwTitle.className = "cc-fw-title";
            fwTitle.textContent = s.firewallBannerTitle;

            const fwDesc = document.createElement("div");
            fwDesc.className = "cc-fw-desc";
            fwDesc.textContent = s.firewallBannerDesc;
            fwInfo.append(fwTitle, fwDesc);

            const fwBtn = document.createElement("button");
            fwBtn.type = "button";
            fwBtn.className = "cc-fw-btn";
            fwBtn.textContent = s.firewallAllowBtn;
            fwBtn.onclick = async ev => {
                ev.stopPropagation();
                if (!fwNative.allowInFirewall || fwBtn.disabled) return;
                fwBtn.disabled = true;
                fwBtn.textContent = s.firewallWaitingUac;
                try {
                    const next = await fwNative.allowInFirewall();
                    if (next?.allowed) {
                        banner.remove();
                        return;
                    }
                } catch {}
                fwBtn.disabled = false;
                fwBtn.textContent = s.firewallAllowBtn;
            };

            banner.append(fwInfo, fwBtn);
            title.insertAdjacentElement("afterend", banner);
        }).catch(() => {});
    }
}

/* ============================================================================
 * YouTube Watch Together Modal (DOM-only, no Electron windows)
 * Glassmorphism catalog with 16:9 thumbnails, skeleton loading, fixed header
 * ==========================================================================*/
async function openYouTubeModal(trigger: "chat" | "voice" = "chat") {
    const s = t();
    // Remove any existing modal
    document.getElementById("cc-youtube-modal-backdrop")?.remove();
    document.getElementById("cc-youtube-toast")?.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "cc-youtube-modal-backdrop";
    backdrop.className = "cc-youtube-modal-backdrop";

    const modal = document.createElement("div");
    modal.id = "cc-youtube-modal";
    modal.className = "cc-youtube-modal";
    // Prevent clicks inside modal from closing backdrop
    modal.onclick = e => e.stopPropagation();

    const closeModal = () => {
        window.removeEventListener("keydown", onKey, true);
        backdrop.remove();
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
            ev.preventDefault();
            closeModal();
        }
    };

    // Fixed header with search
    const header = document.createElement("div");
    header.className = "cc-youtube-header";

    const headerTop = document.createElement("div");
    headerTop.className = "cc-youtube-header-top";

    const titleEl = document.createElement("h2");
    titleEl.className = "cc-youtube-title";
    titleEl.textContent = s.youtubeModalTitle;

    // Close button
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cc-youtube-close-btn";
    closeBtn.setAttribute("aria-label", "Cerrar");
    closeBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    closeBtn.onclick = closeModal;

    headerTop.append(titleEl, closeBtn);

    const inputWrap = document.createElement("div");
    inputWrap.className = "cc-youtube-input-wrap";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "cc-youtube-input";
    input.placeholder = s.youtubeSearchPlaceholder;
    input.autocomplete = "off";
    input.spellcheck = false;

    const searchBtn = document.createElement("button");
    searchBtn.type = "button";
    searchBtn.className = "cc-youtube-search-btn";
    searchBtn.setAttribute("aria-label", "Buscar");
    searchBtn.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>`;

    inputWrap.append(input, searchBtn);
    header.append(headerTop, inputWrap);

    // Results area with scroll
    const resultsWrap = document.createElement("div");
    resultsWrap.id = "cc-youtube-results";
    resultsWrap.className = "cc-youtube-results";

    // Loading overlay (centered)
    const loadingOverlay = document.createElement("div");
    loadingOverlay.className = "cc-youtube-loading-overlay";
    loadingOverlay.style.display = "none";
    loadingOverlay.innerHTML = `
        <div class="cc-youtube-spinner"></div>
        <span>${s.youtubeLoading}</span>
    `;

    modal.append(header, resultsWrap, loadingOverlay);
    backdrop.appendChild(modal);
    backdrop.onclick = closeModal;
    getOverlayHost().appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);

    // Retry state
    let retryCount = 0;
    const MAX_RETRIES = 4;
    let currentAbortController: AbortController | null = null;
    let isSearching = false;

    // Toast helper
    const showToast = (msg: string, isError: boolean = true) => {
        const existing = document.getElementById("cc-youtube-toast");
        existing?.remove();
        const toast = document.createElement("div");
        toast.id = "cc-youtube-toast";
        toast.className = `cc-youtube-toast ${isError ? "error" : "success"}`;
        toast.textContent = msg;
        document.body.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add("show"));
        setTimeout(() => {
            toast.classList.remove("show");
            setTimeout(() => toast.remove(), 200);
        }, 4000);
    };

    // Skeleton cards for loading state
    const renderSkeletons = (count: number = 8) => {
        resultsWrap.innerHTML = "";
        resultsWrap.classList.add("skeleton");
        for (let i = 0; i < count; i++) {
            const card = document.createElement("div");
            card.className = "cc-youtube-skeleton";
            card.innerHTML = `
                <div class="cc-youtube-skeleton-thumb"></div>
                <div class="cc-youtube-skeleton-title"></div>
                <div class="cc-youtube-skeleton-meta"></div>
            `;
            resultsWrap.appendChild(card);
        }
    };

    const clearSkeletons = () => {
        resultsWrap.classList.remove("skeleton");
    };

    const renderResults = (results: YouTubeSearchResult[]) => {
        clearSkeletons();
        resultsWrap.innerHTML = "";
        if (results.length === 0) {
            const empty = document.createElement("div");
            empty.className = "cc-youtube-empty";
            empty.textContent = s.youtubeNoResults;
            resultsWrap.appendChild(empty);
            return;
        }
        const grid = document.createElement("div");
        grid.className = "cc-youtube-grid";
        for (const video of results) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "cc-youtube-result-item";
            item.setAttribute("role", "option");
            item.setAttribute("aria-label", `${video.title}, ${video.channel}, ${video.duration}`);

            const thumbWrap = document.createElement("div");
            thumbWrap.className = "cc-youtube-thumb-wrap";

            const thumb = document.createElement("img");
            thumb.className = "cc-youtube-thumb";
            thumb.src = video.thumbnail;
            thumb.alt = "";
            thumb.loading = "lazy";
            thumb.draggable = false;

            // Duration badge
            const durationBadge = document.createElement("span");
            durationBadge.className = "cc-youtube-duration";
            durationBadge.textContent = video.duration;

            thumbWrap.append(thumb, durationBadge);

            const info = document.createElement("div");
            info.className = "cc-youtube-result-info";

            const titleDiv = document.createElement("div");
            titleDiv.className = "cc-youtube-result-title";
            titleDiv.textContent = video.title;

            const meta = document.createElement("div");
            meta.className = "cc-youtube-result-meta";
            meta.textContent = video.channel;

            info.append(titleDiv, meta);
            item.append(thumbWrap, info);

            item.onclick = async () => {
                if (video.isLive) {
                    showToast(s.youtubeErrorLive, true);
                    return;
                }
                // Immediate loading screen transition
                activityState.loading = true;
                activityState.loadingLogo = video.thumbnail;
                activityState.loadingBg = video.thumbnail;
                activityState.loadingPct = 0;
                activityState.title = video.title;
                ensureTileMountAndRender();

                closeModal();
                const native = getNative();
                if (!native) return;
                try {
                    const res = await native.startCinemaFromYouTube(getHostDisplayName(), video.id);
                    applyStartedRoom(res);
                    showToast(s.youtubeStarted, false);
                } catch (err: any) {
                    activityState.loading = false;
                    ensureTileMountAndRender();
                    const msg = err?.message || String(err);
                    if (msg.includes("private") || msg.includes("age-restricted") || msg.includes("deleted")) {
                        showToast(s.youtubeErrorPrivate, true);
                    } else {
                        showToast(s.youtubeErrorExtract, true);
                    }
                }
            };

            grid.appendChild(item);
        }
        resultsWrap.appendChild(grid);
    };

    const doSearch = async (queryOverride?: string) => {
        if (currentAbortController) currentAbortController.abort();
        currentAbortController = new AbortController();
        isSearching = true;

        const rawQuery = (queryOverride ?? input.value).trim();
        const query = rawQuery || "__trending__";

        renderSkeletons(8);

        try {
            const native = getNative();
            if (!native) return;
            const results = await native.youtubeSearch(query);
            loadingOverlay.style.display = "none";

            // Filter out live streams
            const filtered = results.filter(r => !r.isLive);
            if (filtered.length === 0 && results.length > 0) {
                showToast(s.youtubeErrorLive, true);
                renderResults([]);
                isSearching = false;
                return;
            }
            renderResults(filtered);
        } catch (err: any) {
            loadingOverlay.style.display = "none";
            const msg = err?.message || String(err);
            console.error("[CinemaCord] YouTube search error:", msg);
            const isTransient = msg.includes("network") || msg.includes("timeout") || msg.includes("5") ||
                               msg.includes("fetch") || msg.includes("connection") || msg.includes("ECONN");
            if (isTransient && retryCount < MAX_RETRIES) {
                retryCount++;
                showToast(s.youtubeErrorRetry.replace("{n}", String(retryCount)), true);
                setTimeout(() => doSearch(queryOverride), 800 * retryCount);
            } else if (msg.includes("private") || msg.includes("age-restricted") || msg.includes("deleted")) {
                showToast(s.youtubeErrorPrivate, true);
                renderResults([]);
            } else {
                showToast(s.youtubeErrorExtract, true);
                renderResults([]);
            }
        } finally {
            isSearching = false;
        }
    };

    // Only search when pressing Enter or clicking search button
    searchBtn.onclick = () => {
        retryCount = 0;
        void doSearch();
    };

    input.addEventListener("keydown", ev => {
        if (ev.key === "Enter") {
            ev.preventDefault();
            retryCount = 0;
            void doSearch();
        }
    });

    // Focus input and immediately load YouTube home/trending catalog
    requestAnimationFrame(() => input.focus());
    void doSearch("__trending__");
}

/* ============================================================================
 * 1. Discord Voice Call Activity Tile (Inline among participants, borderless)
 * ==========================================================================*/
interface PipRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

interface ActivityTileState {
    loading: boolean;
    loadingLogo: string;
    loadingBg: string;
    loadingPct: number;
    joined: boolean;
    embedUrl: string | null;
    inviteUrl: string | null;
    inviteMode: StreamShareMode;
    shareUrl: string;
    poster: string;
    title: string;
    token: string | null;
    isHost: boolean;
    isMirror: boolean;
    maximized: boolean;
    pip: boolean;
    popoutPip: boolean;
    videoAspectRatio: number;
    pipRect: PipRect | null;
    pendingSecureTunnelUrl?: string | null;
    secureTunnelActivated?: boolean;
}

const activityState: ActivityTileState = {
    loading: false,
    loadingLogo: "",
    loadingBg: "",
    loadingPct: 12,
    joined: false,
    embedUrl: null,
    inviteUrl: null,
    inviteMode: "tunnel",
    shareUrl: "",
    poster: "",
    title: "CinemaCord",
    token: null,
    isHost: false,
    isMirror: false,
    maximized: false,
    pip: false,
    popoutPip: false,
    videoAspectRatio: 16 / 9,
    pipRect: null,
    pendingSecureTunnelUrl: null,
    secureTunnelActivated: false
};

const dismissedTokens = new Set<string>();
const probingInviteTokens = new Set<string>();
let tileRootEl: HTMLDivElement | null = null;
let tileFrameEl: HTMLIFrameElement | null = null;
let gridSpacerEl: HTMLDivElement | null = null;
let anchoredTargetEl: HTMLElement | null = null;
let pipGestureCleanup: (() => void) | null = null;
let loadedFrameSrc = "";
let lastSharedToken = "";
let lastTriggerSource: "chat" | "voice" = "chat";
let lastTriggerChannelId: string | null = null;
let lastTriggerVoiceChannelId: string | null = null;
let lastHandledBridgeSeq = 0;

function clearSelfReplacedHosts(except?: HTMLElement | null) {
    document.querySelectorAll('[data-cc-self-replaced="1"], [data-cc-self-hidden="1"]').forEach(el => {
        if (except && el === except) return;
        el.removeAttribute("data-cc-self-replaced");
        el.removeAttribute("data-cc-self-hidden");
    });
}

function clearGridHostClasses(except?: HTMLElement | null) {
    document.querySelectorAll(".cc-grid-host").forEach(el => {
        if (except && el === except) return;
        el.classList.remove("cc-grid-host", "cc-focused", "cc-grid-stacked");
        const h = el as HTMLElement;
        h.removeAttribute("data-cc-peers");
        h.style.removeProperty("--cc-rows");
        h.querySelectorAll('[data-cc-peer-slot="1"]').forEach(slot => {
            slot.removeAttribute("data-cc-peer-slot");
        });
    });
}

function getCommonStores(): {
    SelectedChannelStore?: { getChannelId?: () => string | null; getVoiceChannelId?: () => string | null; };
    ChannelStore?: { getChannel?: (id: string) => { id: string; type?: number; guild_id?: string; } | null; };
    VoiceStateStore?: {
        getVoiceStatesForChannel?: (channelId: string) => Record<string, any> | undefined;
        getVoiceStates?: (guildId: string) => Record<string, { channelId?: string | null; userId?: string; }> | undefined;
    };
    NavigationRouter?: { transitionTo?: (path: string) => void; };
    ChannelActions?: {
        selectChannel?: (opts: { guildId: string | null; channelId: string; }) => void;
        selectVoiceChannel?: (channelId: string | null) => void;
    };
    RestAPI?: {
        post?: (opts: { url: string; body: any; }) => Promise<{ body?: any; }>;
        del?: (opts: { url: string; }) => Promise<any>;
    };
} {
    const common = (window as unknown as { Vencord?: { Webpack?: { Common?: Record<string, any>; }; }; }).Vencord?.Webpack?.Common;
    const wp = (window as unknown as { Vencord?: { Webpack?: { findByProps?: (...props: string[]) => any; }; }; }).Vencord?.Webpack;
    const selectedChannelStore = common?.SelectedChannelStore || wp?.findByProps?.("getVoiceChannelId", "getChannelId");
    const channelActions = common?.ChannelActions || wp?.findByProps?.("selectVoiceChannel", "selectChannel");
    const voiceStateStore = common?.VoiceStateStore || wp?.findByProps?.("getVoiceStatesForChannel", "getVoiceStates");
    return {
        SelectedChannelStore: selectedChannelStore,
        ChannelStore: common?.ChannelStore,
        VoiceStateStore: voiceStateStore,
        NavigationRouter: common?.NavigationRouter,
        ChannelActions: channelActions,
        RestAPI: common?.RestAPI
    };
}

let sessionVoiceChannelId: string | null = null;
let sessionConnectedVoiceId: string | null = null;
let voiceDisconnectSeenAtMs: number | null = null;

function rememberSessionVoiceChannel() {
    const { SelectedChannelStore, ChannelStore } = getCommonStores();
    const curVoice = SelectedChannelStore?.getVoiceChannelId?.() || null;
    if (curVoice) {
        sessionVoiceChannelId = curVoice;
        sessionConnectedVoiceId = curVoice;
        voiceDisconnectSeenAtMs = null;
        return;
    }
    const curChId = getCurrentChannel()?.id || SelectedChannelStore?.getChannelId?.() || null;
    if (curChId) {
        const ch = ChannelStore?.getChannel?.(curChId);
        // Voice (2), Stage (13), DM (1), Group DM (3) can all host a call directly
        if (ch && (ch.type === 1 || ch.type === 2 || ch.type === 3 || ch.type === 13)) {
            sessionVoiceChannelId = ch.id;
        }
    }
}

function checkVoiceCallDisconnect(): boolean {
    if (!activityState.joined && !activityState.loading) {
        voiceDisconnectSeenAtMs = null;
        if (!activityState.inviteUrl) {
            sessionConnectedVoiceId = null;
        }
        return false;
    }
    const { SelectedChannelStore } = getCommonStores();
    if (!SelectedChannelStore?.getVoiceChannelId) return false;
    const curVoice = SelectedChannelStore.getVoiceChannelId() || null;
    if (curVoice) {
        sessionConnectedVoiceId = curVoice;
        sessionVoiceChannelId = curVoice;
        voiceDisconnectSeenAtMs = null;
        return false;
    }
    if (!sessionConnectedVoiceId) return false;
    const now = Date.now();
    if (voiceDisconnectSeenAtMs === null) {
        voiceDisconnectSeenAtMs = now;
        return true;
    }
    if (now - voiceDisconnectSeenAtMs >= 450) {
        sessionConnectedVoiceId = null;
        voiceDisconnectSeenAtMs = null;
        void stopCurrentCinemaSession();
        return true;
    }
    return true;
}

function resolveReturnOrJoinVoiceTarget(): { channelId: string; guildId: string | null; alreadyConnected: boolean; } | null {
    const { SelectedChannelStore, ChannelStore, VoiceStateStore } = getCommonStores();
    const connectedVoiceId = SelectedChannelStore?.getVoiceChannelId?.() || null;
    if (connectedVoiceId) {
        sessionVoiceChannelId = connectedVoiceId;
        const ch = ChannelStore?.getChannel?.(connectedVoiceId);
        return {
            channelId: connectedVoiceId,
            guildId: ch?.guild_id ?? null,
            alreadyConnected: true
        };
    }

    const candidates = [sessionVoiceChannelId, lastTriggerVoiceChannelId, lastTriggerChannelId];
    for (const cid of candidates) {
        if (!cid) continue;
        const ch = ChannelStore?.getChannel?.(cid);
        if (ch && (ch.type === 1 || ch.type === 2 || ch.type === 3 || ch.type === 13)) {
            return {
                channelId: ch.id,
                guildId: ch.guild_id ?? null,
                alreadyConnected: false
            };
        }
    }

    // Fallback: if viewing a server text channel, pick the active voice channel in that guild (if any has participants)
    const curChId = getCurrentChannel()?.id || SelectedChannelStore?.getChannelId?.() || null;
    const curCh = curChId ? ChannelStore?.getChannel?.(curChId) : null;
    if (curCh?.guild_id && VoiceStateStore?.getVoiceStates) {
        try {
            const states = VoiceStateStore.getVoiceStates(curCh.guild_id) || {};
            const counts = new Map<string, number>();
            for (const st of Object.values(states)) {
                const vc = st?.channelId;
                if (vc) counts.set(vc, (counts.get(vc) || 0) + 1);
            }
            let bestVc: string | null = null;
            let bestCnt = 0;
            for (const [vc, cnt] of counts.entries()) {
                if (cnt > bestCnt) {
                    bestVc = vc;
                    bestCnt = cnt;
                }
            }
            if (bestVc) {
                return {
                    channelId: bestVc,
                    guildId: curCh.guild_id,
                    alreadyConnected: false
                };
            }
        } catch {}
    }
    return null;
}

function navigateOrJoinVoiceCall() {
    const target = resolveReturnOrJoinVoiceTarget();
    const { NavigationRouter, ChannelActions } = getCommonStores();
    if (!target) {
        // Fallback: click Discord's bottom-left voice connection banner if visible
        const banner = document.querySelector('[class*="connection_"] a, [class*="rtcConnectionStatus_"]') as HTMLElement | null;
        if (banner) {
            try { banner.click(); } catch {}
        }
        return;
    }

    const route = `/channels/${target.guildId || "@me"}/${target.channelId}`;
    if (!target.alreadyConnected) {
        try {
            ChannelActions?.selectVoiceChannel?.(target.channelId);
        } catch {}
    }
    try {
        if (NavigationRouter?.transitionTo) {
            NavigationRouter.transitionTo(route);
        } else if (ChannelActions?.selectChannel) {
            ChannelActions.selectChannel({ guildId: target.guildId, channelId: target.channelId });
        }
    } catch {}
    activityState.pip = false;
    window.setTimeout(() => ensureTileMountAndRender(), 180);
}

function captureActiveChatTargets(trigger: "chat" | "voice") {
    lastTriggerSource = trigger;
    const { SelectedChannelStore } = getCommonStores();
    lastTriggerChannelId = getCurrentChannel()?.id || SelectedChannelStore?.getChannelId?.() || null;
    lastTriggerVoiceChannelId = SelectedChannelStore?.getVoiceChannelId?.() || null;
}

function resolveTargetShareChannels(): string[] {
    const { SelectedChannelStore, ChannelStore } = getCommonStores();
    const curId = getCurrentChannel()?.id || SelectedChannelStore?.getChannelId?.() || null;
    const voiceId = SelectedChannelStore?.getVoiceChannelId?.() || null;
    const ordered = lastTriggerSource === "voice"
        ? [voiceId, lastTriggerVoiceChannelId, curId, lastTriggerChannelId]
        : [curId, lastTriggerChannelId, voiceId, lastTriggerVoiceChannelId];

    const out: string[] = [];
    for (const rawId of ordered) {
        if (!rawId || out.includes(rawId)) continue;
        const ch = ChannelStore?.getChannel?.(rawId);
        // ChannelStore may return null if uncached, still keep ID; if cached verify it's not a category (4)
        if (ch && ch.type === 4) continue;
        out.push(rawId);
    }
    return out;
}
let bridgePollTimer: number | null = null;
let tileSyncTimer: number | null = null;
let domObserver: MutationObserver | null = null;
let domScanDebounce: number | null = null;
let callResizeObserver: ResizeObserver | null = null;
let observedCallEl: HTMLElement | null = null;
let resizeSyncRaf: number | null = null;

function scheduleResizeSync() {
    if (resizeSyncRaf !== null) return;
    resizeSyncRaf = window.requestAnimationFrame(() => {
        resizeSyncRaf = null;
        if (activityState.joined || activityState.inviteUrl || activityState.loading) {
            ensureTileMountAndRender();
        }
    });
}

function observeCallContainerResize(callEl: HTMLElement | null) {
    if (observedCallEl === callEl) return;
    if (callResizeObserver) {
        callResizeObserver.disconnect();
        callResizeObserver = null;
    }
    observedCallEl = callEl;
    if (!callEl || typeof ResizeObserver === "undefined") return;
    try {
        callResizeObserver = new ResizeObserver(() => scheduleResizeSync());
        callResizeObserver.observe(callEl);
    } catch {}
}

function findVisibleCallContainer(): HTMLElement | null {
    const { SelectedChannelStore } = getCommonStores();
    if (SelectedChannelStore?.getVoiceChannelId) {
        const connectedVoiceId = SelectedChannelStore.getVoiceChannelId() || null;
        // Never anchor into a voice channel lobby preview ("Unirse a canal de voz") when not connected
        if (!connectedVoiceId) return null;
        const viewedChannelId = SelectedChannelStore.getChannelId?.() || null;
        // Never anchor into a different voice channel's lobby preview while connected to another VC
        if (viewedChannelId && viewedChannelId !== connectedVoiceId) return null;
    }
    const candidates = Array.from(document.querySelectorAll('[class*="callContainer_"]')) as HTMLElement[];
    let best: HTMLElement | null = null;
    let bestArea = 0;
    for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        const area = rect.width * rect.height;
        if (rect.width >= 260 && rect.height >= 200 && area > bestArea) {
            best = el;
            bestArea = area;
        }
    }
    return best;
}

function findLowestCommonAncestor(nodes: HTMLElement[], stopAt: HTMLElement): HTMLElement | null {
    if (!nodes.length) return null;
    const ancestorChain = (el: HTMLElement): HTMLElement[] => {
        const list: HTMLElement[] = [];
        let cur: HTMLElement | null = el.parentElement;
        while (cur && cur !== stopAt) {
            list.push(cur);
            cur = cur.parentElement;
        }
        return list;
    };
    let common = ancestorChain(nodes[0]);
    for (let i = 1; i < nodes.length && common.length > 0; i++) {
        const set = new Set(ancestorChain(nodes[i]));
        common = common.filter(el => set.has(el));
    }
    return common[0] || null;
}

function getClippedAreaInContainer(el: HTMLElement, containerRect: DOMRect): number {
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, containerRect.right) - Math.max(r.left, containerRect.left);
    const h = Math.min(r.bottom, containerRect.bottom) - Math.max(r.top, containerRect.top);
    if (w < 36 || h < 28) return 0;
    return w * h;
}

function getTopVisibleCallTiles(callEl: HTMLElement): HTMLElement[] {
    const cr = callEl.getBoundingClientRect();
    const tiles = Array.from(callEl.querySelectorAll('[class*="tile_"], [class*="participant_"], [class*="tileChild_"]')) as HTMLElement[];
    const visibleTiles = tiles.filter(el => {
        if (el.id === "cc-activity-tile" || el.closest("#cc-activity-tile")) return false;
        if (el.closest('[class*="bottomControls_"]')) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 48 || r.height < 40) return false;
        return getClippedAreaInContainer(el, cr) > 0;
    });
    const visibleSet = new Set(visibleTiles);
    return visibleTiles.filter(el => {
        let p = el.parentElement;
        while (p && p !== callEl) {
            if (visibleSet.has(p)) return false;
            p = p.parentElement;
        }
        return true;
    });
}

function pickLargestTileInCall(tiles: HTMLElement[], callRect: DOMRect): HTMLElement | null {
    let best: HTMLElement | null = null;
    let bestArea = 0;
    for (const tile of tiles) {
        const area = getClippedAreaInContainer(tile, callRect);
        if (area > bestArea) {
            best = tile;
            bestArea = area;
        }
    }
    return best;
}

function isPrivateDmCallActive(callEl?: HTMLElement | null): boolean {
    const { SelectedChannelStore, ChannelStore } = getCommonStores();
    const voiceId = SelectedChannelStore?.getVoiceChannelId?.() || sessionConnectedVoiceId || null;
    if (voiceId && ChannelStore?.getChannel) {
        const ch = ChannelStore.getChannel(voiceId);
        if (ch) {
            // Discord DM (1) or Group DM (3) call (no guild_id): completely purge self-avatar tile mounting
            if (ch.type === 1 || ch.type === 3 || !ch.guild_id) {
                return true;
            }
            // Guild Voice (2) or Stage (13): normal server voice channel grid
            if (ch.guild_id && (ch.type === 2 || ch.type === 13)) {
                return false;
            }
        }
    }
    try {
        if (/^\/channels\/@me\b/i.test(window.location.pathname || "")) {
            return true;
        }
    } catch {}
    if (callEl) {
        const rect = callEl.getBoundingClientRect();
        const inChatPane = Boolean(callEl.closest('[class*="chat_"]')) && Boolean(document.querySelector('[class*="messagesWrapper_"]'));
        if (inChatPane && rect.height < window.innerHeight * 0.55) {
            return true;
        }
    }
    return false;
}

function findSelfParticipantTile(callEl: HTMLElement): HTMLElement | null {
    // Never substitute over a user avatar icon in a private DM / Group DM call
    if (isPrivateDmCallActive(callEl)) return null;
    const topTiles = getTopVisibleCallTiles(callEl);
    if (topTiles.length === 0) return null;
    const callRect = callEl.getBoundingClientRect();

    const user = UserStore?.getCurrentUser?.() as { id?: string; username?: string; globalName?: string; } | undefined;
    const userId = String(user?.id || "").trim();
    const names = [user?.globalName, user?.username]
        .map(s => String(s || "").trim().toLowerCase())
        .filter(Boolean);

    // 1. Strongest signal: avatar URL / background-image / data-user-id contains the current user's snowflake ID.
    // Pick the LARGEST matching visible tile (in native Focus mode, both a large stage tile and a small filmstrip tile may match!).
    if (userId) {
        const idMatches = topTiles.filter(tile => {
            if (tile.getAttribute("data-user-id") === userId) return true;
            const imgs = Array.from(tile.querySelectorAll("img")) as HTMLImageElement[];
            if (imgs.some(img => {
                if (img.closest("#cc-activity-tile")) return false;
                const src = String(img.getAttribute("src") || img.src || "");
                return src.includes(`/${userId}/`) || src.includes(`avatars/${userId}`);
            })) {
                return true;
            }
            const styled = Array.from(tile.querySelectorAll("[style]")) as HTMLElement[];
            return styled.some(el => {
                if (el.closest("#cc-activity-tile")) return false;
                const st = el.getAttribute("style") || "";
                return st.includes(`/${userId}/`) || st.includes(`avatars/${userId}`);
            });
        });
        const bestById = pickLargestTileInCall(idMatches, callRect);
        if (bestById) return bestById;
    }

    // 2. Match visible participant overlay name or aria-label against globalName / username
    if (names.length > 0) {
        const nameMatches = topTiles.filter(tile => {
            const tileAria = String(tile.getAttribute("aria-label") || "").trim().toLowerCase();
            if (tileAria && names.some(n => tileAria === n || tileAria.includes(n))) {
                return true;
            }
            const labelEls = Array.from(tile.querySelectorAll('[class*="overlayTitleText_"], [class*="overlayTitle_"], [class*="title_"], [class*="name_"], [aria-label]'));
            for (const el of labelEls) {
                if (el.closest("#cc-activity-tile")) continue;
                const txt = String(el.textContent || "").trim().toLowerCase();
                if (txt && names.some(n => txt === n || txt.includes(n))) {
                    return true;
                }
                const aria = String(el.getAttribute("aria-label") || "").trim().toLowerCase();
                if (aria && names.some(n => aria === n || aria.includes(n))) {
                    return true;
                }
            }
            return false;
        });
        const bestByName = pickLargestTileInCall(nameMatches, callRect);
        if (bestByName) return bestByName;
    }

    // 3. Alone in call: the only visible participant tile is our own
    if (topTiles.length === 1) {
        return topTiles[0];
    }
    return null;
}

function tileHasActiveCamera(tile: HTMLElement): boolean {
    const videos = Array.from(tile.querySelectorAll("video")) as HTMLVideoElement[];
    for (const v of videos) {
        if (v.closest("#cc-activity-tile")) continue;
        const r = v.getBoundingClientRect();
        if (r.width < 60 || r.height < 40) continue;
        const cs = window.getComputedStyle(v);
        if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) <= 0.05) continue;
        if (v.videoWidth > 0 || v.readyState >= 2 || v.srcObject) {
            return true;
        }
    }
    return false;
}

function findCallParticipantsGrid(callEl: HTMLElement): HTMLElement | null {
    const topTiles = getTopVisibleCallTiles(callEl);

    // When 2+ participant tiles exist (even split across separate Discord `row_` wrappers!),
    // pick their lowest common ancestor so we NEVER expand just row 1 and push row 2 off-screen.
    if (topTiles.length >= 2) {
        const lca = findLowestCommonAncestor(topTiles, callEl);
        if (lca && lca !== callEl) return lca;
    }

    if (topTiles.length === 1) {
        const first = topTiles[0];
        let cur: HTMLElement | null = first.parentElement;
        for (let depth = 0; depth < 4 && cur && cur !== callEl; depth++) {
            const cs = window.getComputedStyle(cur);
            if ((cs.display.includes("flex") || cs.display.includes("grid")) && cur.getBoundingClientRect().width >= callEl.getBoundingClientRect().width * 0.65) {
                return cur;
            }
            cur = cur.parentElement;
        }
        if (first.parentElement && first.parentElement !== callEl) {
            return first.parentElement;
        }
    }

    const fallback = callEl.querySelector('[class*="grid_"], [class*="root_"], [class*="listItems_"]') as HTMLElement | null;
    if (fallback && fallback.getBoundingClientRect().height >= 160) return fallback;
    return callEl;
}

function getOptionalTurnConfig(): { urls: string; username?: string; credential?: string; } | null {
    const urls = String(settings.store.turnServerUrl || "").trim();
    if (!urls || !/^(turns?:)/i.test(urls)) return null;
    const username = String(settings.store.turnUsername || "").trim();
    const credential = String(settings.store.turnCredential || "").trim();
    return {
        urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {})
    };
}

function isInlineFloatingMode(callEl?: HTMLElement | null): boolean {
    if ((!activityState.joined && !activityState.loading) || activityState.popoutPip) return false;
    if (activityState.maximized) return false;
    if (activityState.pip) return true;
    const activeCall = callEl === undefined ? findVisibleCallContainer() : callEl;
    if (!activeCall) return true;
    if (isPrivateDmCallActive(activeCall)) return true;
    return false;
}

function isCallTileCompact(callEl?: HTMLElement | null): boolean {
    const activeCall = callEl === undefined ? findVisibleCallContainer() : callEl;
    if (!activeCall || isInlineFloatingMode(activeCall) || activityState.maximized || activityState.popoutPip || !tileRootEl) {
        return false;
    }
    const tr = tileRootEl.getBoundingClientRect();
    if (tr.width < 10 || tr.height < 10) return false;
    const myArea = tr.width * tr.height;
    const tiles = getTopVisibleCallTiles(activeCall);
    let maxOtherArea = 0;
    for (const t of tiles) {
        if (anchoredTargetEl && (t === anchoredTargetEl || t.contains(anchoredTargetEl) || anchoredTargetEl.contains(t))) continue;
        const r = t.getBoundingClientRect();
        maxOtherArea = Math.max(maxOtherArea, r.width * r.height);
    }
    const cr = activeCall.getBoundingClientRect();
    const coversCallWidth = cr.width > 0 && tr.width >= cr.width * 0.72;
    const anotherTileFocused = maxOtherArea > 0 && myArea < maxOtherArea * 0.65;
    const tooSmallForControls = !coversCallWidth && (tr.width < 360 || tr.height < 200);
    return anotherTileFocused || tooSmallForControls;
}

function syncFrameHostState() {
    try {
        const callEl = findVisibleCallContainer();
        const inCallView = Boolean(callEl);
        const callTarget = resolveReturnOrJoinVoiceTarget();
        const soloInCall = Boolean(callEl && getTopVisibleCallTiles(callEl).length <= 1);
        tileFrameEl?.contentWindow?.postMessage({
            type: "CINEMACORD_HOST_STATE",
            pip: isInlineFloatingMode(callEl),
            explicitPip: activityState.pip,
            maximized: activityState.maximized,
            compactTile: isCallTileCompact(callEl),
            soloInCall,
            canPopout: Boolean(getNative()?.openPipPopoutWindow),
            showReturnCall: !inCallView && Boolean(callTarget),
            inVoiceCall: Boolean(callTarget?.alreadyConnected),
            showNetworkHud: Boolean(settings.store.showNetworkHud),
            uiLang: getPluginLang(),
            turnConfig: getOptionalTurnConfig(),
            subtitlePrefs: getSubtitlePrefs(),
            savedVolume: getSavedPlayerVolume()
        }, "*");
    } catch {}
}

function getPipAspectRatio(): number {
    const ar = Number(activityState.videoAspectRatio);
    if (!Number.isFinite(ar) || ar <= 0) return 16 / 9;
    return Math.max(0.4, Math.min(3.2, ar));
}

function clampPipRect(rect: PipRect): PipRect {
    const ar = getPipAspectRatio();
    const minW = 240;
    const minH = Math.max(110, Math.round(minW / ar));
    const maxW = Math.max(minW, window.innerWidth - 16);
    const maxH = Math.max(minH, window.innerHeight - 16);

    let width = Math.max(minW, Math.min(maxW, Math.round(rect.width)));
    let height = Math.round(width / ar);
    if (height > maxH) {
        height = maxH;
        width = Math.max(minW, Math.round(height * ar));
    }
    if (height < minH) {
        height = minH;
        width = Math.min(maxW, Math.round(height * ar));
    }
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, Math.round(rect.left)));
    const top = Math.max(8, Math.min(window.innerHeight - height - 8, Math.round(rect.top)));
    return { left, top, width, height };
}

function ensureDefaultPipRect(): PipRect {
    if (activityState.pipRect) {
        activityState.pipRect = clampPipRect(activityState.pipRect);
        return activityState.pipRect;
    }
    const ar = getPipAspectRatio();
    const width = Math.min(540, Math.max(360, Math.round(window.innerWidth * 0.38)));
    const height = Math.round(width / ar);
    const rect = clampPipRect({
        left: window.innerWidth - width - 24,
        top: window.innerHeight - height - 88,
        width,
        height
    });
    activityState.pipRect = rect;
    return rect;
}

function applyPipRectToTile(el: HTMLElement, rect: PipRect) {
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
}

async function openExternalPipPopoutAt(screenX?: number, screenY?: number) {
    const native = getNative();
    if (!native?.openPipPopoutWindow || !activityState.embedUrl) return;
    const ar = getPipAspectRatio();
    const cur = activityState.pipRect || ensureDefaultPipRect();
    const width = Math.max(260, Math.round(cur.width));
    const height = Math.max(120, Math.round(width / ar));
    const x = typeof screenX === "number"
        ? Math.round(screenX - width / 2)
        : Math.round(window.screenX + cur.left);
    const y = typeof screenY === "number"
        ? Math.round(screenY - 28)
        : Math.round(window.screenY + cur.top);

    activityState.popoutPip = true;
    activityState.pip = false;
    activityState.maximized = false;
    ensureTileMountAndRender();
    try {
        await native.openPipPopoutWindow(appendViewerProfileParams(activityState.embedUrl, true), {
            x,
            y,
            width,
            height,
            aspectRatio: ar,
            title: activityState.title || "CinemaCord PiP",
            showNetworkHud: Boolean(settings.store.showNetworkHud),
            uiLang: getPluginLang(),
            turnConfig: getOptionalTurnConfig(),
            subtitlePrefs: getSubtitlePrefs()
        });
    } catch {
        activityState.popoutPip = false;
        activityState.pip = true;
        ensureTileMountAndRender();
    }
}

type PipInteractionController = {
    updateFromScreen: (screenX: number, screenY: number) => void;
    cleanup: () => void;
};
let activePipInteraction: PipInteractionController | null = null;

function startPipInteraction(
    mode: "drag" | "resize",
    startScreenX: number,
    startScreenY: number,
    relX = 0.85,
    relY = 0.85,
    buttonMaskOverride?: number
) {
    if (!isInlineFloatingMode() || !tileRootEl) return;
    if (pipGestureCleanup) pipGestureCleanup();

    const r = tileRootEl.getBoundingClientRect();
    const startRect: PipRect = {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height
    };
    const anchorLeft = relX < 0.5;
    const anchorTop = relY < 0.5;
    const ar = getPipAspectRatio();
    const minW = 240;
    const requiredButtonMask = typeof buttonMaskOverride === "number"
        ? buttonMaskOverride
        : (mode === "drag" ? 1 : 2);
    let poppedOutDuringDrag = false;

    const shield = document.createElement("div");
    shield.className = "cc-pip-capture-shield";
    shield.style.cursor = mode === "drag"
        ? "grabbing"
        : (anchorLeft === anchorTop ? "nwse-resize" : "nesw-resize");
    shield.oncontextmenu = ev => {
        ev.preventDefault();
        ev.stopPropagation();
    };
    document.body.appendChild(shield);

    const applyAtScreen = (screenX: number, screenY: number) => {
        if (!tileRootEl || poppedOutDuringDrag) return;
        const dx = screenX - startScreenX;
        const dy = screenY - startScreenY;

        if (mode === "drag") {
            // Dragging past Discord's window edge seamlessly pops PiP out into a native always-on-top window
            const margin = 36;
            const winLeft = window.screenX;
            const winTop = window.screenY;
            const winRight = winLeft + window.outerWidth;
            const winBottom = winTop + window.outerHeight;
            if (
                activityState.pip &&
                getNative()?.openPipPopoutWindow &&
                activityState.embedUrl &&
                (screenX < winLeft - margin || screenX > winRight + margin || screenY < winTop - margin || screenY > winBottom + margin)
            ) {
                poppedOutDuringDrag = true;
                cleanup();
                void openExternalPipPopoutAt(screenX, screenY);
                return;
            }

            const next = clampPipRect({
                left: startRect.left + dx,
                top: startRect.top + dy,
                width: startRect.width,
                height: startRect.height
            });
            activityState.pipRect = next;
            applyPipRectToTile(tileRootEl, next);
            return;
        }

        // Strict aspect-ratio-locked corner resize anchored to the opposite corner
        const rightEdge = startRect.left + startRect.width;
        const bottomEdge = startRect.top + startRect.height;

        const signedDx = anchorLeft ? -dx : dx;
        const signedDy = anchorTop ? -dy : dy;
        const deltaW = Math.abs(signedDx) >= Math.abs(signedDy * ar) ? signedDx : (signedDy * ar);

        const maxAvailW = anchorLeft ? (rightEdge - 8) : (window.innerWidth - startRect.left - 8);
        const maxAvailH = anchorTop ? (bottomEdge - 8) : (window.innerHeight - startRect.top - 8);
        const maxWByBounds = Math.max(minW, Math.min(maxAvailW, Math.floor(maxAvailH * ar)));

        const width = Math.max(minW, Math.min(maxWByBounds, Math.round(startRect.width + deltaW)));
        const height = Math.max(110, Math.round(width / ar));
        const left = anchorLeft ? Math.max(8, rightEdge - width) : startRect.left;
        const top = anchorTop ? Math.max(8, bottomEdge - height) : startRect.top;

        const next = clampPipRect({ left, top, width, height });
        activityState.pipRect = next;
        applyPipRectToTile(tileRootEl, next);
    };

    const onMove = (ev: MouseEvent) => {
        if (typeof ev.buttons === "number" && (ev.buttons & requiredButtonMask) === 0) {
            cleanup();
            return;
        }
        applyAtScreen(ev.screenX, ev.screenY);
    };

    const suppressNextCtx = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
    };

    const onUp = () => cleanup();

    const cleanup = () => {
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("pointermove", onMove as any, true);
        window.removeEventListener("mouseup", onUp, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        window.removeEventListener("blur", cleanup);
        shield.remove();
        pipGestureCleanup = null;
        activePipInteraction = null;
        if (mode === "resize" && requiredButtonMask === 2) {
            window.addEventListener("contextmenu", suppressNextCtx, true);
            window.setTimeout(() => window.removeEventListener("contextmenu", suppressNextCtx, true), 120);
        }
    };

    pipGestureCleanup = cleanup;
    activePipInteraction = { updateFromScreen: applyAtScreen, cleanup };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("pointermove", onMove as any, true);
    window.addEventListener("mouseup", onUp, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("blur", cleanup);
}

function ensurePipResizeHandles(root: HTMLElement) {
    if (root.querySelector(".cc-pip-handle")) return;
    const corners: Array<{ cls: string; relX: number; relY: number; }> = [
        { cls: "nw", relX: 0.05, relY: 0.05 },
        { cls: "ne", relX: 0.95, relY: 0.05 },
        { cls: "sw", relX: 0.05, relY: 0.95 },
        { cls: "se", relX: 0.95, relY: 0.95 }
    ];
    for (const c of corners) {
        const handle = document.createElement("div");
        handle.className = `cc-pip-handle ${c.cls}`;
        handle.title = t().resize;
        handle.addEventListener("mousedown", ev => {
            if (!isInlineFloatingMode() || ev.button !== 0) return;
            ev.preventDefault();
            ev.stopPropagation();
            startPipInteraction("resize", ev.screenX, ev.screenY, c.relX, c.relY, 1);
        });
        root.appendChild(handle);
    }
}

function removeGridSpacer() {
    if (gridSpacerEl) {
        gridSpacerEl.remove();
        gridSpacerEl = null;
    }
}

function clearTileInlineRect(el: HTMLElement) {
    el.style.left = "";
    el.style.top = "";
    el.style.right = "";
    el.style.bottom = "";
    el.style.width = "";
    el.style.height = "";
    el.style.borderRadius = "";
}

function getOverlayHost(): HTMLElement {
    return (document.fullscreenElement as HTMLElement | null) || document.body;
}

function onFullscreenChange() {
    const host = getOverlayHost();
    if (tileRootEl && (activityState.joined || activityState.loading || activityState.inviteUrl)) {
        ensureTileMountAndRender();
    }
    const modals = Array.from(document.querySelectorAll(".cc-modal-backdrop, .cc-launcher-backdrop")) as HTMLElement[];
    for (const el of modals) {
        if (el.parentElement !== host) {
            host.appendChild(el);
        }
    }
}

function mountTileInto(parent: HTMLElement, child: HTMLElement): boolean {
    if (child.parentElement === parent) return false;
    const wasConnected = child.isConnected;
    const p = parent as HTMLElement & { moveBefore?: (node: Node, ref: Node | null) => void };
    if (wasConnected && typeof p.moveBefore === "function") {
        try {
            p.moveBefore(child, null);
            return false; // atomic move: iframe was NOT reloaded
        } catch {}
    }
    parent.appendChild(child);
    return true;
}

function resolveSelfTileSurface(tile: HTMLElement): HTMLElement {
    const tileRect = tile.getBoundingClientRect();
    const tileArea = Math.max(1, tileRect.width * tileRect.height);
    const cls = String(tile.className || "");
    const isCardClass = /(?:^|\s)tile_/.test(cls) && !/(?:^|\s)tile(?:Child|Sizer|Container)_/.test(cls);

    if (!isCardClass) {
        // Outer participant wrapper may have padding/margins around the actual rounded tile card: find the exact visual card!
        const innerCards = Array.from(tile.querySelectorAll('[class*="tile_"]')) as HTMLElement[];
        let bestCard: HTMLElement | null = null;
        let bestArea = 0;
        for (const el of innerCards) {
            if (el.id === "cc-activity-tile" || el.closest("#cc-activity-tile")) continue;
            const c = String(el.className || "");
            if (/(?:^|\s)tile(?:Child|Sizer|Container)_/.test(c)) continue;
            const r = el.getBoundingClientRect();
            const area = r.width * r.height;
            if (r.width >= 48 && r.height >= 40 && area >= tileArea * 0.5 && area > bestArea) {
                bestCard = el;
                bestArea = area;
            }
        }
        if (bestCard) return bestCard;
    }
    return tile;
}

function removeActivityTileDom() {
    if (pipGestureCleanup) pipGestureCleanup();
    observeCallContainerResize(null);
    anchoredTargetEl = null;
    removeGridSpacer();
    clearGridHostClasses();
    clearSelfReplacedHosts();
    if (tileFrameEl) {
        tileFrameEl.src = "about:blank";
        tileFrameEl = null;
    }
    loadedFrameSrc = "";
    if (tileRootEl) {
        tileRootEl.remove();
        tileRootEl = null;
    }
}

function isSelfTileAlreadySpotlight(callEl: HTMLElement, selfSurface: HTMLElement): boolean {
    const tiles = getTopVisibleCallTiles(callEl);
    if (tiles.length <= 1) return true;
    const cr = callEl.getBoundingClientRect();
    const sr = selfSurface.getBoundingClientRect();
    const myArea = sr.width * sr.height;
    let maxOtherArea = 0;
    for (const t of tiles) {
        if (t === selfSurface || t.contains(selfSurface) || selfSurface.contains(t)) continue;
        const r = t.getBoundingClientRect();
        maxOtherArea = Math.max(maxOtherArea, r.width * r.height);
    }
    const dominatesOthers = maxOtherArea > 0 && myArea >= maxOtherArea * 1.6;
    const fillsStage = cr.width > 0 && cr.height > 0 && sr.width >= cr.width * 0.58 && sr.height >= cr.height * 0.45;
    return dominatesOthers || fillsStage;
}

function tryTriggerNativeTileFocus(tile: HTMLElement): boolean {
    const candidates: HTMLElement[] = [
        ...(Array.from(tile.querySelectorAll('[class*="tileChild_"], [class*="videoFrame_"], [class*="background_"], [class*="overlayContainer_"]')) as HTMLElement[]),
        tile
    ];
    for (const el of candidates) {
        if (!el || el.id === "cc-activity-tile" || el.closest("#cc-activity-tile")) continue;
        if (el.tagName === "BUTTON" || el.closest("button") || /contextMenu|button_/i.test(String(el.className || ""))) continue;
        const propKey = Object.keys(el).find(k => k.startsWith("__reactProps$"));
        if (propKey) {
            const props = (el as unknown as Record<string, any>)[propKey];
            if (typeof props?.onClick === "function") {
                try {
                    props.onClick({
                        preventDefault() {},
                        stopPropagation() {},
                        currentTarget: el,
                        target: el,
                        button: 0
                    });
                    return true;
                } catch {}
            }
        }
    }
    return false;
}

function computeFrontFocusRect(callEl: HTMLElement, hasOtherPeers: boolean): PipRect {
    const rect = callEl.getBoundingClientRect();
    const ar = getPipAspectRatio();
    const padX = Math.min(16, Math.max(8, Math.round(rect.width * 0.025)));
    const topReserve = hasOtherPeers ? 52 : 16;
    const isPortrait = rect.height > rect.width * 1.15;
    // Leave clean room at bottom for Discord's call controls + other participant tiles
    const bottomReserve = hasOtherPeers ? (isPortrait ? 156 : 196) : 86;
    const availW = Math.max(180, Math.min(rect.width - 16, rect.width - padX * 2));
    const availH = Math.max(140, rect.height - topReserve - bottomReserve);

    let width = availW;
    let height = Math.round(width / ar);
    if (height > availH) {
        height = availH;
        width = Math.round(height * ar);
    }
    if (width > availW) {
        width = availW;
        height = Math.round(width / ar);
    }
    const left = Math.round(rect.left + (rect.width - width) / 2);
    const top = Math.round(rect.top + topReserve + Math.max(0, (availH - height) / 2));
    return { left, top, width, height };
}

function ensureTileMountAndRender() {
    if (checkVoiceCallDisconnect()) {
        // User disconnected from voice call: clear call grid overrides immediately so the voice lobby stays clean
        anchoredTargetEl = null;
        removeGridSpacer();
        clearGridHostClasses();
        clearSelfReplacedHosts();
        observeCallContainerResize(null);
        if (!activityState.joined && !activityState.loading) {
            removeActivityTileDom();
        } else if (tileRootEl) {
            tileRootEl.style.display = "none";
        }
        return;
    }

    const callEl = findVisibleCallContainer();
    const privateDmCall = Boolean(callEl && isPrivateDmCallActive(callEl));
    observeCallContainerResize(privateDmCall ? null : callEl);
    const hasContent = activityState.loading || (activityState.joined && activityState.embedUrl) || (activityState.inviteUrl && callEl && !privateDmCall);

    // While popped out into external OS always-on-top window, restore self tile & avoid duplicate inline audio
    if (!hasContent || activityState.popoutPip) {
        removeActivityTileDom();
        return;
    }

    if (!tileRootEl) {
        const root = document.createElement("div");
        root.id = "cc-activity-tile";
        root.className = "cc-activity-tile";
        root.addEventListener("mousedown", ev => {
            if (!isInlineFloatingMode() || !tileRootEl) return;
            if ((ev.target as Element | null)?.closest?.(".cc-pip-handle, .cc-tile-load-cancel")) return;
            if (ev.button === 2) {
                ev.preventDefault();
                ev.stopPropagation();
                const r = tileRootEl.getBoundingClientRect();
                startPipInteraction(
                    "resize",
                    ev.screenX,
                    ev.screenY,
                    (ev.clientX - r.left) / Math.max(1, r.width),
                    (ev.clientY - r.top) / Math.max(1, r.height),
                    2
                );
            } else if (ev.button === 0) {
                ev.preventDefault();
                startPipInteraction("drag", ev.screenX, ev.screenY, 0.5, 0.5, 1);
            }
        });
        root.addEventListener("contextmenu", ev => {
            if (isInlineFloatingMode()) {
                ev.preventDefault();
                ev.stopPropagation();
            }
        });
        tileRootEl = root;
    }

    // 1. Mount tileRootEl into its exact DOM slot FIRST (before creating/setting iframe.src) so
    //    true DOM substitution never triggers an initial iframe reload, and moveBefore preserves
    //    live playback seamlessly across transitions!
    if (tileRootEl.style.display === "none") {
        tileRootEl.style.display = "";
    }

    if ((activityState.joined || activityState.loading) && !activityState.maximized && (activityState.pip || privateDmCall)) {
        anchoredTargetEl = null;
        removeGridSpacer();
        clearGridHostClasses();
        clearSelfReplacedHosts();
        ensurePipResizeHandles(tileRootEl);
        tileRootEl.className = "cc-activity-tile pip-mode";
        tileRootEl.style.borderRadius = "";
        mountTileInto(getOverlayHost(), tileRootEl);
        const pipRect = ensureDefaultPipRect();
        applyPipRectToTile(tileRootEl, pipRect);
    } else if (callEl && activityState.maximized) {
        const totalCallTiles = getTopVisibleCallTiles(callEl).length;
        const selfTile = (activityState.joined || activityState.loading) ? findSelfParticipantTile(callEl) : null;
        const selfSurface = (selfTile && !tileHasActiveCamera(selfTile)) ? resolveSelfTileSurface(selfTile) : null;
        // True DOM substitution: whenever our own Discord tile surface exists (camera OFF),
        // ALWAYS stay locked inside it and rely on Discord's native Spotlight focus — never hide it or detach!
        if (selfSurface) {
            activityState.maximized = false;
            removeGridSpacer();
            clearGridHostClasses();
            clearSelfReplacedHosts(selfSurface);
            selfSurface.removeAttribute("data-cc-self-hidden");
            selfSurface.setAttribute("data-cc-self-replaced", "1");
            anchoredTargetEl = selfSurface;
            clearTileInlineRect(tileRootEl);
            tileRootEl.className = "cc-activity-tile cc-self-slot";
            mountTileInto(selfSurface, tileRootEl);
        } else {
            // Camera ON fallback theater focus (no self-tile substitution)
            removeGridSpacer();
            clearGridHostClasses();
            clearSelfReplacedHosts();
            anchoredTargetEl = null;
            const frontRect = computeFrontFocusRect(callEl, totalCallTiles >= 2);
            tileRootEl.className = "cc-activity-tile maximized";
            tileRootEl.style.borderRadius = "";
            mountTileInto(getOverlayHost(), tileRootEl);
            applyPipRectToTile(tileRootEl, frontRect);
        }
    } else if (callEl) {
        // True DOM Substitution Algorithm:
        // Replace our own Discord character tile directly in-place as a child with `inset: 0; width: 100%; height: 100%`
        // so the browser layout engine locks it pixel-for-pixel to the tile with 0ms lag and 0px drift!
        const selfTile = (activityState.joined || activityState.loading) ? findSelfParticipantTile(callEl) : null;
        const selfCameraOn = selfTile ? tileHasActiveCamera(selfTile) : false;

        if (selfTile && !selfCameraOn) {
            const surface = resolveSelfTileSurface(selfTile);
            const sr = surface.getBoundingClientRect();
            if (sr.width >= 40 && sr.height >= 30) {
                removeGridSpacer();
                clearGridHostClasses();
                clearSelfReplacedHosts(surface);
                surface.setAttribute("data-cc-self-replaced", "1");
                anchoredTargetEl = surface;
                clearTileInlineRect(tileRootEl);
                tileRootEl.className = "cc-activity-tile cc-self-slot";
                mountTileInto(surface, tileRootEl);
            } else {
                // Tile temporarily collapsed/offscreen -> mount into grid slot cleanly
                clearSelfReplacedHosts();
                anchoredTargetEl = null;
                mountTileInto(getOverlayHost(), tileRootEl);
                tileRootEl.className = "cc-activity-tile floating-fallback";
                clearTileInlineRect(tileRootEl);
            }
        } else {
            // Camera is ON (or invite card / no self tile): mount directly inside Discord's participants grid!
            clearSelfReplacedHosts();
            removeGridSpacer();
            const grid = findCallParticipantsGrid(callEl);
            if (grid && grid !== callEl) {
                clearGridHostClasses(grid);
                const cr = callEl.getBoundingClientRect();
                const isStacked = cr.width < 720 || cr.height > cr.width * 1.1;
                grid.classList.add("cc-grid-host");
                grid.classList.toggle("cc-grid-stacked", isStacked);
                tileRootEl.style.setProperty("--cc-video-ar", String(getPipAspectRatio()));
                tileRootEl.style.setProperty("--cc-spacer-max-h", `${Math.max(160, Math.round(cr.height * 0.52))}px`);
                clearTileInlineRect(tileRootEl);
                tileRootEl.className = "cc-activity-tile cc-grid-slot";
                mountTileInto(grid, tileRootEl);
                const directChildren = Array.from(grid.children) as HTMLElement[];
                let peerSlots = 0;
                for (const child of directChildren) {
                    if (child === tileRootEl) continue;
                    const r = child.getBoundingClientRect();
                    const isVisibleSlot = r.width >= 48 && r.height >= 36 && !child.closest('[class*="bottomControls_"]');
                    if (isVisibleSlot) {
                        child.setAttribute("data-cc-peer-slot", "1");
                        peerSlots += 1;
                    } else {
                        child.removeAttribute("data-cc-peer-slot");
                    }
                }
                const rowCount = Math.max(1, peerSlots);
                grid.dataset.ccPeers = String(rowCount);
                grid.style.setProperty("--cc-rows", String(rowCount));
                anchoredTargetEl = tileRootEl;
            } else {
                anchoredTargetEl = null;
                clearGridHostClasses();
                clearTileInlineRect(tileRootEl);
                tileRootEl.className = "cc-activity-tile floating-fallback";
                mountTileInto(getOverlayHost(), tileRootEl);
            }
        }
    } else if (activityState.joined || activityState.loading) {
        anchoredTargetEl = null;
        removeGridSpacer();
        clearGridHostClasses();
        clearSelfReplacedHosts();
        ensurePipResizeHandles(tileRootEl);
        tileRootEl.className = "cc-activity-tile pip-mode";
        tileRootEl.style.borderRadius = "";
        mountTileInto(getOverlayHost(), tileRootEl);
        const floatRect = ensureDefaultPipRect();
        applyPipRectToTile(tileRootEl, floatRect);
    } else {
        removeActivityTileDom();
        return;
    }

    // 2. Populate or update tile contents now that tileRootEl is attached in its target slot
    if (activityState.joined && activityState.embedUrl) {
        if (!tileFrameEl || tileFrameEl.parentElement !== tileRootEl) {
            tileRootEl.textContent = "";
            const iframe = document.createElement("iframe");
            iframe.className = "cc-activity-frame";
            iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen; accelerometer; gyroscope; clipboard-write");
            iframe.setAttribute("allowfullscreen", "true");
            iframe.addEventListener("load", () => syncFrameHostState());
            tileRootEl.appendChild(iframe);
            if (tileRootEl.classList.contains("pip-mode")) ensurePipResizeHandles(tileRootEl);
            tileFrameEl = iframe;
            loadedFrameSrc = "";
        }
        const resolvedBaseUrl = appendViewerProfileParams(activityState.embedUrl, false);
        if (loadedFrameSrc !== resolvedBaseUrl) {
            loadedFrameSrc = resolvedBaseUrl;
            tileFrameEl.src = appendViewerProfileParams(activityState.embedUrl, true);
        }
        syncSecureTunnelPill(tileRootEl);
    } else if (activityState.loading) {
        if (tileFrameEl) {
            tileFrameEl.src = "about:blank";
            tileFrameEl = null;
            loadedFrameSrc = "";
        }
        let loadWrap = tileRootEl.querySelector(".cc-activity-loading") as HTMLElement | null;
        if (!loadWrap) {
            tileRootEl.textContent = "";
            loadWrap = document.createElement("div");
            loadWrap.className = "cc-activity-loading";

            const bgImg = document.createElement("img");
            bgImg.className = "cc-tile-load-bg";
            bgImg.alt = "";
            bgImg.onload = () => bgImg.classList.add("visible");
            bgImg.onerror = () => bgImg.classList.remove("visible");

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "cc-tile-load-cancel";
            cancelBtn.textContent = "✕";
            cancelBtn.onclick = e => {
                e.stopPropagation();
                stopLoadingTelemetryPoll();
                activityState.loading = false;
                activityState.loadingLogo = "";
                activityState.loadingBg = "";
                activityState.loadingPct = 12;
                activityState.isHost = false;
                ensureTileMountAndRender();
                void getNative()?.cancelLaunch?.().catch(() => {});
            };

            const brand = document.createElement("div");
            brand.className = "cc-tile-loader-brand";

            const logoWrap = document.createElement("div");
            logoWrap.className = "cc-tile-logo-wrap";
            const logoBase = document.createElement("img");
            logoBase.className = "cc-tile-logo-base";
            logoBase.alt = "";
            const logoFill = document.createElement("img");
            logoFill.className = "cc-tile-logo-fill";
            logoFill.alt = "";
            logoWrap.append(logoBase, logoFill);

            const titleWrap = document.createElement("div");
            titleWrap.className = "cc-tile-title-wrap";
            const titleMask = document.createElement("span");
            titleMask.className = "cc-tile-title-mask";
            titleWrap.appendChild(titleMask);

            logoBase.onload = () => {
                logoWrap.classList.add("visible");
                titleWrap.classList.add("hidden");
            };
            logoBase.onerror = () => {
                logoWrap.classList.remove("visible");
                titleWrap.classList.remove("hidden");
            };

            brand.append(logoWrap, titleWrap);
            loadWrap.append(bgImg, cancelBtn, brand);
            tileRootEl.appendChild(loadWrap);
            if (tileRootEl.classList.contains("pip-mode")) ensurePipResizeHandles(tileRootEl);
        }

        const pct = Math.max(8, Math.min(96, Number(activityState.loadingPct || 14)));
        loadWrap.style.setProperty("--load-pct", `${pct.toFixed(1)}%`);

        const titleMaskEl = loadWrap.querySelector(".cc-tile-title-mask") as HTMLElement | null;
        if (titleMaskEl) titleMaskEl.textContent = activityState.title || "CinemaCord";

        const bgEl = loadWrap.querySelector(".cc-tile-load-bg") as HTMLImageElement | null;
        if (bgEl) {
            const desiredBg = activityState.loadingBg || "";
            if (desiredBg && bgEl.dataset.loadedUrl !== desiredBg) {
                bgEl.dataset.loadedUrl = desiredBg;
                bgEl.classList.remove("visible");
                bgEl.src = desiredBg;
            } else if (!desiredBg && bgEl.dataset.loadedUrl) {
                bgEl.dataset.loadedUrl = "";
                bgEl.classList.remove("visible");
                bgEl.removeAttribute("src");
            }
        }

        const logoWrapEl = loadWrap.querySelector(".cc-tile-logo-wrap") as HTMLElement | null;
        const logoBaseEl = loadWrap.querySelector(".cc-tile-logo-base") as HTMLImageElement | null;
        const logoFillEl = loadWrap.querySelector(".cc-tile-logo-fill") as HTMLImageElement | null;
        const titleWrapEl = loadWrap.querySelector(".cc-tile-title-wrap") as HTMLElement | null;
        const desiredLogo = activityState.loadingLogo || "";
        if (logoBaseEl && logoFillEl && logoWrapEl && titleWrapEl) {
            if (desiredLogo && logoBaseEl.dataset.loadedUrl !== desiredLogo) {
                logoBaseEl.dataset.loadedUrl = desiredLogo;
                logoBaseEl.src = desiredLogo;
                logoFillEl.src = desiredLogo;
            } else if (!desiredLogo) {
                logoBaseEl.dataset.loadedUrl = "";
                logoWrapEl.classList.remove("visible");
                titleWrapEl.classList.remove("hidden");
            }
        }
    } else if (activityState.inviteUrl) {
        if (tileFrameEl) {
            tileFrameEl.src = "about:blank";
            tileFrameEl = null;
            loadedFrameSrc = "";
        }
        if (!tileRootEl.querySelector(".cc-activity-invite") || tileRootEl.dataset.inviteToken !== (activityState.token || "")) {
            tileRootEl.dataset.inviteToken = activityState.token || "";
            tileRootEl.textContent = "";
            const inv = document.createElement("div");
            inv.className = "cc-activity-invite";

            const dismiss = document.createElement("button");
            dismiss.type = "button";
            dismiss.className = "cc-invite-dismiss";
            dismiss.textContent = "✕";
            dismiss.onclick = e => {
                e.stopPropagation();
                if (activityState.token) dismissedTokens.add(activityState.token);
                activityState.inviteUrl = null;
                activityState.token = null;
                ensureTileMountAndRender();
            };

            const emblem = document.createElement("div");
            emblem.className = "cc-invite-emblem";
            emblem.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><polygon points="8 5 19 12 8 19 8 5"/></svg>';

            const title = document.createElement("div");
            title.className = "cc-invite-title";
            title.textContent = activityState.title || "CinemaCord";

            let modeBadge: HTMLElement | null = null;
            if (activityState.inviteMode === "torrent-direct") {
                modeBadge = document.createElement("div");
                modeBadge.className = "cc-invite-sub";
                modeBadge.textContent = t().tileP2pBadge;
            }

            const joinBtn = document.createElement("button");
            joinBtn.type = "button";
            joinBtn.className = "cc-invite-join-btn";
            joinBtn.textContent = activityState.inviteMode === "torrent-direct" ? t().tileJoinP2pBtn : t().tileJoinBtn;
            joinBtn.onclick = e => {
                e.stopPropagation();
                if (activityState.inviteUrl) {
                    void joinActivityFromUrl(activityState.inviteUrl, activityState.title);
                }
            };

            if (modeBadge) {
                inv.append(dismiss, emblem, title, modeBadge, joinBtn);
            } else {
                inv.append(dismiss, emblem, title, joinBtn);
            }
            tileRootEl.appendChild(inv);
        }
    }

    syncFrameHostState();
}

function detectInviteMode(roomUrl: string): StreamShareMode {
    return /[?&]mode=torrent\b/i.test(roomUrl) ? "torrent-direct" : "tunnel";
}

async function peekRemoteRoomState(roomUrl: string, token: string | null): Promise<(CinemaRoomSnapshot & { closed?: boolean; unreachable?: boolean; reason?: string; }) | null> {
    if (!token) return null;
    const s = t();
    let u: URL;
    try {
        u = new URL(roomUrl);
    } catch {
        return { closed: true, unreachable: true, reason: s.peekInvalidLink } as any;
    }
    const stateUrl = `${u.origin}/api/room/${encodeURIComponent(token)}/state`;
    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const resp = await fetch(stateUrl, {
                cache: "no-store",
                signal: AbortSignal.timeout(attempt === 0 ? 4500 : 6500)
            });
            lastStatus = resp.status;
            if (resp.status === 404 || resp.status === 410) {
                const body = await resp.json().catch(() => null) as { reason?: string; error?: string; } | null;
                if (attempt === 0) {
                    await new Promise(r => setTimeout(r, 900));
                    continue;
                }
                return {
                    closed: true,
                    reason: body?.reason || s.peekSessionEnded
                } as any;
            }
            if (resp.status === 502 || resp.status === 503 || resp.status === 504 || resp.status === 530) {
                if (attempt === 0) {
                    await new Promise(r => setTimeout(r, 900));
                    continue;
                }
                return {
                    closed: true,
                    unreachable: true,
                    reason: s.peekLinkExpired
                } as any;
            }
            if (!resp.ok) {
                if (attempt === 0) continue;
                return {
                    closed: true,
                    unreachable: true,
                    reason: s.peekHttpErr(resp.status)
                } as any;
            }
            const parsed = await resp.json().catch(() => null);
            if (!parsed || typeof parsed !== "object") {
                return {
                    closed: true,
                    unreachable: true,
                    reason: s.peekNotActive
                } as any;
            }
            return parsed;
        } catch {
            if (attempt === 0) {
                await new Promise(r => setTimeout(r, 900));
                continue;
            }
        }
    }
    return {
        closed: true,
        unreachable: true,
        reason: lastStatus ? s.peekExpiredHttp(lastStatus) : s.peekUnreachable
    } as any;
}

function cleanIpcErrorMessage(err: unknown, fallback: string): string {
    const raw = err instanceof Error ? err.message : String(err || "");
    const stripped = raw
        .replace(/^Error invoking remote method '[^']+':\s*/i, "")
        .replace(/^(?:Error|TypeError):\s*/i, "")
        .trim();
    return stripped || fallback;
}

function openTorrentDirectPreJoinModal(
    displayTitle: string,
    hostName: string,
    onConfirm: () => Promise<void>
) {
    const s = t();
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = s.p2pWarnTitle;

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = s.p2pWarnDesc(displayTitle, hostName);

    const errEl = document.createElement("div");
    errEl.className = "cc-url-error";

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cc-url-btn cancel";
    cancelBtn.textContent = s.cancel;

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "cc-url-btn confirm";
    confirmBtn.textContent = s.p2pConfirmBtn;

    const closeModal = () => {
        window.removeEventListener("keydown", onKey, true);
        backdrop.remove();
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape" && !confirmBtn.disabled) {
            ev.preventDefault();
            closeModal();
        }
    };

    cancelBtn.onclick = () => { if (!confirmBtn.disabled) closeModal(); };
    backdrop.onclick = () => { if (!confirmBtn.disabled) closeModal(); };
    confirmBtn.onclick = async () => {
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
        confirmBtn.textContent = s.p2pConnectingBtn;
        errEl.textContent = "";
        try {
            await onConfirm();
            closeModal();
        } catch (err) {
            confirmBtn.disabled = false;
            cancelBtn.disabled = false;
            confirmBtn.textContent = s.p2pConfirmBtn;
            errEl.textContent = cleanIpcErrorMessage(err, s.p2pFallbackErr);
        }
    };

    actions.append(cancelBtn, confirmBtn);
    card.append(title, desc, errEl, actions);
    backdrop.appendChild(card);
    getOverlayHost().appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
}

function openConnectionChoiceModal(
    displayTitle: string,
    hostName: string,
    onTunnel: () => void,
    onP2p: () => void
) {
    const s = t();
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = s.connModalTitle;

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = s.connModalHostLine(displayTitle, hostName);

    const hint = document.createElement("p");
    hint.className = "cc-url-modal-hint";
    hint.textContent = s.connModalHint;

    const grid = document.createElement("div");
    grid.className = "cc-mode-grid";

    const closeModal = () => {
        window.removeEventListener("keydown", onKey, true);
        backdrop.remove();
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
            ev.preventDefault();
            closeModal();
        }
    };

    const makeCard = (opts: {
        iconSvg: string;
        accent: "tunnel" | "torrent" | "best" | "youtube";
        titleText: string;
        badgeText: string;
        badgeClass?: string;
        descText: string;
        primary?: boolean;
        onClick: () => void;
    }) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cc-mode-card cc-mode-card-rich" + (opts.primary ? " cc-mode-card-primary" : "");

        const iconBox = document.createElement("div");
        iconBox.className = `cc-mode-icon ${opts.accent}`;
        iconBox.innerHTML = opts.iconSvg;

        const body = document.createElement("div");
        body.className = "cc-mode-body";

        const head = document.createElement("div");
        head.className = "cc-mode-card-head";

        const label = document.createElement("span");
        label.textContent = opts.titleText;

        const badge = document.createElement("span");
        badge.className = `cc-mode-pill ${opts.accent} ${opts.badgeClass || ""}`;
        badge.textContent = opts.badgeText;

        head.append(label, badge);

        const d = document.createElement("div");
        d.className = "cc-mode-card-desc";
        d.textContent = opts.descText;

        body.append(head, d);
        btn.append(iconBox, body);
        btn.onclick = opts.onClick;
        return btn;
    };

    const optTunnel = makeCard({
        iconSvg: MODE_ICONS.tunnel,
        accent: "tunnel",
        titleText: s.connTunnelTitle,
        badgeText: s.connTunnelBadge,
        badgeClass: "cc-badge-primary",
        descText: s.connTunnelDesc,
        primary: true,
        onClick: () => {
            closeModal();
            onTunnel();
        }
    });

    const optP2p = makeCard({
        iconSvg: MODE_ICONS.torrent,
        accent: "torrent",
        titleText: s.connP2pTitle,
        badgeText: s.connP2pBadge,
        badgeClass: "cc-badge-secondary",
        descText: s.connP2pDesc,
        primary: false,
        onClick: () => {
            closeModal();
            onP2p();
        }
    });

    grid.append(optTunnel, optP2p);
    card.append(title, desc, hint, grid);
    backdrop.appendChild(card);
    backdrop.onclick = closeModal;
    getOverlayHost().appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
}

function joinTunnelViewer(embedUrl: string, roomUrl: string, token: string | null, title: string, remoteSnap?: CinemaRoomSnapshot | null) {
    activityState.joined = true;
    activityState.embedUrl = embedUrl;
    activityState.inviteUrl = null;
    activityState.shareUrl = roomUrl;
    activityState.poster = remoteSnap?.media?.poster || "";
    activityState.title = title || "CinemaCord";
    activityState.token = token;
    activityState.isHost = false;
    activityState.isMirror = false;
    activityState.maximized = false;
    activityState.popoutPip = false;
    activityState.videoAspectRatio = 16 / 9;
    rememberSessionVoiceChannel();
    ensureTileMountAndRender();
    void updateCinemaRichPresence({
        title: activityState.title,
        subtitle: remoteSnap?.media?.subtitle || "",
        poster: activityState.poster,
        positionSec: Number(remoteSnap?.expectedTimeSec || 0),
        durationSec: Number(remoteSnap?.hls?.durationSec || 0),
        paused: Boolean(remoteSnap?.paused),
        viewers: Math.max(1, Number(remoteSnap?.viewers || 1)),
        publicUrl: roomUrl,
        token: token || ""
    }, true);
}

async function joinActivityFromUrl(roomUrl: string, title = "CinemaCord") {
    const parsed = parseCinemaLink(roomUrl);
    const token = parsed?.token || null;
    const isWebRtcPage = Boolean(parsed?.isWebRtcPage);
    const native = getNative();
    let embedUrl = isWebRtcPage ? "" : `${roomUrl}${roomUrl.includes("?") ? "&" : "?"}embed=1`;
    let isHost = false;
    let hostSnap: CinemaRoomSnapshot | null = null;
    try {
        const st = await native?.getStatus?.();
        if (st?.activeRoom && st.hostSecret && token && st.activeRoom.token === token && !st.activeRoom.isMirror) {
            embedUrl = `${st.activeRoom.localUrl}?embed=1&host=${encodeURIComponent(st.hostSecret)}`;
            isHost = true;
            hostSnap = st.activeRoom;
        }
    } catch {}

    if (isHost) {
        activityState.loading = false;
        activityState.joined = true;
        activityState.embedUrl = embedUrl;
        activityState.inviteUrl = null;
        activityState.shareUrl = hostSnap?.publicUrl || roomUrl;
        activityState.poster = hostSnap?.media?.poster || activityState.poster || "";
        activityState.title = hostSnap?.media?.title || title;
        activityState.token = token;
        activityState.isHost = true;
        activityState.isMirror = false;
        activityState.maximized = false;
        activityState.popoutPip = false;
        rememberSessionVoiceChannel();
        ensureTileMountAndRender();
        void updateCinemaRichPresence({
            title: activityState.title,
            subtitle: hostSnap?.media?.subtitle || "",
            poster: activityState.poster,
            positionSec: Number(hostSnap?.expectedTimeSec || 0),
            durationSec: Number(hostSnap?.hls?.durationSec || 0),
            paused: Boolean(hostSnap?.paused),
            viewers: Math.max(1, Number(hostSnap?.viewers || 1)),
            publicUrl: activityState.shareUrl,
            token: token || ""
        }, true);
        return;
    }

    if (parsed?.irohTicket && token && native?.joinIrohRoom) {
        try {
            const irohRes = await native.joinIrohRoom(parsed.irohTicket);
            if (irohRes?.ok && irohRes.session?.localBaseUrl) {
                const irohBase = irohRes.session.localBaseUrl.replace(/\/+$/, "");
                const irohRoomUrl = `${irohBase}/cinema/${encodeURIComponent(token)}`;
                const irohSnap = await peekRemoteRoomState(irohRoomUrl, token);
                if (irohSnap && !irohSnap.closed && irohSnap.token) {
                    const modeLabel = irohRes.session.mode === "iroh-direct" ? "P2P directo" : "P2P relay";
                    try { showToast?.(`CinemaCord: Conectado por ${modeLabel} (iroh)`); } catch {}
                    joinTunnelViewer(
                        `${irohRoomUrl}?embed=1`,
                        roomUrl,
                        token,
                        irohSnap.media?.title || title || "CinemaCord",
                        irohSnap
                    );
                    return;
                }
                void native.leaveIrohSession?.(irohRes.session.sessionId).catch(() => {});
            }
        } catch (err) {
            console.warn("[CinemaCord] iroh join fallback:", err);
        }
    }

    if (isWebRtcPage) {
        try { showToast?.("CinemaCord: No se pudo conectar por iroh; abriendo sala WebRTC en el navegador..."); } catch {}
        try { window.open(roomUrl, "_blank", "noopener,noreferrer"); } catch {}
        return;
    }
    const remoteSnap = await peekRemoteRoomState(roomUrl, token);
    if (!remoteSnap || remoteSnap.closed || !remoteSnap.token) {
        const reason = remoteSnap?.reason || t().peekUnavailableFallback;
        try { showToast?.(`CinemaCord: ${reason}`); } catch {}
        if (token) dismissedTokens.add(token);
        if (!activityState.joined && (!token || activityState.token === token)) {
            activityState.inviteUrl = null;
            activityState.token = null;
            ensureTileMountAndRender();
        }
        return;
    }

    const startP2pJoin = (displayTitle: string, hostName: string) => {
        openTorrentDirectPreJoinModal(displayTitle, hostName, async () => {
            const s = t();
            if (!native?.joinTorrentDirectRoom) {
                throw new Error(s.p2pConnectorUnavailable);
            }
            const res = await native.joinTorrentDirectRoom(getHostDisplayName(), roomUrl);
            if (!res?.snapshot?.localUrl) {
                throw new Error(s.p2pStartErr);
            }
            try { showToast?.(s.toastP2pConnected); } catch {}
            activityState.joined = true;
            activityState.embedUrl = `${res.snapshot.localUrl}?embed=1`;
            activityState.inviteUrl = null;
            activityState.shareUrl = roomUrl;
            activityState.poster = res.snapshot.media?.poster || remoteSnap?.media?.poster || "";
            activityState.title = res.snapshot.media?.title || displayTitle;
            activityState.token = res.snapshot.token;
            activityState.isHost = false;
            activityState.isMirror = true;
            activityState.maximized = false;
            activityState.popoutPip = false;
            activityState.videoAspectRatio = 16 / 9;
            rememberSessionVoiceChannel();
            ensureTileMountAndRender();
            void updateCinemaRichPresence({
                title: activityState.title,
                subtitle: res.snapshot.media?.subtitle || remoteSnap?.media?.subtitle || "",
                poster: activityState.poster,
                positionSec: Number(res.snapshot.expectedTimeSec || remoteSnap?.expectedTimeSec || 0),
                durationSec: Number(res.snapshot.hls?.durationSec || remoteSnap?.hls?.durationSec || 0),
                paused: Boolean(res.snapshot.paused),
                viewers: Math.max(1, Number(res.snapshot.viewers || remoteSnap?.viewers || 1)),
                publicUrl: roomUrl,
                token: token || res.snapshot.token
            }, true);
        });
    };

    const displayTitle = remoteSnap.media?.title || title || "CinemaCord";
    const hostName = remoteSnap.hostName || "Host";

    // Legacy torrent-direct-only host room (blocks tunnel video): go straight to P2P pre-join modal
    if (remoteSnap.streamMode === "torrent-direct") {
        startP2pJoin(displayTitle, hostName);
        return;
    }

    const hasTorrent = Boolean(remoteSnap.media?.infoHash || remoteSnap.media?.magnetUri);
    if (!hasTorrent) {
        joinTunnelViewer(embedUrl, roomUrl, token, displayTitle, remoteSnap);
        return;
    }

    openConnectionChoiceModal(
        displayTitle,
        hostName,
        () => {
            try { showToast?.(t().toastTunnelConnecting); } catch {}
            joinTunnelViewer(embedUrl, roomUrl, token, displayTitle, remoteSnap);
        },
        () => startP2pJoin(displayTitle, hostName)
    );
}

function registerInviteFromChat(roomUrl: string, title: string, modeHint?: StreamShareMode) {
    if (activityState.joined || activityState.loading) return;
    const parsed = parseCinemaLink(roomUrl);
    const token = parsed?.token || null;
    if (!token || dismissedTokens.has(token) || probingInviteTokens.has(token)) return;
    const nextMode = modeHint || detectInviteMode(roomUrl);
    if (activityState.token === token && activityState.inviteUrl === roomUrl && activityState.inviteMode === nextMode) return;

    // Verify the room is ACTUALLY LIVE right now before showing any invite tile in the voice call
    // (old/closed links sitting in chat history must NEVER spawn a ghost tile or replace your user tile).
    probingInviteTokens.add(token);
    void (async () => {
        try {
            if (parsed?.isWebRtcPage) {
                if (!parsed.irohTicket) {
                    return;
                }
                const irohRes = await getNative()?.joinIrohRoom?.(parsed.irohTicket);
                if (!irohRes?.ok || !irohRes.session?.localBaseUrl) {
                    dismissedTokens.add(token);
                    return;
                }
                const irohRoomUrl = `${irohRes.session.localBaseUrl.replace(/\/+$/, "")}/cinema/${encodeURIComponent(token)}`;
                const snap = await peekRemoteRoomState(irohRoomUrl, token);
                void getNative()?.leaveIrohSession?.(irohRes.session.sessionId).catch(() => {});
                if (!snap || snap.closed || !snap.token) {
                    dismissedTokens.add(token);
                    return;
                }
                if (activityState.joined || activityState.loading || dismissedTokens.has(token)) return;
                activityState.inviteUrl = roomUrl;
                activityState.inviteMode = "tunnel";
                activityState.token = token;
                activityState.title = snap.media?.title || title || "CinemaCord";
                if (findVisibleCallContainer()) ensureTileMountAndRender();
                return;
            }
            let u: URL;
            try { u = new URL(roomUrl); } catch { dismissedTokens.add(token); return; }
            const stateUrl = `${u.origin}/api/room/${encodeURIComponent(token)}/state`;
            const resp = await fetch(stateUrl, {
                cache: "no-store",
                signal: AbortSignal.timeout(3500)
            });
            if (!resp.ok) {
                dismissedTokens.add(token);
                return;
            }
            const snap = await resp.json().catch(() => null) as (CinemaRoomSnapshot & { closed?: boolean; }) | null;
            if (!snap || snap.closed || !snap.token) {
                dismissedTokens.add(token);
                return;
            }
            if (activityState.joined || activityState.loading || dismissedTokens.has(token)) return;
            activityState.inviteUrl = roomUrl;
            activityState.inviteMode = snap.streamMode === "torrent-direct" ? "torrent-direct" : nextMode;
            activityState.token = token;
            activityState.title = snap.media?.title || title || "CinemaCord";
            if (findVisibleCallContainer()) {
                ensureTileMountAndRender();
            }
        } catch {
            // Unreachable/dead tunnel from an old session -> never show a ghost invite tile
            dismissedTokens.add(token);
        } finally {
            probingInviteTokens.delete(token);
        }
    })();
}

function extractInviteMeta(rawText: string | undefined | null, roomUrl: string): { title: string; mode: StreamShareMode; } {
    const firstLine = String(rawText || "").split("\n")[0]
        ?.replace(/·\s*🧲.*$/i, "")
        ?.replace(/[*🎬]/g, "")
        ?.trim() || "CinemaCord";
    const mode: StreamShareMode = (detectInviteMode(roomUrl) === "torrent-direct" || /Torrent Directo/i.test(String(rawText || "")))
        ? "torrent-direct"
        : "tunnel";
    return { title: firstLine.slice(0, 80), mode };
}

function scanVisibleChatForInvite() {
    if (activityState.joined || activityState.loading || !findVisibleCallContainer()) return;
    const links = Array.from(document.querySelectorAll('a[href*="/cinema/"], a[href*="/p2p/#"]')) as HTMLAnchorElement[];
    for (let i = links.length - 1; i >= 0; i--) {
        const a = links[i];
        const href = a.href || a.textContent || "";
        const parsed = parseCinemaLink(href);
        if (!parsed) continue;
        const msgEl = a.closest('[id^="chat-messages-"], [class*="message_"]');
        const contentEl = msgEl?.querySelector('[id^="message-content-"], [class*="messageContent_"]') || msgEl;
        const meta = extractInviteMeta(contentEl?.textContent, parsed.url);
        registerInviteFromChat(parsed.url, meta.title, meta.mode);
        return;
    }
}

async function uploadPosterToChannel(channelId: string, posterUrl?: string): Promise<string | null> {
    if (!posterUrl) return null;
    const { RestAPI } = getCommonStores();
    if (!RestAPI?.post) return null;
    try {
        const img = await getNative()?.fetchPosterImage?.(posterUrl);
        if (!img?.base64) return null;
        const bin = atob(img.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: img.mime });

        const slotRes = await RestAPI.post({
            url: `/channels/${channelId}/attachments`,
            body: {
                files: [{ filename: img.filename, file_size: bytes.byteLength, id: "0", is_clip: false }]
            }
        });
        const att = slotRes?.body?.attachments?.[0];
        if (!att?.upload_url || !att?.upload_filename) return null;

        const putRes = await fetch(att.upload_url, {
            method: "PUT",
            headers: { "Content-Type": img.mime },
            body: blob
        });
        if (!putRes.ok) return null;

        const nonce = String((BigInt(Date.now()) - 1420070400000n) << 22n);
        const postRes: any = await RestAPI.post({
            url: `/channels/${channelId}/messages`,
            body: {
                channel_id: channelId,
                content: "",
                nonce,
                sticker_ids: [],
                type: 0,
                attachments: [{
                    id: String(att.id ?? "0"),
                    filename: img.filename,
                    uploaded_filename: att.upload_filename
                }]
            }
        });
        return postRes?.body?.id ? String(postRes.body.id) : null;
    } catch (err) {
        console.warn("[CinemaCord] No se pudo subir la carátula al chat:", err);
        return null;
    }
}

const sharedInviteMessages: Array<{ channelId: string; messageId: string }> = [];

async function deleteSharedInviteMessages() {
    if (!sharedInviteMessages.length) return;
    const { RestAPI } = getCommonStores();
    const toDelete = sharedInviteMessages.splice(0, sharedInviteMessages.length);
    if (!RestAPI?.del) return;
    for (const msg of toDelete) {
        try {
            await RestAPI.del({ url: `/channels/${msg.channelId}/messages/${msg.messageId}` });
        } catch {}
    }
}

let secureTunnelIdleTimer: number | null = null;

function bumpSecureTunnelActivity(root: HTMLElement) {
    root.classList.remove("cc-pill-idle");
    if (secureTunnelIdleTimer !== null) {
        window.clearTimeout(secureTunnelIdleTimer);
    }
    secureTunnelIdleTimer = window.setTimeout(() => {
        root.classList.add("cc-pill-idle");
    }, 2400);
}

function syncSecureTunnelPill(root: HTMLElement) {
    const shouldShow = Boolean(
        activityState.isHost &&
        activityState.joined &&
        activityState.pendingSecureTunnelUrl &&
        !activityState.secureTunnelActivated
    );
    const existing = root.querySelector(".cc-secure-tunnel-pill") as HTMLButtonElement | null;
    if (!shouldShow) {
        existing?.remove();
        return;
    }
    if (root.dataset.ccPillBound !== "1") {
        root.dataset.ccPillBound = "1";
        root.addEventListener("mousemove", () => bumpSecureTunnelActivity(root));
        root.addEventListener("mouseenter", () => bumpSecureTunnelActivity(root));
        root.addEventListener("mouseleave", () => root.classList.add("cc-pill-idle"));
    }
    if (!existing) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cc-secure-tunnel-pill";
        btn.innerHTML = `<span class="cc-secure-dot"></span><span>Activar túnel seguro</span>`;
        btn.onclick = ev => {
            ev.stopPropagation();
            const url = activityState.pendingSecureTunnelUrl;
            const tok = activityState.token;
            if (!url || !tok) return;
            activityState.secureTunnelActivated = true;
            activityState.shareUrl = url;
            btn.remove();
            void updateCinemaRichPresence({ publicUrl: url, poster: activityState.poster || "" }, true);
            void shareCinemaLinkIfNeeded(activityState.title, url, tok, activityState.poster || "", "tunnel", true);
        };
        root.appendChild(btn);
        bumpSecureTunnelActivity(root);
    }
}

async function shareCinemaLinkIfNeeded(finalTitle: string, shareUrl: string, token: string, posterUrl?: string, _streamMode: StreamShareMode = "tunnel", force = false) {
    if (!settings.store.autoShareLinkInChat || !shareUrl || !/^https:\/\//i.test(shareUrl)) return;
    if (!force && lastSharedToken === token) return;

    await deleteSharedInviteMessages();

    const s = t();
    let finalShareUrl = shareUrl;
    if (!/\/p2p\/?#/i.test(finalShareUrl) && !/#iroh=/i.test(finalShareUrl)) {
        try {
            const irohInfo = await getNative()?.getIrohTicket?.();
            if (irohInfo?.enabled && irohInfo.ticket) {
                finalShareUrl = `${finalShareUrl.split("#")[0]}#iroh=${encodeURIComponent(irohInfo.ticket)}`;
            }
        } catch {}
    }
    const hasPoster = Boolean(posterUrl && /^https?:\/\//i.test(posterUrl));
    const msgContent = hasPoster
        ? `🎬 **${finalTitle}**\n[${s.chatJoinLinkText}](${finalShareUrl})`
        : `> 🎬 **${finalTitle}**\n> [${s.chatJoinLinkText}](${finalShareUrl})`;
    const { RestAPI } = getCommonStores();

    const candidates = resolveTargetShareChannels();
    for (const channelId of candidates) {
        try {
            const posterMsgId = await uploadPosterToChannel(channelId, posterUrl);
            if (posterMsgId) sharedInviteMessages.push({ channelId, messageId: posterMsgId });
            let linkMsgId: string | null = null;
            if (RestAPI?.post) {
                try {
                    const nonce = String((BigInt(Date.now()) - 1420070400000n) << 22n);
                    const postRes: any = await RestAPI.post({
                        url: `/channels/${channelId}/messages`,
                        body: {
                            channel_id: channelId,
                            content: msgContent,
                            nonce,
                            flags: 0
                        }
                    });
                    linkMsgId = postRes?.body?.id ? String(postRes.body.id) : null;
                } catch {
                    await sendMessage(channelId, { content: msgContent });
                }
            } else {
                await sendMessage(channelId, { content: msgContent });
            }
            if (linkMsgId) sharedInviteMessages.push({ channelId, messageId: linkMsgId });
            lastSharedToken = token;
            try { showToast?.(s.toastInviteSent(finalTitle)); } catch {}
            return;
        } catch (err) {
            console.warn("[CinemaCord] No se pudo enviar el enlace al canal", channelId, err);
        }
    }

    lastSharedToken = token;
    try { copyWithToast(finalShareUrl, s.toastLinkCopied); } catch {}
}

const pendingTunnelUrlByToken = new Map<string, string>();

let loadingTelemetryTimer: number | null = null;

function stopLoadingTelemetryPoll() {
    if (loadingTelemetryTimer !== null) {
        window.clearInterval(loadingTelemetryTimer);
        loadingTelemetryTimer = null;
    }
}

function startLoadingTelemetryPoll() {
    if (loadingTelemetryTimer !== null) return;
    loadingTelemetryTimer = window.setInterval(async () => {
        if (!activityState.loading) {
            stopLoadingTelemetryPoll();
            return;
        }
        try {
            const tel = await getNative()?.getLaunchTelemetry?.();
            if (!activityState.loading) {
                stopLoadingTelemetryPoll();
                return;
            }
            if (tel && tel.active) {
                const rawPct = Number(tel.pct || 0);
                // Map daemon telemetry smoothly into 14%..92% and never move backwards
                const mapped = Math.min(92, Math.max(14, rawPct * 0.88 + 10));
                activityState.loadingPct = Math.max(activityState.loadingPct || 14, mapped);
                if (tel.title && !/^(Conectando|Stream directo|CinemaCord)/i.test(tel.title)) {
                    activityState.title = tel.title;
                }
            } else {
                // Gentle crawl so the title fill always feels responsive while connecting
                activityState.loadingPct = Math.min(82, (activityState.loadingPct || 14) + 1.5);
            }
            ensureTileMountAndRender();
        } catch {}
    }, 350);
}

async function applyStartedRoom(res: { snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }) {
    stopLoadingTelemetryPoll();
    const token = res.snapshot.token;
    const pendingPublic = pendingTunnelUrlByToken.get(token) || "";
    if (pendingPublic) pendingTunnelUrlByToken.delete(token);
    const tunnelRoomUrl = res.tunnel?.publicUrl
        ? `${res.tunnel.publicUrl.replace(/\/+$/, "")}/cinema/${encodeURIComponent(token)}`
        : "";
    const publicShare = res.snapshot.publicUrl || pendingPublic || tunnelRoomUrl || "";
    const embedUrl = `${res.snapshot.localUrl}?embed=1&host=${encodeURIComponent(res.hostSecret)}`;
    const finalTitle = res.snapshot.media?.title || "CinemaCord";
    const posterUrl = res.snapshot.media?.poster || "";
    const mode: StreamShareMode = res.snapshot.streamMode === "torrent-direct" ? "torrent-direct" : "tunnel";

    let localMediaPort = 0;
    try { localMediaPort = Number(new URL(res.snapshot.localUrl).port) || 0; } catch {}
    if (localMediaPort > 0) {
        webrtcSeeder.setSource({
            token,
            title: finalTitle,
            localServerPort: localMediaPort,
            active: true
        });
    }

    const irohPromise = getNative()?.getIrohTicket?.().catch(() => null) ?? Promise.resolve(null);
    const wsConnectPromise = localMediaPort > 0
        ? Promise.race([
            webrtcSeeder.ensureConnected().catch(() => null),
            new Promise<null>(resolve => window.setTimeout(() => resolve(null), 3500))
        ])
        : Promise.resolve(null);

    activityState.loading = false;
    activityState.loadingLogo = "";
    activityState.loadingBg = "";
    activityState.loadingPct = 12;
    activityState.joined = true;
    activityState.embedUrl = embedUrl;
    activityState.inviteUrl = null;
    activityState.shareUrl = res.snapshot.localUrl;
    activityState.poster = posterUrl;
    activityState.title = finalTitle;
    activityState.token = token;
    activityState.isHost = true;
    activityState.isMirror = false;
    activityState.maximized = false;
    activityState.popoutPip = false;
    activityState.videoAspectRatio = 16 / 9;
    activityState.pendingSecureTunnelUrl = publicShare || null;
    activityState.secureTunnelActivated = false;
    rememberSessionVoiceChannel();
    void getNative()?.closePipPopoutWindow?.().catch(() => {});
    ensureTileMountAndRender();

    const [irohInfo] = await Promise.all([irohPromise, wsConnectPromise]);
    const irohTicket = (irohInfo?.enabled && irohInfo.ticket) ? irohInfo.ticket : null;
    const p2pUrl = localMediaPort > 0
        ? webrtcSeeder.buildShareUrl(token, finalTitle, irohTicket)
        : publicShare;

    if (p2pUrl) {
        activityState.shareUrl = p2pUrl;
    }
    void updateCinemaRichPresence({
        title: finalTitle,
        subtitle: res.snapshot.media?.subtitle || "",
        poster: posterUrl,
        positionSec: Number(res.snapshot.expectedTimeSec || 0),
        durationSec: Number(res.snapshot.hls?.durationSec || 0),
        paused: Boolean(res.snapshot.paused),
        viewers: Math.max(1, Number(res.snapshot.viewers || 1)),
        publicUrl: p2pUrl || publicShare,
        token
    }, true);

    if (p2pUrl) {
        await shareCinemaLinkIfNeeded(finalTitle, p2pUrl, token, posterUrl, mode);
    }
}

function handleBridgeEventEntry(entry: BridgeEventEntry) {
    if (!entry || !entry.kind) return;
    if (typeof entry.seq === "number") {
        if (entry.seq <= lastHandledBridgeSeq) return;
        lastHandledBridgeSeq = entry.seq;
    }
    if (entry.kind === "starting") {
        const d = entry.data || {};
        const wasLoading = activityState.loading;
        activityState.loading = true;
        activityState.joined = false;
        activityState.embedUrl = null;
        activityState.inviteUrl = null;
        activityState.isHost = true;
        activityState.isMirror = false;
        activityState.maximized = false;
        activityState.pip = false;
        if (typeof d.title === "string" && d.title.trim()) {
            activityState.title = d.title.trim();
        } else if (!wasLoading) {
            activityState.title = "CinemaCord";
        }
        if (typeof d.logoUrl === "string" && d.logoUrl.trim()) {
            activityState.loadingLogo = d.logoUrl.trim();
        } else if (!wasLoading) {
            activityState.loadingLogo = "";
        }
        if (typeof d.backgroundUrl === "string" && d.backgroundUrl.trim()) {
            activityState.loadingBg = d.backgroundUrl.trim();
        } else if (!wasLoading) {
            activityState.loadingBg = "";
        }
        activityState.loadingPct = wasLoading ? Math.max(activityState.loadingPct || 14, 18) : 14;
        ensureTileMountAndRender();
        startLoadingTelemetryPoll();
    } else if (entry.kind === "started" && entry.data?.snapshot) {
        void applyStartedRoom(entry.data);
    } else if (entry.kind === "tunnel-ready" && entry.data?.publicUrl) {
        const tok = entry.data.token || activityState.token || "active";
        if (activityState.joined && (!entry.data.token || activityState.token === entry.data.token)) {
            const posterUrl = entry.data.poster || activityState.poster || "";
            const mode: StreamShareMode = entry.data.streamMode === "torrent-direct" ? "torrent-direct" : "tunnel";
            if (activityState.isHost && lastSharedToken === tok && !activityState.secureTunnelActivated) {
                // Already streaming P2P-first: surface the green "Activar túnel seguro" pill instead of interrupting
                activityState.pendingSecureTunnelUrl = entry.data.publicUrl;
                ensureTileMountAndRender();
            } else {
                activityState.shareUrl = entry.data.publicUrl;
                activityState.pendingSecureTunnelUrl = entry.data.publicUrl;
                activityState.secureTunnelActivated = true;
                void updateCinemaRichPresence({ publicUrl: entry.data.publicUrl, poster: posterUrl }, true);
                void shareCinemaLinkIfNeeded(entry.data.title || activityState.title, entry.data.publicUrl, tok, posterUrl, mode);
            }
        } else if (entry.data.token) {
            pendingTunnelUrlByToken.set(entry.data.token, entry.data.publicUrl);
        }
    } else if (entry.kind === "pip-presence" && entry.data) {
        void updateCinemaRichPresence(entry.data, false);
    } else if (entry.kind === "pip-hud" && entry.data) {
        settings.store.showNetworkHud = Boolean(entry.data.enabled);
    } else if (entry.kind === "pip-volume" && entry.data && typeof entry.data.volume === "number") {
        setSavedPlayerVolume(entry.data.volume, false);
    } else if (entry.kind === "rpc-join" && entry.data) {
        void handleRpcJoinRequest(entry.data);
    } else if (entry.kind === "error" && entry.error) {
        if (activityState.loading && !activityState.embedUrl) {
            stopLoadingTelemetryPoll();
            activityState.loading = false;
            activityState.loadingLogo = "";
            activityState.loadingBg = "";
            activityState.loadingPct = 12;
            activityState.isHost = false;
            ensureTileMountAndRender();
        }
        showToast?.(`${t().toastErrorPrefix}${entry.error}`);
    } else if (entry.kind === "youtube-video-selected" && entry.data) {
        const d = entry.data as { videoId: string; title?: string; thumbnail?: string };
        if (d.videoId) {
            // Immediately show loading screen with thumbnail and title
            activityState.loading = true;
            activityState.loadingLogo = d.thumbnail || `https://i.ytimg.com/vi/${d.videoId}/hqdefault.jpg`;
            activityState.loadingBg = d.thumbnail || `https://i.ytimg.com/vi/${d.videoId}/hqdefault.jpg`;
            activityState.loadingPct = 0;
            activityState.title = d.title || `YouTube Video ${d.videoId}`;
            activityState.isHost = true;
            activityState.joined = false;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
            activityState.isMirror = false;
            activityState.maximized = false;
            activityState.pip = false;
            ensureTileMountAndRender();
            startLoadingTelemetryPoll();

            // Start lightweight synchronized YouTube IFrame room (instant, zero restreaming, ad-free in Electron)
            const native = getNative();
            if (native) {
                const launchPromise = typeof native.startYouTubeSyncRoom === "function"
                    ? native.startYouTubeSyncRoom(getHostDisplayName(), d.videoId, d.title, d.thumbnail, true)
                    : native.startCinemaFromYouTube(getHostDisplayName(), d.videoId, true);
                launchPromise
                    .then(res => {
                        if (res?.snapshot) {
                            void applyStartedRoom(res);
                        }
                    })
                    .catch(err => {
                        stopLoadingTelemetryPoll();
                        activityState.loading = false;
                        activityState.loadingLogo = "";
                        activityState.loadingBg = "";
                        activityState.loadingPct = 12;
                        activityState.isHost = false;
                        ensureTileMountAndRender();
                        const msg = err?.message || String(err);
                        showToast?.(`${t().toastErrorPrefix}${msg}`);
                    });
            }
        }
    } else if (entry.kind === "pip-popout-closed") {
        const reason = String(entry.data?.reason || "dock");
        activityState.popoutPip = false;
        activityState.pip = false;
        if (reason === "close" || reason === "back-youtube") {
            if (reason === "back-youtube") {
                void getNative()?.openYouTubeWindow?.(getHostDisplayName()).catch(() => {});
            }
            clearCinemaRichPresence();
            void deleteSharedInviteMessages();
            sessionConnectedVoiceId = null;
            voiceDisconnectSeenAtMs = null;
            const wasHost = activityState.isHost;
            const wasMirror = activityState.isMirror;
            if (activityState.token) {
                dismissedTokens.add(activityState.token);
                webrtcSeeder.removeSource(activityState.token);
            }
            if (wasHost && lastSharedToken) {
                dismissedTokens.add(lastSharedToken);
                webrtcSeeder.removeSource(lastSharedToken);
            }
            activityState.loading = false;
            activityState.joined = false;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
            activityState.pendingSecureTunnelUrl = null;
            activityState.secureTunnelActivated = false;
            activityState.token = null;
            activityState.isHost = false;
            activityState.isMirror = false;
            activityState.maximized = false;
            ensureTileMountAndRender();
            if (wasHost) {
                void getNative()?.closeCinemaSession?.().catch(() => {});
            } else if (wasMirror) {
                void getNative()?.closeViewerMirror?.().catch(() => {});
            }
        } else {
            ensureTileMountAndRender();
        }
    } else if (entry.kind === "cancel") {
        stopLoadingTelemetryPoll();
        if (activityState.loading && !activityState.embedUrl) {
            activityState.loading = false;
            activityState.loadingLogo = "";
            activityState.loadingBg = "";
            activityState.loadingPct = 12;
            activityState.joined = false;
            activityState.token = null;
            activityState.isHost = false;
            activityState.isMirror = false;
            ensureTileMountAndRender();
        }
    }
}

/* ============================================================================
 * 2. Discord Voice Call Bar Button & Window Messages
 * ==========================================================================*/
function findHorizontalControlRow(anchorBtn: HTMLButtonElement, callRoot: Element): HTMLElement | null {
    let cur: HTMLElement | null = anchorBtn.parentElement;
    for (let depth = 0; depth < 6 && cur && cur !== callRoot; depth++) {
        const cs = window.getComputedStyle(cur);
        const rect = cur.getBoundingClientRect();
        if ((cs.display === "flex" || cs.display === "inline-flex") && cs.flexDirection === "row" && rect.width > 160 && rect.height <= 90) {
            return cur;
        }
        cur = cur.parentElement;
    }
    return anchorBtn.parentElement;
}

function openUrlLauncherModal() {
    const s = t();
    document.getElementById("cc-url-modal-backdrop")?.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = s.urlModalTitle;

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = s.urlModalDesc;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "cc-url-input";
    input.placeholder = s.urlModalPlaceholder;

    const errEl = document.createElement("div");
    errEl.className = "cc-url-error";

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";

    const fileBtn = document.createElement("button");
    fileBtn.type = "button";
    fileBtn.className = "cc-url-btn pick";
    fileBtn.textContent = s.urlPickFileBtn;
    fileBtn.onclick = async () => {
        const picked = await getNative()?.pickLocalMediaFile?.();
        if (!picked?.filePath) return;
        closeModal();
        await launchLocalFileInCall(picked.filePath, "voice");
    };

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cc-url-btn cancel";
    cancelBtn.textContent = s.cancel;

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "cc-url-btn confirm";
    submitBtn.textContent = s.urlOpenBtn;

    const closeModal = () => {
        window.removeEventListener("keydown", onKey, true);
        backdrop.remove();
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
            ev.preventDefault();
            closeModal();
        }
    };

    const submit = async () => {
        const raw = input.value.trim();
        if (!raw) {
            errEl.textContent = s.urlErrEmpty;
            return;
        }
        const parsedRoom = parseCinemaLink(raw);
        if (parsedRoom) {
            closeModal();
            await joinActivityFromUrl(parsedRoom.url, "CinemaCord");
            return;
        }
        const looksLocal = /^([A-Za-z]:[\\/]|\\\\|\/|file:\/\/)/i.test(raw);
        if (/^(https?:\/\/\S+|magnet:\?\S+)/i.test(raw) || looksLocal) {
            const native = getNative();
            if (!native?.startCinemaFromUrl) {
                errEl.textContent = s.urlErrNativeUnavailable;
                return;
            }
            submitBtn.disabled = true;
            submitBtn.textContent = s.urlLoadingBtn;
            errEl.textContent = "";
            try {
                captureActiveChatTargets("voice");
                void native.setRuntimeOptions?.({
                    allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
                    safeHttpsOnly: Boolean(settings.store.safeHttpsOnly),
                    vpnGuardTorrents: Boolean(settings.store.vpnGuardTorrents),
                    streamMode: "tunnel",
                    languagePriority1: String(settings.store.languagePriority1 || "Español"),
                    languagePriority2: String(settings.store.languagePriority2 || "English"),
                    enableP2pSwarm: settings.store.enableP2pSwarm !== false
                }).catch(() => {});
                const res = await native.startCinemaFromUrl(
                    getHostDisplayName(),
                    { sourceUrl: raw, title: looksLocal ? undefined : s.urlExternalStreamTitle },
                    true,
                    "tunnel"
                );
                closeModal();
                if (res?.snapshot) {
                    await applyStartedRoom(res);
                }
            } catch (err) {
                submitBtn.disabled = false;
                submitBtn.textContent = s.urlOpenBtn;
                errEl.textContent = err instanceof Error ? err.message : s.urlErrOpenFailed;
            }
            return;
        }
        errEl.textContent = s.urlErrInvalidScheme;
    };

    cancelBtn.onclick = closeModal;
    backdrop.onclick = closeModal;
    submitBtn.onclick = () => void submit();
    input.onkeydown = ev => {
        if (ev.key === "Enter") {
            ev.preventDefault();
            void submit();
        }
    };

    actions.append(fileBtn, cancelBtn, submitBtn);
    card.append(title, desc, input, errEl, actions);
    backdrop.appendChild(card);
    getOverlayHost().appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
    window.setTimeout(() => input.focus(), 20);
}

function injectVoiceCallBarButton() {
    const callContainers = Array.from(document.querySelectorAll('[class*="callContainer_"]'));
    for (const callEl of callContainers) {
        if (callEl.querySelector("[data-cinemacord-call-btn]")) continue;

        const buttons = Array.from(callEl.querySelectorAll("button"));
        const disconnectBtn = buttons.find(b =>
            /disconnect|desconectar|salir|leave/i.test(b.getAttribute("aria-label") || "") ||
            /disconnect|redButton/i.test(b.className || "")
        );
        if (!disconnectBtn) continue;

        const hostRow = findHorizontalControlRow(disconnectBtn, callEl);
        if (!hostRow || hostRow.querySelector("[data-cinemacord-call-btn]")) continue;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.cinemacordCallBtn = "1";
        btn.className = "cc-voice-bar-btn";
        btn.title = t().voiceBtnTooltip;
        btn.setAttribute("aria-label", t().voiceBtnTooltip);
        btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>';
        btn.onclick = e => {
            e.stopPropagation();
            openStreamModeModal("voice");
        };
        btn.oncontextmenu = e => {
            e.preventDefault();
            e.stopPropagation();
            openUrlLauncherModal();
        };

        let directDisconnectChild: HTMLElement | null = disconnectBtn;
        while (directDisconnectChild && directDisconnectChild.parentElement !== hostRow) {
            directDisconnectChild = directDisconnectChild.parentElement;
        }
        if (directDisconnectChild && directDisconnectChild.parentElement === hostRow) {
            hostRow.insertBefore(btn, directDisconnectChild);
        } else {
            hostRow.appendChild(btn);
        }
    }
}

function scheduleDomSync() {
    if (domScanDebounce !== null) return;
    domScanDebounce = window.setTimeout(() => {
        domScanDebounce = null;
        injectVoiceCallBarButton();
        scanVisibleChatForInvite();
        if (activityState.joined || activityState.inviteUrl) {
            ensureTileMountAndRender();
        }
    }, 240);
}

function onGlobalBridgeEvent(ev: Event) {
    const custom = ev as CustomEvent;
    if (custom?.detail) handleBridgeEventEntry(custom.detail);
}

let activeCallDropHost: HTMLElement | null = null;
let callDropOverlayEl: HTMLElement | null = null;

const CHAT_OR_MODAL_SELECTOR = '[class*="chatContent_"], [class*="channelTextArea_"], [class*="messagesWrapper_"], [class*="channelChatWrapper_"], [class*="standardSidebarView_"], [role="dialog"]';
const CALL_DROP_SELECTORS = '[class*="callContainer_"], [class*="channelCallWrapper_"], [class*="voiceCallWrapper_"], [class*="videoGridWrapper_"]';

function isPointInRect(x: number, y: number, r: DOMRect): boolean {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function isChatOrModalElement(el: Element | null): boolean {
    if (!el) return false;
    return Boolean(el.closest(CHAT_OR_MODAL_SELECTOR));
}

function findVoiceCallDropTarget(ev: DragEvent): HTMLElement | null {
    const dt = ev.dataTransfer;
    if (!dt || !Array.from(dt.types || []).includes("Files")) return null;

    const x = ev.clientX;
    const y = ev.clientY;
    const hasCoords = x > 0 || y > 0;
    const rawTarget = ev.target instanceof Element ? ev.target : null;

    if (isChatOrModalElement(rawTarget)) return null;
    if (hasCoords) {
        const chats = Array.from(document.querySelectorAll(CHAT_OR_MODAL_SELECTOR));
        for (const c of chats) {
            const cr = c.getBoundingClientRect();
            if (cr.width > 0 && cr.height > 0 && isPointInRect(x, y, cr)) return null;
        }
    }

    const candidates = Array.from(document.querySelectorAll(CALL_DROP_SELECTORS)) as HTMLElement[];
    if (candidates.length === 0) {
        const ctrl = document.querySelector('[class*="bottomControls_"]');
        const fallback = ctrl?.closest('[class*="wrapper_"]') as HTMLElement | null;
        if (fallback) candidates.push(fallback);
    }

    let best: HTMLElement | null = null;
    let bestArea = Infinity;
    for (const el of candidates) {
        const r = el.getBoundingClientRect();
        if (r.width < 140 || r.height < 70) continue;
        const matched = hasCoords ? isPointInRect(x, y, r) : Boolean(rawTarget && el.contains(rawTarget));
        if (matched && r.width * r.height < bestArea) {
            best = el;
            bestArea = r.width * r.height;
        }
    }
    return best;
}

function hideCallDropOverlay() {
    callDropOverlayEl?.remove();
    callDropOverlayEl = null;
    activeCallDropHost = null;
}

function syncCallDropFrameRect(frame: HTMLElement, callEl: HTMLElement) {
    const r = callEl.getBoundingClientRect();
    const inset = 10;
    frame.style.left = `${Math.round(r.left + inset)}px`;
    frame.style.top = `${Math.round(r.top + inset)}px`;
    frame.style.width = `${Math.max(120, Math.round(r.width - inset * 2))}px`;
    frame.style.height = `${Math.max(70, Math.round(r.height - inset * 2))}px`;
}

function showCallDropOverlay(callEl: HTMLElement) {
    if (activeCallDropHost === callEl && callDropOverlayEl?.isConnected) {
        syncCallDropFrameRect(callDropOverlayEl, callEl);
        return;
    }
    hideCallDropOverlay();
    const frame = document.createElement("div");
    frame.className = "cc-call-drop-frame";
    frame.setAttribute("aria-hidden", "true");
    syncCallDropFrameRect(frame, callEl);

    const emblem = document.createElement("div");
    emblem.className = "cc-call-drop-emblem";
    emblem.innerHTML =
        '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5"/>' +
        '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>' +
        '</svg>';

    frame.appendChild(emblem);
    document.body.appendChild(frame);
    activeCallDropHost = callEl;
    callDropOverlayEl = frame;
}

function onGlobalDragOverOrEnter(ev: DragEvent) {
    const callEl = findVoiceCallDropTarget(ev);
    if (!callEl) {
        if (activeCallDropHost) hideCallDropOverlay();
        return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "copy";
    }
    showCallDropOverlay(callEl);
}

function onGlobalDragLeave(ev: DragEvent) {
    if (!activeCallDropHost) return;
    if (
        ev.relatedTarget === null ||
        ev.clientX <= 0 ||
        ev.clientY <= 0 ||
        ev.clientX >= window.innerWidth ||
        ev.clientY >= window.innerHeight
    ) {
        hideCallDropOverlay();
    }
}

function onGlobalDrop(ev: DragEvent) {
    const callEl = findVoiceCallDropTarget(ev);
    if (!callEl) {
        hideCallDropOverlay();
        return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    hideCallDropOverlay();

    const files = Array.from(ev.dataTransfer?.files || []);
    const file = files[0];
    if (!file) return;
    const filePath = resolveNativeFilePath(file);
    if (!filePath) {
        try { showToast?.(t().toastDropPathErr); } catch {}
        return;
    }
    void launchLocalFileInCall(filePath, "voice");
}

function onGlobalWindowMessage(ev: MessageEvent) {
    if (!ev.data) return;
    if (ev.data.type === "CINEMACORD_PRESENCE_UPDATE") {
        void updateCinemaRichPresence(ev.data, false);
        return;
    }
    if (ev.data.type === "CINEMACORD_VOLUME_CHANGE") {
        if (typeof ev.data.volume === "number") {
            setSavedPlayerVolume(ev.data.volume);
        }
        return;
    }
    if (ev.data.type === "CINEMACORD_VIDEO_META") {
        const ar = Number(ev.data.aspectRatio);
        if (Number.isFinite(ar) && ar > 0.25 && ar < 4) {
            const clamped = Math.max(0.4, Math.min(3.2, ar));
            if (Math.abs(clamped - activityState.videoAspectRatio) >= 0.005) {
                activityState.videoAspectRatio = clamped;
                if (isInlineFloatingMode() && tileRootEl) {
                    const next = clampPipRect(activityState.pipRect || ensureDefaultPipRect());
                    activityState.pipRect = next;
                    applyPipRectToTile(tileRootEl, next);
                }
                if (activityState.popoutPip) {
                    void getNative()?.updatePipPopoutAspectRatio?.(clamped).catch(() => {});
                }
            }
        }
        return;
    }
    if (ev.data.type === "CINEMACORD_PIP_GESTURE") {
        if (ev.data.phase === "start" && (ev.data.mode === "drag" || ev.data.mode === "resize")) {
            startPipInteraction(
                ev.data.mode,
                Number(ev.data.screenX) || 0,
                Number(ev.data.screenY) || 0,
                typeof ev.data.relX === "number" ? ev.data.relX : 0.85,
                typeof ev.data.relY === "number" ? ev.data.relY : 0.85,
                ev.data.mode === "drag" ? 1 : 2
            );
        } else if (ev.data.phase === "move") {
            activePipInteraction?.updateFromScreen(
                Number(ev.data.screenX) || 0,
                Number(ev.data.screenY) || 0
            );
        } else if (ev.data.phase === "end") {
            activePipInteraction?.cleanup();
        }
        return;
    }
    if (ev.data.type !== "CINEMACORD_PLAYER_CMD") return;
    const cmd = ev.data.cmd;
    if (cmd === "togglePip") {
        if (activityState.popoutPip) {
            activityState.popoutPip = false;
            activityState.pip = false;
            void getNative()?.closePipPopoutWindow?.().catch(() => {});
            ensureTileMountAndRender();
            return;
        }
        // Open directly as native always-on-top external Electron PiP window so it can roam across all monitors immediately
        if (getNative()?.openPipPopoutWindow && activityState.embedUrl) {
            void openExternalPipPopoutAt();
            return;
        }
        activityState.pip = !activityState.pip;
        if (activityState.pip) activityState.maximized = false;
        ensureTileMountAndRender();
    } else if (cmd === "popoutPip") {
        void openExternalPipPopoutAt();
    } else if (cmd === "toggleNetworkHud") {
        settings.store.showNetworkHud = typeof ev.data.enabled === "boolean"
            ? ev.data.enabled
            : !settings.store.showNetworkHud;
        syncFrameHostState();
    } else if (cmd === "returnToCall") {
        navigateOrJoinVoiceCall();
    } else if (cmd === "openStremioNext") {
        const nextUrl = typeof ev.data.url === "string" && /^https:\/\/(?:web\.stremio\.com|app\.strem\.io)\//i.test(ev.data.url)
            ? ev.data.url
            : undefined;
        void getNative()?.openExternalStremioWindow?.(getHostDisplayName(), true, "tunnel", nextUrl).catch(() => {});
    } else if (cmd === "backToYouTube" || cmd === "openYouTubeCatalog") {
        // Instantly bring back the warm YouTube catalog window and cleanly close the current stream/room
        void getNative()?.openYouTubeWindow?.(getHostDisplayName()).catch(() => {});
        void stopCurrentCinemaSession();
    } else if (cmd === "focusTile") {
        activityState.pip = false;
        const callEl = findVisibleCallContainer();
        if (callEl) {
            const selfTile = findSelfParticipantTile(callEl);
            const selfSurface = (selfTile && !tileHasActiveCamera(selfTile)) ? resolveSelfTileSurface(selfTile) : null;
            if (selfSurface) {
                // Only ask Discord to focus our native tile if it isn't already the large Spotlight tile
                if (!isSelfTileAlreadySpotlight(callEl, selfSurface)) {
                    tryTriggerNativeTileFocus(selfSurface);
                    window.setTimeout(() => ensureTileMountAndRender(), 60);
                    window.setTimeout(() => ensureTileMountAndRender(), 220);
                } else {
                    ensureTileMountAndRender();
                }
                return;
            }
        }
        activityState.maximized = true;
        ensureTileMountAndRender();
    } else if (cmd === "toggleMaximize") {
        activityState.pip = false;
        if (activityState.maximized) {
            activityState.maximized = false;
            ensureTileMountAndRender();
            return;
        }
        const callEl = findVisibleCallContainer();
        if (callEl && !isPrivateDmCallActive(callEl)) {
            const selfTile = findSelfParticipantTile(callEl);
            const selfSurface = (selfTile && !tileHasActiveCamera(selfTile)) ? resolveSelfTileSurface(selfTile) : null;
            if (selfSurface) {
                // Never detach into a floating overlay when substituted inside our Discord tile!
                // If currently small (grid or filmstrip), ask Discord natively to spotlight our tile.
                // If already spotlighted/large, keep it locked in place so clicking inside the player never hides it!
                if (!isSelfTileAlreadySpotlight(callEl, selfSurface)) {
                    tryTriggerNativeTileFocus(selfSurface);
                    window.setTimeout(() => ensureTileMountAndRender(), 60);
                    window.setTimeout(() => ensureTileMountAndRender(), 220);
                } else {
                    ensureTileMountAndRender();
                }
                return;
            }
            if (getTopVisibleCallTiles(callEl).length <= 1) {
                ensureTileMountAndRender();
                return;
            }
        }
        activityState.maximized = true;
        ensureTileMountAndRender();
    } else if (cmd === "close" || cmd === "ended") {
        clearCinemaRichPresence();
        webrtcSeeder.clearSources();
        void deleteSharedInviteMessages();
        sessionConnectedVoiceId = null;
        voiceDisconnectSeenAtMs = null;
        const wasHost = activityState.isHost && cmd === "close";
        const wasMirror = activityState.isMirror;
        if (activityState.token) {
            dismissedTokens.add(activityState.token);
            webrtcSeeder.removeSource(activityState.token);
        }
        if (wasHost && lastSharedToken) {
            dismissedTokens.add(lastSharedToken);
            webrtcSeeder.removeSource(lastSharedToken);
        }
        activityState.loading = false;
        activityState.joined = false;
        activityState.embedUrl = null;
        activityState.inviteUrl = null;
        activityState.pendingSecureTunnelUrl = null;
        activityState.secureTunnelActivated = false;
        activityState.token = null;
        activityState.isHost = false;
        activityState.isMirror = false;
        activityState.maximized = false;
        activityState.pip = false;
        activityState.popoutPip = false;
        void getNative()?.closePipPopoutWindow?.().catch(() => {});
        ensureTileMountAndRender();
        if (wasHost) {
            void getNative()?.closeCinemaSession?.().catch(() => {});
        } else if (wasMirror) {
            void getNative()?.closeViewerMirror?.().catch(() => {});
        }
    }
}

const CinemaChatBarButton: ChatBarButtonFactory = ({ isMainChat }) => {
    if (!isMainChat) return null;
    return (
        <span
            onContextMenu={(e: any) => {
                e.preventDefault();
                e.stopPropagation();
                openUrlLauncherModal();
            }}
            style={{ display: "inline-flex" }}
        >
            <ChatBarButton
                tooltip={t().chatBtnTooltip}
                onClick={() => openStreamModeModal("chat")}
            >
                <CinemaIcon />
            </ChatBarButton>
        </span>
    );
};

function onGlobalCallClick(ev: MouseEvent) {
    if (!activityState.maximized || !activityState.joined) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    if (target.closest("#cc-activity-tile") || target.closest('[class*="bottomControls_"]') || target.closest("#cc-url-modal-backdrop")) return;
    const callEl = findVisibleCallContainer();
    if (!callEl || !callEl.contains(target)) return;
    // Clicking another participant tile or empty call surface while maximized exits CinemaCord theater focus cleanly
    if (target.closest('[class*="tile_"], [class*="participant_"], [class*="tileChild_"], [class*="videoGridWrapper_"]')) {
        activityState.maximized = false;
        window.setTimeout(() => ensureTileMountAndRender(), 40);
    }
}

function onGlobalKeyDown(ev: KeyboardEvent) {
    if (ev.key === "Escape" && activityState.maximized && !document.getElementById("cc-url-modal-backdrop")) {
        activityState.maximized = false;
        ensureTileMountAndRender();
    }
}

function onGlobalResize() {
    scheduleResizeSync();
}

let unsubscribeLangChange: (() => void) | null = null;

export default definePlugin({
    name: "CinemaCord",
    description: SETTINGS_I18N[getInitialPluginLang()].pluginDescription,
    authors: [{ name: "SavinCord", id: 0n }],
    settings,
    chatBarButton: {
        icon: CinemaIcon,
        render: CinemaChatBarButton
    },
    renderMessageAccessory({ message }: { message: { content?: string; }; }) {
        const parsed = parseCinemaLink(message?.content || "");
        if (!parsed) return null;
        const meta = extractInviteMeta(message?.content, parsed.url);
        registerInviteFromChat(parsed.url, meta.title, meta.mode);
        return null;
    },
    start() {
        applySettingsLocale(getPluginLang());
        unsubscribeLangChange?.();
        unsubscribeLangChange = onPluginLanguageChange(() => {
            const s = t();
            document.querySelectorAll("[data-cinemacord-call-btn]").forEach(el => {
                (el as HTMLElement).title = s.voiceBtnTooltip;
                el.setAttribute("aria-label", s.voiceBtnTooltip);
            });
            syncFrameHostState();
            if (activityState.joined && rpcLatestPayload) {
                void updateCinemaRichPresence({}, true);
            }
        });
        injectVoiceCallBarButton();
        scanVisibleChatForInvite();
        window.addEventListener("cinemacord:bridge", onGlobalBridgeEvent);
        window.addEventListener("message", onGlobalWindowMessage);
        window.addEventListener("click", onGlobalCallClick, true);
        window.addEventListener("keydown", onGlobalKeyDown, true);
        window.addEventListener("resize", onGlobalResize);
        document.addEventListener("fullscreenchange", onFullscreenChange);
        window.addEventListener("dragenter", onGlobalDragOverOrEnter, true);
        window.addEventListener("dragover", onGlobalDragOverOrEnter, true);
        window.addEventListener("dragleave", onGlobalDragLeave, true);
        window.addEventListener("drop", onGlobalDrop, true);
        window.addEventListener("blur", hideCallDropOverlay);
        domObserver = new MutationObserver(() => scheduleDomSync());
        domObserver.observe(document.body, { childList: true, subtree: true });

        getNative()?.setRuntimeOptions?.({
            allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
            safeHttpsOnly: Boolean(settings.store.safeHttpsOnly),
            vpnGuardTorrents: Boolean(settings.store.vpnGuardTorrents),
            streamMode: "tunnel",
            languagePriority1: String(settings.store.languagePriority1 || "Español"),
            languagePriority2: String(settings.store.languagePriority2 || "English"),
            enableP2pSwarm: settings.store.enableP2pSwarm !== false
        }).catch(() => {});
        getNative()?.initCinema?.(settings.store.stremioServerUrl, false).then(st => {
            if (typeof st?.savedVolumePercent === "number" && Number.isFinite(st.savedVolumePercent)) {
                setSavedPlayerVolume(st.savedVolumePercent / 100, false);
            }
            if (st?.activeRoom && !activityState.joined) {
                const r = st.activeRoom;
                const share = r.publicUrl || r.localUrl;
                const isMir = Boolean(r.isMirror);
                const embed = (!isMir && st.hostSecret) ? `${r.localUrl}?embed=1&host=${encodeURIComponent(st.hostSecret)}` : `${r.localUrl}?embed=1`;
                activityState.joined = true;
                activityState.embedUrl = embed;
                activityState.shareUrl = share;
                activityState.poster = r.media?.poster || "";
                activityState.title = r.media?.title || "CinemaCord";
                activityState.token = r.token;
                activityState.isHost = !isMir && Boolean(st.hostSecret);
                activityState.isMirror = isMir;
                rememberSessionVoiceChannel();
                ensureTileMountAndRender();
                void updateCinemaRichPresence({
                    title: activityState.title,
                    subtitle: r.media?.subtitle || "",
                    poster: activityState.poster,
                    positionSec: Number(r.expectedTimeSec || 0),
                    durationSec: Number(r.hls?.durationSec || 0),
                    paused: Boolean(r.paused),
                    viewers: Math.max(1, Number(r.viewers || 1)),
                    publicUrl: share,
                    token: r.token
                }, true);
            } else if (activityState.joined) {
                syncFrameHostState();
            }
        }).catch(() => {});

        bridgePollTimer = window.setInterval(async () => {
            try {
                const evs = await getNative()?.pollBridgeEvents?.(lastHandledBridgeSeq);
                if (Array.isArray(evs)) {
                    for (const ev of evs) handleBridgeEventEntry(ev);
                }
            } catch {}
        }, 900);

        tileSyncTimer = window.setInterval(() => {
            if (activityState.joined || activityState.inviteUrl || activityState.loading) {
                ensureTileMountAndRender();
            }
        }, 280);
    },
    stop() {
        unsubscribeLangChange?.();
        unsubscribeLangChange = null;
        window.removeEventListener("cinemacord:bridge", onGlobalBridgeEvent);
        window.removeEventListener("message", onGlobalWindowMessage);
        window.removeEventListener("click", onGlobalCallClick, true);
        window.removeEventListener("keydown", onGlobalKeyDown, true);
        window.removeEventListener("resize", onGlobalResize);
        document.removeEventListener("fullscreenchange", onFullscreenChange);
        window.removeEventListener("dragenter", onGlobalDragOverOrEnter, true);
        window.removeEventListener("dragover", onGlobalDragOverOrEnter, true);
        window.removeEventListener("dragleave", onGlobalDragLeave, true);
        window.removeEventListener("drop", onGlobalDrop, true);
        window.removeEventListener("blur", hideCallDropOverlay);
        hideCallDropOverlay();
        if (resizeSyncRaf !== null) {
            window.cancelAnimationFrame(resizeSyncRaf);
            resizeSyncRaf = null;
        }
        observeCallContainerResize(null);
        if (domScanDebounce !== null) {
            clearTimeout(domScanDebounce);
            domScanDebounce = null;
        }
        if (bridgePollTimer !== null) {
            clearInterval(bridgePollTimer);
            bridgePollTimer = null;
        }
        if (tileSyncTimer !== null) {
            clearInterval(tileSyncTimer);
            tileSyncTimer = null;
        }
        stopLoadingTelemetryPoll();
        if (saveVolumeNativeTimer !== null) {
            window.clearTimeout(saveVolumeNativeTimer);
            saveVolumeNativeTimer = null;
        }
        if (domObserver) {
            domObserver.disconnect();
            domObserver = null;
        }
        document.querySelectorAll("[data-cinemacord-call-btn]").forEach(el => el.remove());
        clearCinemaRichPresence();
        webrtcSeeder.clearSources();
        void deleteSharedInviteMessages();
        void getNative()?.closePipPopoutWindow?.().catch(() => {});
        removeActivityTileDom();
    }
});
