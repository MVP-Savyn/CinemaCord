import "./styles.css";

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { copyWithToast, getCurrentChannel, sendMessage } from "@utils/discord";
import definePlugin, { IconComponent } from "@utils/types";
import { React, showToast, UserStore } from "@webpack/common";

import { settings } from "./settings";
import type { CinemaRoomSnapshot, CloudflareAuthState, StreamShareMode, StremioServerStatus, TunnelState } from "./types";

const CINEMA_LINK_RE = /https?:\/\/[^\s)"'<>]+\/cinema\/([A-Za-z0-9_-]+)(?:\?[^\s)>\]]*)?/i;

type BridgeEventEntry = {
    seq?: number;
    kind?: "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "pip-popout-closed" | "pip-presence" | "pip-hud" | "pip-volume" | "rpc-join";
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
        streamMode?: StreamShareMode;
        languagePriority1?: string;
        languagePriority2?: string;
        subtitlePriority1?: string;
        subtitlePriority2?: string;
        enableP2pSwarm?: boolean;
        savedVolumePercent?: number;
    }) => Promise<{ ok: boolean; }>;
    openExternalStremioWindow: (hostName: string, ensurePublicTunnel?: boolean, streamMode?: StreamShareMode) => Promise<{ ok: boolean; }>;
    pickLocalMediaFile: () => Promise<{ filePath: string; filename: string; } | null>;
    startCinemaFromLocalFile: (hostName: string, filePath: string, ensurePublicTunnel?: boolean) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    startCinemaFromUrl: (hostName: string, payload: { sourceUrl: string; title?: string; }, ensurePublicTunnel?: boolean, streamMode?: StreamShareMode) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    joinTorrentDirectRoom: (viewerName: string, roomUrl: string) => Promise<{ snapshot: CinemaRoomSnapshot; }>;
    closeViewerMirror: () => Promise<{ ok: boolean; }>;
    pollBridgeEvents: (afterSeq: number) => Promise<BridgeEventEntry[]>;
    getStatus: () => Promise<{ stremio: StremioServerStatus; tunnel: TunnelState; activeRoom: CinemaRoomSnapshot | null; hostSecret: string | null; }>;
    fetchPosterImage: (posterUrl?: string) => Promise<{ base64: string; mime: string; filename: string; } | null>;
    closeCinemaSession: () => Promise<{ ok: boolean; }>;
    startCloudflareLogin: () => Promise<{ ok: boolean; loginUrl?: string | null; alreadyLoggedIn?: boolean; error?: string | null; }>;
    getCloudflareAuthState: () => Promise<CloudflareAuthState>;
    setCloudflareTunnelConfig: (name: string, hostname: string) => Promise<{ ok: boolean; }>;
    getStremioServiceInstallInfo: () => Promise<{
        installed: boolean;
        running: boolean;
        platform: string;
        shellLabel: string;
        command: string;
        releasesUrl: string;
    }>;
    openPipPopoutWindow: (url: string, opts?: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        aspectRatio?: number;
        title?: string;
        showNetworkHud?: boolean;
        turnConfig?: { urls: string; username?: string; credential?: string; } | null;
        subtitlePrefs?: { defaultLang: string; priority1: string; priority2: string; disableOnPriority1Audio?: boolean; } | null;
    }) => Promise<{ ok: boolean; }>;
    updatePipPopoutAspectRatio: (ratio: number) => Promise<{ ok: boolean; }>;
    closePipPopoutWindow: () => Promise<{ ok: boolean; }>;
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
    const name = String(user?.globalName || user?.username || "Invitado").trim().slice(0, 42) || "Invitado";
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
const SAVED_STREAM_MODE_STORAGE_KEY = "cinemacord_stream_mode";
let cachedSavedVolume: number | null = null;
let cachedHostStreamMode: StreamShareMode | null = null;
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

function getHostStreamMode(): StreamShareMode {
    if (cachedHostStreamMode === "tunnel" || cachedHostStreamMode === "torrent-direct") {
        return cachedHostStreamMode;
    }
    try {
        const raw = window.localStorage?.getItem(SAVED_STREAM_MODE_STORAGE_KEY);
        if (raw === "tunnel" || raw === "torrent-direct") {
            cachedHostStreamMode = raw;
            return raw;
        }
    } catch {}
    return "tunnel";
}

function setHostStreamMode(mode: StreamShareMode, persistToNative = true) {
    const next: StreamShareMode = mode === "torrent-direct" ? "torrent-direct" : "tunnel";
    cachedHostStreamMode = next;
    try { window.localStorage?.setItem(SAVED_STREAM_MODE_STORAGE_KEY, next); } catch {}
    if (persistToNative) {
        void getNative()?.setRuntimeOptions?.({ streamMode: next }).catch(() => {});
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

    const viewerText = viewers === 1 ? "Viendo 1 persona" : `Viendo ${viewers} personas`;
    const stateText = paused ? `${viewerText} · En pausa` : viewerText;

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
        activity.buttons = ["Entrar a CinemaCord"];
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
    if (roomUrl && CINEMA_LINK_RE.test(roomUrl)) {
        await joinActivityFromUrl(roomUrl, "CinemaCord");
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
        try { showToast?.("CinemaCord: función nativa de archivo local no disponible."); } catch {}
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
            languagePriority1: String(settings.store.languagePriority1 || "Español"),
            languagePriority2: String(settings.store.languagePriority2 || "English"),
            enableP2pSwarm: settings.store.enableP2pSwarm !== false
        }).catch(() => {});
        void native.setCloudflareTunnelConfig?.(
            settings.store.cloudflareTunnelName || "",
            settings.store.cloudflareHostname || ""
        ).catch(() => {});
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
        const msg = err instanceof Error ? err.message : "No se pudo compartir ese archivo local.";
        try { showToast?.(`Error en CinemaCord: ${msg}`); } catch {}
    }
}

async function pickAndLaunchLocalFile(trigger: "chat" | "voice" = "voice") {
    const native = getNative();
    if (!native?.pickLocalMediaFile) {
        try { showToast?.("CinemaCord: selector nativo no disponible."); } catch {}
        return;
    }
    const picked = await native.pickLocalMediaFile();
    if (!picked?.filePath) return;
    await launchLocalFileInCall(picked.filePath, trigger);
}

function openNativeStremio(trigger: "chat" | "voice" = "chat", streamMode?: StreamShareMode) {
    const native = getNative();
    if (!native) return;
    const chosenMode: StreamShareMode = streamMode || getHostStreamMode();
    setHostStreamMode(chosenMode, false);
    captureActiveChatTargets(trigger);
    void native.setRuntimeOptions?.({
        allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
        streamMode: chosenMode,
        languagePriority1: String(settings.store.languagePriority1 || "Español"),
        languagePriority2: String(settings.store.languagePriority2 || "English"),
        enableP2pSwarm: settings.store.enableP2pSwarm !== false
    }).catch(() => {});
    void native.setCloudflareTunnelConfig?.(
        settings.store.cloudflareTunnelName || "",
        settings.store.cloudflareHostname || ""
    ).catch(() => {});

    // Open integrated Stremio Web window (captures playback automatically via addon-preload.js)
    void native.openExternalStremioWindow?.(
        getHostDisplayName(),
        true,
        chosenMode
    ).catch(() => {});
}

const MODE_ICONS = {
    tunnel: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.4-3.6"/></svg>',
    torrent: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/></svg>',
    local: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10 9.5 15.5 12 10 14.5 10 9.5" fill="currentColor" stroke="none"/></svg>'
};

let cfAuthPollTimer: number | null = null;

function describeCloudflareAuth(st: CloudflareAuthState | null): string {
    if (!st?.installed) return "cloudflared no instalado · se descargará al iniciar el túnel";
    if (!st.loggedIn) return "Sin cuenta · se usará un enlace trycloudflare.com";
    const name = String(settings.store.cloudflareTunnelName || "").trim();
    const host = String(settings.store.cloudflareHostname || "").trim();
    if (name && host) return `Túnel autenticado · ${name} → ${host}`;
    return "Cuenta conectada · configura nombre y dominio en Ajustes para URL fija";
}

function createCloudflareAuthRow(): HTMLElement {
    const row = document.createElement("div");
    row.className = "cc-cf-row";

    const dot = document.createElement("span");
    dot.className = "cc-cf-dot";

    const info = document.createElement("div");
    info.className = "cc-cf-info";

    const label = document.createElement("div");
    label.className = "cc-cf-label";
    label.textContent = "Cloudflare";

    const sub = document.createElement("div");
    sub.className = "cc-cf-sub";
    sub.textContent = "Comprobando cuenta…";

    info.append(label, sub);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cc-cf-btn";
    btn.textContent = "Iniciar sesión";

    const apply = (st: CloudflareAuthState | null) => {
        sub.textContent = describeCloudflareAuth(st);
        dot.classList.toggle("on", Boolean(st?.loggedIn));
        dot.classList.toggle("pending", Boolean(st?.pending));
        btn.disabled = Boolean(st?.loggedIn || st?.pending);
        btn.textContent = st?.loggedIn ? "Conectado ✓" : st?.pending ? "Esperando…" : "Iniciar sesión";
    };

    const refresh = async () => {
        try {
            const st = await getNative()?.getCloudflareAuthState?.();
            apply(st ?? null);
            return st ?? null;
        } catch {
            return null;
        }
    };

    btn.onclick = async () => {
        const native = getNative();
        if (!native?.startCloudflareLogin) {
            try { showToast?.("CinemaCord: login de Cloudflare no disponible en esta build."); } catch {}
            return;
        }
        btn.disabled = true;
        btn.textContent = "Abriendo…";
        try {
            const res = await native.startCloudflareLogin();
            if (!res?.ok) {
                sub.textContent = res?.error || "No se pudo iniciar cloudflared login.";
                try { showToast?.(`Cloudflare: ${sub.textContent}`); } catch {}
                btn.disabled = false;
                btn.textContent = "Reintentar";
                return;
            }
            if (res.alreadyLoggedIn) {
                await refresh();
                try { showToast?.("Cloudflare ya está conectado ✓"); } catch {}
                return;
            }
            if (res.loginUrl) {
                try {
                    copyWithToast(res.loginUrl, "Enlace de autorización de Cloudflare copiado. Ábrelo si el navegador no se abrió.");
                } catch {}
            }
            sub.textContent = "Esperando autorización en el navegador…";
            btn.textContent = "Esperando…";
            if (cfAuthPollTimer !== null) window.clearInterval(cfAuthPollTimer);
            const startedAt = Date.now();
            cfAuthPollTimer = window.setInterval(async () => {
                const st = await refresh();
                if (st?.loggedIn) {
                    if (cfAuthPollTimer !== null) window.clearInterval(cfAuthPollTimer);
                    cfAuthPollTimer = null;
                    try { showToast?.("Cloudflare conectado ✓ Ya puedes usar un túnel autenticado."); } catch {}
                } else if (Date.now() - startedAt > 5 * 60_000) {
                    if (cfAuthPollTimer !== null) window.clearInterval(cfAuthPollTimer);
                    cfAuthPollTimer = null;
                    sub.textContent = "La autorización caducó. Pulsa Reintentar.";
                    btn.disabled = false;
                    btn.textContent = "Reintentar";
                }
            }, 2500);
        } catch (err) {
            sub.textContent = err instanceof Error ? err.message : "Error iniciando sesión en Cloudflare.";
            btn.disabled = false;
            btn.textContent = "Reintentar";
        }
    };

    void refresh();
    row.append(dot, info, btn);
    return row;
}

async function stopCurrentCinemaSession() {
    clearCinemaRichPresence();
    sessionConnectedVoiceId = null;
    voiceDisconnectSeenAtMs = null;
    const wasHost = activityState.isHost;
    const wasMirror = activityState.isMirror;
    if (activityState.token) dismissedTokens.add(activityState.token);
    if (wasHost && lastSharedToken) dismissedTokens.add(lastSharedToken);
    activityState.loading = false;
    activityState.joined = false;
    activityState.embedUrl = null;
    activityState.inviteUrl = null;
    activityState.token = null;
    activityState.isHost = false;
    activityState.isMirror = false;
    activityState.maximized = false;
    activityState.pip = false;
    activityState.popoutPip = false;
    await getNative()?.closePipPopoutWindow?.().catch(() => {});
    ensureTileMountAndRender();
    if (wasHost) {
        await getNative()?.closeCinemaSession?.().catch(() => {});
    } else if (wasMirror) {
        await getNative()?.closeViewerMirror?.().catch(() => {});
    }
}

function openStreamModeModal(trigger: "chat" | "voice" = "chat") {
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "¿Qué quieres compartir?";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = "Elige la fuente del vídeo y si quieres activar P2P directo o transmitir por Túnel Cloudflare.";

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
        accent: "tunnel" | "torrent" | "best";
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

    let p2pDirectEnabled = getHostStreamMode() === "torrent-direct";

    const optStremio = makeCard({
        iconSvg: MODE_ICONS.torrent,
        accent: "torrent",
        titleText: "Stremio (ventana integrada)",
        badgeText: "Catálogo online",
        descText: p2pDirectEnabled
            ? "Busca películas y series en Stremio Web. Los espectadores se conectarán por P2P directo (torrent)."
            : "Busca películas y series en Stremio Web. Se transmitirá por túnel Cloudflare.",
        onClick: () => {
            closeModal();
            openNativeStremio(trigger, p2pDirectEnabled ? "torrent-direct" : "tunnel");
        }
    });

    const optLocal = makeCard({
        iconSvg: MODE_ICONS.local,
        accent: "best",
        titleText: "Archivo local",
        badgeText: "Tu PC",
        descText: "Selecciona un vídeo de tu ordenador. Los espectadores lo verán por túnel Cloudflare.",
        onClick: () => {
            closeModal();
            void pickAndLaunchLocalFile(trigger);
        }
    });

    const p2pRow = document.createElement("div");
    p2pRow.className = "cc-cf-row cc-p2p-row";

    const p2pDot = document.createElement("span");
    p2pDot.className = "cc-cf-dot";

    const p2pInfo = document.createElement("div");
    p2pInfo.className = "cc-cf-info";

    const p2pLabel = document.createElement("div");
    p2pLabel.className = "cc-cf-label";
    p2pLabel.textContent = "Habilitar P2P directo";

    const p2pSub = document.createElement("div");
    p2pSub.className = "cc-cf-sub";
    p2pInfo.append(p2pLabel, p2pSub);

    const p2pToggleBtn = document.createElement("button");
    p2pToggleBtn.type = "button";
    p2pToggleBtn.className = "cc-p2p-toggle";
    p2pToggleBtn.setAttribute("role", "switch");

    const syncP2pToggleUi = () => {
        p2pDot.classList.toggle("on", p2pDirectEnabled);
        p2pToggleBtn.classList.toggle("on", p2pDirectEnabled);
        p2pToggleBtn.setAttribute("aria-checked", p2pDirectEnabled ? "true" : "false");
        p2pToggleBtn.textContent = p2pDirectEnabled ? "P2P activado" : "Usar P2P";
        p2pSub.textContent = p2pDirectEnabled
            ? "Activado · los espectadores descargan el torrent directo sin usar tu subida (solo Stremio)"
            : "Desactivado · transmisión por Túnel Cloudflare (compatible con todos los dispositivos)";
        const stremioDescEl = optStremio.querySelector(".cc-mode-card-desc");
        if (stremioDescEl) {
            stremioDescEl.textContent = p2pDirectEnabled
                ? "Busca películas y series en Stremio Web. Los espectadores se conectarán por P2P directo (torrent)."
                : "Busca películas y series en Stremio Web. Se transmitirá por túnel Cloudflare.";
        }
    };
    syncP2pToggleUi();

    p2pToggleBtn.onclick = () => {
        p2pDirectEnabled = !p2pDirectEnabled;
        setHostStreamMode(p2pDirectEnabled ? "torrent-direct" : "tunnel");
        syncP2pToggleUi();
    };
    p2pRow.append(p2pDot, p2pInfo, p2pToggleBtn);

    const hasActiveSession = Boolean(activityState.joined || activityState.loading);
    if (hasActiveSession) {
        const activeLabel = makeSectionLabel(activityState.isHost ? "Transmisión actual" : "Sala actual");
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
        sub.textContent = activityState.isHost
            ? "Termina la transmisión actual antes de iniciar otra nueva."
            : "Sal de la sala actual antes de iniciar una transmisión.";
        info.append(lbl, sub);

        const stopBtn = document.createElement("button");
        stopBtn.type = "button";
        stopBtn.className = "cc-stop-btn";
        stopBtn.textContent = activityState.isHost ? "Terminar transmisión" : "Salir de la sala";

        optStremio.disabled = true;
        optLocal.disabled = true;

        stopBtn.onclick = async () => {
            stopBtn.disabled = true;
            stopBtn.textContent = "Cerrando…";
            await stopCurrentCinemaSession();
            activeLabel.remove();
            activeRow.remove();
            optStremio.disabled = false;
            optLocal.disabled = false;
            try { showToast?.("Transmisión terminada · ya puedes iniciar otra."); } catch {}
        };

        activeRow.append(dot, info, stopBtn);
        grid.append(activeLabel, activeRow);
    }

    grid.append(
        makeSectionLabel("Fuente del contenido"),
        optStremio,
        optLocal,
        makeSectionLabel("Método de transmisión"),
        p2pRow,
        makeSectionLabel("Cuenta de Cloudflare (opcional)"),
        createCloudflareAuthRow()
    );
    card.append(title, desc, grid);
    backdrop.appendChild(card);
    backdrop.onclick = closeModal;
    document.body.appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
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
}

const activityState: ActivityTileState = {
    loading: false,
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
    pipRect: null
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
    document.querySelectorAll('[data-cc-self-replaced="1"]').forEach(el => {
        if (except && el === except) return;
        el.removeAttribute("data-cc-self-replaced");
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
    RestAPI?: { post?: (opts: { url: string; body: any; }) => Promise<{ body?: any; }>; };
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

function findSelfParticipantTile(callEl: HTMLElement): HTMLElement | null {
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
    if (!activityState.joined || activityState.popoutPip) return false;
    if (activityState.pip) return true;
    const activeCall = callEl === undefined ? findVisibleCallContainer() : callEl;
    return !activeCall;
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
        tileFrameEl?.contentWindow?.postMessage({
            type: "CINEMACORD_HOST_STATE",
            pip: isInlineFloatingMode(callEl),
            explicitPip: activityState.pip,
            maximized: activityState.maximized,
            compactTile: isCallTileCompact(callEl),
            canPopout: Boolean(getNative()?.openPipPopoutWindow),
            showReturnCall: !inCallView && Boolean(callTarget),
            inVoiceCall: Boolean(callTarget?.alreadyConnected),
            showNetworkHud: Boolean(settings.store.showNetworkHud),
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
    const width = Math.min(520, Math.max(300, Math.round(window.innerWidth * 0.36)));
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
        handle.title = "Redimensionar";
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

function applyAnchoredRectFromTarget(root: HTMLElement, target: HTMLElement, fallbackCallEl?: HTMLElement | null) {
    const r = target.getBoundingClientRect();
    if (r.width < 40 || r.height < 30) return false;
    let left = r.left;
    let top = r.top;
    let width = r.width;
    let height = r.height;
    if (fallbackCallEl) {
        const cr = fallbackCallEl.getBoundingClientRect();
        const clipLeft = Math.max(left, cr.left);
        const clipTop = Math.max(top, cr.top);
        const clipRight = Math.min(left + width, cr.right);
        const clipBottom = Math.min(top + height, cr.bottom);
        if (clipRight - clipLeft < 40 || clipBottom - clipTop < 32) {
            return false;
        }
        left = clipLeft;
        top = clipTop;
        width = clipRight - clipLeft;
        height = clipBottom - clipTop;
    }
    const br = window.getComputedStyle(target).borderRadius || "10px";
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(top)}px`;
    root.style.width = `${Math.round(width)}px`;
    root.style.height = `${Math.round(height)}px`;
    root.style.borderRadius = br;
    return true;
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
    const padX = Math.min(16, Math.max(8, Math.round(rect.width * 0.03)));
    const topReserve = 52;
    const isPortrait = rect.height > rect.width * 1.15;
    // Leave clean room at bottom for Discord's call controls + other participant tiles (never invade whole call in black!)
    const bottomReserve = hasOtherPeers ? (isPortrait ? 156 : 196) : 96;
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
    observeCallContainerResize(callEl);
    const hasContent = activityState.loading || (activityState.joined && activityState.embedUrl) || (activityState.inviteUrl && callEl);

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
            if ((ev.target as Element | null)?.closest?.(".cc-pip-handle")) return;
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

    if (activityState.joined && activityState.embedUrl) {
        if (!tileFrameEl || tileFrameEl.parentElement !== tileRootEl) {
            tileRootEl.textContent = "";
            const iframe = document.createElement("iframe");
            iframe.className = "cc-activity-frame";
            iframe.setAttribute("allow", "autoplay; fullscreen");
            iframe.setAttribute("allowfullscreen", "true");
            iframe.addEventListener("load", () => syncFrameHostState());
            tileRootEl.appendChild(iframe);
            tileFrameEl = iframe;
            loadedFrameSrc = "";
        }
        const resolvedBaseUrl = appendViewerProfileParams(activityState.embedUrl, false);
        if (loadedFrameSrc !== resolvedBaseUrl) {
            loadedFrameSrc = resolvedBaseUrl;
            tileFrameEl.src = appendViewerProfileParams(activityState.embedUrl, true);
        }
    } else if (activityState.loading) {
        if (tileFrameEl) {
            tileFrameEl.src = "about:blank";
            tileFrameEl = null;
            loadedFrameSrc = "";
        }
        if (!tileRootEl.querySelector(".cc-activity-loading")) {
            tileRootEl.textContent = "";
            const loadWrap = document.createElement("div");
            loadWrap.className = "cc-activity-loading";
            const spin = document.createElement("span");
            spin.className = "cc-tile-spinner";
            loadWrap.appendChild(spin);
            tileRootEl.appendChild(loadWrap);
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
                modeBadge.textContent = "P2P directo (sin túnel)";
            }

            const joinBtn = document.createElement("button");
            joinBtn.type = "button";
            joinBtn.className = "cc-invite-join-btn";
            joinBtn.textContent = activityState.inviteMode === "torrent-direct" ? "Ver aviso y unir" : "Unirse";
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

    // Keep tileRootEl permanently mounted on document.body so switching between self-tile, Focus/Maximize,
    // separate camera grid, and floating mode NEVER reparents or reloads the <iframe>!
    if (tileRootEl.parentElement !== document.body) {
        document.body.appendChild(tileRootEl);
    }
    if (tileRootEl.style.display === "none") {
        tileRootEl.style.display = "";
    }

    if (activityState.joined && activityState.pip) {
        anchoredTargetEl = null;
        removeGridSpacer();
        clearGridHostClasses();
        clearSelfReplacedHosts();
        ensurePipResizeHandles(tileRootEl);
        tileRootEl.className = "cc-activity-tile pip-mode";
        tileRootEl.style.borderRadius = "";
        const pipRect = ensureDefaultPipRect();
        applyPipRectToTile(tileRootEl, pipRect);
        syncFrameHostState();
        return;
    }

    if (callEl && activityState.maximized) {
        // Bring player cleanly to the front at its exact video aspect ratio without mutating Discord's call DOM
        // (avoids collapsing spacer tiles or squeezing Discord's native stream/participant rows).
        anchoredTargetEl = null;
        removeGridSpacer();
        clearGridHostClasses();
        clearSelfReplacedHosts();
        const otherPeers = getTopVisibleCallTiles(callEl).length >= 2;
        const frontRect = computeFrontFocusRect(callEl, otherPeers);
        tileRootEl.className = "cc-activity-tile maximized";
        tileRootEl.style.borderRadius = "";
        applyPipRectToTile(tileRootEl, frontRect);
        syncFrameHostState();
        return;
    }

    if (callEl) {
        // Prefer substituting our own participant tile ONLY when actively joined or loading a stream (never for an invite card!)
        // and when our camera is OFF. Track selfTile's bounding rect via fixed overlay so the <iframe> NEVER reloads!
        const selfTile = (activityState.joined || activityState.loading) ? findSelfParticipantTile(callEl) : null;
        const selfCameraOn = selfTile ? tileHasActiveCamera(selfTile) : false;

        if (selfTile && !selfCameraOn) {
            removeGridSpacer();
            clearGridHostClasses();
            clearSelfReplacedHosts(selfTile);
            selfTile.setAttribute("data-cc-self-replaced", "1");
            anchoredTargetEl = selfTile;
            tileRootEl.className = "cc-activity-tile cc-anchored";
            if (applyAnchoredRectFromTarget(tileRootEl, selfTile, callEl)) {
                syncFrameHostState();
                return;
            }
            // selfTile is currently clipped out of view -> fall through cleanly to separate grid slot
            selfTile.removeAttribute("data-cc-self-replaced");
            anchoredTargetEl = null;
        }

        // Camera is ON (or self tile unavailable / invite card): reserve a separate tile slot with a spacer (ZERO iframe reload!)
        clearSelfReplacedHosts();
        const grid = findCallParticipantsGrid(callEl);
        if (grid && grid !== callEl) {
            clearGridHostClasses(grid);
            const cr = callEl.getBoundingClientRect();
            const isStacked = cr.width < 720 || cr.height > cr.width * 1.1;
            grid.classList.add("cc-grid-host");
            grid.classList.toggle("cc-grid-stacked", isStacked);
            if (!gridSpacerEl) {
                gridSpacerEl = document.createElement("div");
                gridSpacerEl.id = "cc-grid-spacer";
                gridSpacerEl.className = "cc-grid-spacer";
            }
            gridSpacerEl.style.setProperty("--cc-video-ar", String(getPipAspectRatio()));
            gridSpacerEl.style.setProperty("--cc-spacer-max-h", `${Math.max(160, Math.round(cr.height * 0.52))}px`);
            if (gridSpacerEl.parentElement !== grid) {
                grid.appendChild(gridSpacerEl);
            }
            const directChildren = Array.from(grid.children) as HTMLElement[];
            let peerSlots = 0;
            for (const child of directChildren) {
                if (child === gridSpacerEl || child === tileRootEl) continue;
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
            anchoredTargetEl = gridSpacerEl;
            tileRootEl.className = "cc-activity-tile cc-anchored";
            if (!applyAnchoredRectFromTarget(tileRootEl, gridSpacerEl, callEl)) {
                const frontRect = computeFrontFocusRect(callEl, peerSlots > 0);
                applyPipRectToTile(tileRootEl, frontRect);
            }
        } else {
            anchoredTargetEl = null;
            removeGridSpacer();
            tileRootEl.className = "cc-activity-tile floating-fallback";
            tileRootEl.style.left = "";
            tileRootEl.style.top = "";
            tileRootEl.style.width = "";
            tileRootEl.style.height = "";
            tileRootEl.style.borderRadius = "";
        }
        syncFrameHostState();
    } else if (activityState.joined) {
        anchoredTargetEl = null;
        removeGridSpacer();
        clearGridHostClasses();
        clearSelfReplacedHosts();
        ensurePipResizeHandles(tileRootEl);
        tileRootEl.className = "cc-activity-tile pip-mode";
        tileRootEl.style.borderRadius = "";
        const floatRect = ensureDefaultPipRect();
        applyPipRectToTile(tileRootEl, floatRect);
        syncFrameHostState();
    } else {
        removeActivityTileDom();
    }
}

function detectInviteMode(roomUrl: string): StreamShareMode {
    return /[?&]mode=torrent\b/i.test(roomUrl) ? "torrent-direct" : "tunnel";
}

async function peekRemoteRoomState(roomUrl: string, token: string | null): Promise<(CinemaRoomSnapshot & { closed?: boolean; unreachable?: boolean; reason?: string; }) | null> {
    if (!token) return null;
    let u: URL;
    try {
        u = new URL(roomUrl);
    } catch {
        return { closed: true, unreachable: true, reason: "El enlace de sala no es válido." } as any;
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
                    reason: body?.reason || "Esa sesión ya terminó. Pide al host que comparta un enlace nuevo."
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
                    reason: "Ese enlace ya caducó o el túnel del host se cerró."
                } as any;
            }
            if (!resp.ok) {
                if (attempt === 0) continue;
                return {
                    closed: true,
                    unreachable: true,
                    reason: `No se pudo conectar a esa sala (HTTP ${resp.status}).`
                } as any;
            }
            const parsed = await resp.json().catch(() => null);
            if (!parsed || typeof parsed !== "object") {
                return {
                    closed: true,
                    unreachable: true,
                    reason: "Ese enlace ya no corresponde a una sala activa de CinemaCord."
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
        reason: lastStatus
            ? `Ese enlace ya caducó (HTTP ${lastStatus}).`
            : "No se pudo conectar a esa sala (el enlace probablemente ya caducó)."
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
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "🧲 Aviso: Stream en Torrent Directo";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = `Has elegido P2P directo para «${displayTitle}» (host: ${hostName}). Tu equipo se conectará al torrent con Stremio Service sin pasar el vídeo por Cloudflare. Requiere CinemaCord y Stremio Service activos.`;

    const errEl = document.createElement("div");
    errEl.className = "cc-url-error";

    const installBox = document.createElement("div");
    installBox.className = "cc-stremio-install-box";
    installBox.style.display = "none";

    const installTitle = document.createElement("div");
    installTitle.className = "cc-stremio-install-title";

    const installCmd = document.createElement("pre");
    installCmd.className = "cc-stremio-install-cmd";

    const installRow = document.createElement("div");
    installRow.className = "cc-stremio-install-row";

    const copyCmdBtn = document.createElement("button");
    copyCmdBtn.type = "button";
    copyCmdBtn.className = "cc-cf-btn";
    copyCmdBtn.textContent = "Copiar comando";

    const recheckBtn = document.createElement("button");
    recheckBtn.type = "button";
    recheckBtn.className = "cc-url-btn cancel";
    recheckBtn.textContent = "Comprobar de nuevo";

    installRow.append(copyCmdBtn, recheckBtn);
    installBox.append(installTitle, installCmd, installRow);

    let currentCmd = "";
    const refreshStremioInstallHint = async (forceShow = false) => {
        try {
            const info = await getNative()?.getStremioServiceInstallInfo?.();
            if (!info) return;
            currentCmd = info.command;
            if (!info.installed && !info.running) {
                installTitle.textContent = `Stremio Service no detectado (${info.platform}) · Pega en ${info.shellLabel} para instalar la última versión desde GitHub:`;
                installCmd.textContent = info.command;
                installBox.style.display = "flex";
            } else if (forceShow && !info.running) {
                installTitle.textContent = `Stremio Service no responde (${info.platform}) · Puedes reinstalar la última versión en ${info.shellLabel}:`;
                installCmd.textContent = info.command;
                installBox.style.display = "flex";
            } else {
                installBox.style.display = "none";
                if (info.running || info.installed) {
                    errEl.textContent = "";
                }
            }
        } catch {}
    };

    copyCmdBtn.onclick = () => {
        if (!currentCmd) return;
        try {
            copyWithToast(currentCmd, "Comando de Stremio Service copiado al portapapeles");
        } catch {
            void navigator.clipboard?.writeText?.(currentCmd).catch(() => {});
        }
        copyCmdBtn.textContent = "Copiado ✓";
        window.setTimeout(() => { copyCmdBtn.textContent = "Copiar comando"; }, 1800);
    };
    recheckBtn.onclick = async () => {
        recheckBtn.disabled = true;
        recheckBtn.textContent = "Comprobando…";
        await refreshStremioInstallHint(false);
        recheckBtn.disabled = false;
        recheckBtn.textContent = "Comprobar de nuevo";
    };
    void refreshStremioInstallHint(false);

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cc-url-btn cancel";
    cancelBtn.textContent = "Cancelar";

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "cc-url-btn confirm";
    confirmBtn.textContent = "Conectarme al torrent";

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
        confirmBtn.textContent = "Conectando torrent…";
        errEl.textContent = "";
        try {
            await onConfirm();
            closeModal();
        } catch (err) {
            confirmBtn.disabled = false;
            cancelBtn.disabled = false;
            confirmBtn.textContent = "Conectarme al torrent";
            const msg = cleanIpcErrorMessage(err, "No se pudo conectar al torrent.");
            errEl.textContent = msg;
            if (/stremio service|11470|no se encontr/i.test(msg)) {
                void refreshStremioInstallHint(true);
            }
        }
    };

    actions.append(cancelBtn, confirmBtn);
    card.append(title, desc, installBox, errEl, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
}

function openConnectionChoiceModal(
    displayTitle: string,
    hostName: string,
    onTunnel: () => void,
    onP2p: () => void
) {
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "¿Cómo quieres conectarte?";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = `«${displayTitle}» — host: ${hostName}`;

    const hint = document.createElement("p");
    hint.className = "cc-url-modal-hint";
    hint.textContent = "Recomendado: Túnel Cloudflare (funciona en todo dispositivo, IP oculta). P2P solo si quieres descargar el torrent directamente con Stremio Service.";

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
        accent: "tunnel" | "torrent" | "best";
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
        titleText: "Túnel Cloudflare",
        badgeText: "Recomendado",
        badgeClass: "cc-badge-primary",
        descText: "El vídeo pasa por Cloudflare desde el host. Funciona en PC, Mac, web y móvil; tu IP no se expone.",
        primary: true,
        onClick: () => {
            closeModal();
            onTunnel();
        }
    });

    const optP2p = makeCard({
        iconSvg: MODE_ICONS.torrent,
        accent: "torrent",
        titleText: "P2P directo",
        badgeText: "Avanzado",
        badgeClass: "cc-badge-secondary",
        descText: "Tu equipo descarga el torrent con Stremio Service. Ahorra ancho de banda al host.",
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
    document.body.appendChild(backdrop);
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
    const match = roomUrl.match(CINEMA_LINK_RE);
    const token = match?.[1] || null;
    const native = getNative();
    let embedUrl = `${roomUrl}${roomUrl.includes("?") ? "&" : "?"}embed=1`;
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

    const remoteSnap = await peekRemoteRoomState(roomUrl, token);
    if (!remoteSnap || remoteSnap.closed || !remoteSnap.token) {
        const reason = remoteSnap?.reason || "Esa sesión ya no está disponible. Pide al host que comparta un enlace nuevo.";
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
            if (!native?.joinTorrentDirectRoom) {
                throw new Error("Conector Torrent Directo no disponible en esta build.");
            }
            const res = await native.joinTorrentDirectRoom(getHostDisplayName(), roomUrl);
            if (!res?.snapshot?.localUrl) {
                throw new Error("No se pudo iniciar la reproducción local del torrent.");
            }
            try { showToast?.("CinemaCord: conectado por P2P directo (torrent)"); } catch {}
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
            try { showToast?.("CinemaCord: conectando por túnel Cloudflare…"); } catch {}
            joinTunnelViewer(embedUrl, roomUrl, token, displayTitle, remoteSnap);
        },
        () => startP2pJoin(displayTitle, hostName)
    );
}

function registerInviteFromChat(roomUrl: string, title: string, modeHint?: StreamShareMode) {
    if (activityState.joined || activityState.loading) return;
    const m = roomUrl.match(CINEMA_LINK_RE);
    const token = m?.[1] || null;
    if (!token || dismissedTokens.has(token) || probingInviteTokens.has(token)) return;
    const nextMode = modeHint || detectInviteMode(roomUrl);
    if (activityState.token === token && activityState.inviteUrl === roomUrl && activityState.inviteMode === nextMode) return;

    // Verify the room is ACTUALLY LIVE right now before showing any invite tile in the voice call
    // (old/closed links sitting in chat history must NEVER spawn a ghost tile or replace your user tile).
    probingInviteTokens.add(token);
    void (async () => {
        try {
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
    const links = Array.from(document.querySelectorAll('a[href*="/cinema/"]')) as HTMLAnchorElement[];
    for (let i = links.length - 1; i >= 0; i--) {
        const a = links[i];
        const href = a.href || a.textContent || "";
        const m = href.match(CINEMA_LINK_RE);
        if (!m) continue;
        const msgEl = a.closest('[id^="chat-messages-"], [class*="message_"]');
        const contentEl = msgEl?.querySelector('[id^="message-content-"], [class*="messageContent_"]') || msgEl;
        const meta = extractInviteMeta(contentEl?.textContent, m[0]);
        registerInviteFromChat(m[0], meta.title, meta.mode);
        return;
    }
}

async function uploadPosterToChannel(channelId: string, posterUrl?: string): Promise<boolean> {
    if (!posterUrl) return false;
    const { RestAPI } = getCommonStores();
    if (!RestAPI?.post) return false;
    try {
        const img = await getNative()?.fetchPosterImage?.(posterUrl);
        if (!img?.base64) return false;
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
        if (!att?.upload_url || !att?.upload_filename) return false;

        const putRes = await fetch(att.upload_url, {
            method: "PUT",
            headers: { "Content-Type": img.mime },
            body: blob
        });
        if (!putRes.ok) return false;

        const nonce = String((BigInt(Date.now()) - 1420070400000n) << 22n);
        await RestAPI.post({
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
        return true;
    } catch (err) {
        console.warn("[CinemaCord] No se pudo subir la carátula al chat:", err);
        return false;
    }
}

async function shareCinemaLinkIfNeeded(finalTitle: string, shareUrl: string, token: string, posterUrl?: string, _streamMode: StreamShareMode = "tunnel") {
    if (!settings.store.autoShareLinkInChat || !shareUrl || !/^https:\/\//i.test(shareUrl)) return;
    if (lastSharedToken === token) return;

    const finalShareUrl = shareUrl;
    const msgContent = `🎬 **${finalTitle}**\n[¡Únete a ver!](${finalShareUrl})`;

    const candidates = resolveTargetShareChannels();
    for (const channelId of candidates) {
        try {
            await uploadPosterToChannel(channelId, posterUrl);
            await sendMessage(channelId, { content: msgContent });
            lastSharedToken = token;
            try { showToast?.(`Invitación enviada al chat (${finalTitle})`); } catch {}
            return;
        } catch (err) {
            console.warn("[CinemaCord] No se pudo enviar el enlace al canal", channelId, err);
        }
    }

    lastSharedToken = token;
    try { copyWithToast(finalShareUrl, "Enlace de cine copiado al portapapeles (pégalo en el chat)"); } catch {}
}

const pendingTunnelUrlByToken = new Map<string, string>();

async function applyStartedRoom(res: { snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }) {
    const token = res.snapshot.token;
    const pendingPublic = pendingTunnelUrlByToken.get(token) || "";
    if (pendingPublic) pendingTunnelUrlByToken.delete(token);
    const tunnelRoomUrl = res.tunnel?.publicUrl
        ? `${res.tunnel.publicUrl.replace(/\/+$/, "")}/cinema/${encodeURIComponent(token)}`
        : "";
    const publicShare = res.snapshot.publicUrl || pendingPublic || tunnelRoomUrl || "";
    const shareUrl = publicShare || res.snapshot.localUrl;
    const embedUrl = `${res.snapshot.localUrl}?embed=1&host=${encodeURIComponent(res.hostSecret)}`;
    const finalTitle = res.snapshot.media?.title || "CinemaCord";
    const posterUrl = res.snapshot.media?.poster || "";
    const mode: StreamShareMode = res.snapshot.streamMode === "torrent-direct" ? "torrent-direct" : "tunnel";

    activityState.loading = false;
    activityState.joined = true;
    activityState.embedUrl = embedUrl;
    activityState.inviteUrl = null;
    activityState.shareUrl = shareUrl;
    activityState.poster = posterUrl;
    activityState.title = finalTitle;
    activityState.token = token;
    activityState.isHost = true;
    activityState.isMirror = false;
    activityState.maximized = false;
    activityState.popoutPip = false;
    activityState.videoAspectRatio = 16 / 9;
    rememberSessionVoiceChannel();
    void getNative()?.closePipPopoutWindow?.().catch(() => {});
    ensureTileMountAndRender();
    void updateCinemaRichPresence({
        title: finalTitle,
        subtitle: res.snapshot.media?.subtitle || "",
        poster: posterUrl,
        positionSec: Number(res.snapshot.expectedTimeSec || 0),
        durationSec: Number(res.snapshot.hls?.durationSec || 0),
        paused: Boolean(res.snapshot.paused),
        viewers: Math.max(1, Number(res.snapshot.viewers || 1)),
        publicUrl: publicShare,
        token
    }, true);

    await shareCinemaLinkIfNeeded(finalTitle, publicShare, token, posterUrl, mode);
}

function handleBridgeEventEntry(entry: BridgeEventEntry) {
    if (!entry || !entry.kind) return;
    if (typeof entry.seq === "number") {
        if (entry.seq <= lastHandledBridgeSeq) return;
        lastHandledBridgeSeq = entry.seq;
    }
    if (entry.kind === "started" && entry.data?.snapshot) {
        void applyStartedRoom(entry.data);
    } else if (entry.kind === "tunnel-ready" && entry.data?.publicUrl) {
        const tok = entry.data.token || activityState.token || "active";
        if (activityState.joined && (!entry.data.token || activityState.token === entry.data.token)) {
            activityState.shareUrl = entry.data.publicUrl;
            const posterUrl = entry.data.poster || activityState.poster || "";
            const mode: StreamShareMode = entry.data.streamMode === "torrent-direct" ? "torrent-direct" : "tunnel";
            void updateCinemaRichPresence({ publicUrl: entry.data.publicUrl, poster: posterUrl }, true);
            void shareCinemaLinkIfNeeded(entry.data.title || activityState.title, entry.data.publicUrl, tok, posterUrl, mode);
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
        showToast?.(`Error en CinemaCord: ${entry.error}`);
    } else if (entry.kind === "pip-popout-closed") {
        const reason = String(entry.data?.reason || "dock");
        activityState.popoutPip = false;
        activityState.pip = false;
        if (reason === "close") {
            clearCinemaRichPresence();
            sessionConnectedVoiceId = null;
            voiceDisconnectSeenAtMs = null;
            const wasHost = activityState.isHost;
            const wasMirror = activityState.isMirror;
            if (activityState.token) dismissedTokens.add(activityState.token);
            if (wasHost && lastSharedToken) dismissedTokens.add(lastSharedToken);
            activityState.loading = false;
            activityState.joined = false;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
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
        if (activityState.loading && !activityState.embedUrl) {
            activityState.loading = false;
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
    document.getElementById("cc-url-modal-backdrop")?.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "Abrir sala o stream por URL";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = "Pega un enlace de sala (/cinema/...) para unirte en la llamada, o una URL directa de vídeo / magnet para emitir como host.";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "cc-url-input";
    input.placeholder = "https://.../cinema/...  o  C:\\Videos\\peli.mkv  o  magnet:?xt=...";

    const errEl = document.createElement("div");
    errEl.className = "cc-url-error";

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";

    const fileBtn = document.createElement("button");
    fileBtn.type = "button";
    fileBtn.className = "cc-url-btn pick";
    fileBtn.textContent = "Elegir archivo...";
    fileBtn.onclick = async () => {
        const picked = await getNative()?.pickLocalMediaFile?.();
        if (!picked?.filePath) return;
        closeModal();
        await launchLocalFileInCall(picked.filePath, "voice");
    };

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cc-url-btn cancel";
    cancelBtn.textContent = "Cancelar";

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "cc-url-btn confirm";
    submitBtn.textContent = "Abrir";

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
            errEl.textContent = "Introduce una URL o ruta de archivo válida.";
            return;
        }
        const roomMatch = raw.match(CINEMA_LINK_RE);
        if (roomMatch) {
            closeModal();
            await joinActivityFromUrl(roomMatch[0], "CinemaCord");
            return;
        }
        const looksLocal = /^([A-Za-z]:[\\/]|\\\\|\/|file:\/\/)/i.test(raw);
        if (/^(https?:\/\/\S+|magnet:\?\S+)/i.test(raw) || looksLocal) {
            const native = getNative();
            if (!native?.startCinemaFromUrl) {
                errEl.textContent = "Función nativa no disponible.";
                return;
            }
            submitBtn.disabled = true;
            submitBtn.textContent = "Cargando...";
            errEl.textContent = "";
            try {
                captureActiveChatTargets("voice");
                void native.setRuntimeOptions?.({
                    allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
                    languagePriority1: String(settings.store.languagePriority1 || "Español"),
                    languagePriority2: String(settings.store.languagePriority2 || "English"),
                    enableP2pSwarm: settings.store.enableP2pSwarm !== false
                }).catch(() => {});
                void native.setCloudflareTunnelConfig?.(
                    settings.store.cloudflareTunnelName || "",
                    settings.store.cloudflareHostname || ""
                ).catch(() => {});
                const res = await native.startCinemaFromUrl(
                    getHostDisplayName(),
                    { sourceUrl: raw, title: looksLocal ? undefined : "Stream externo" },
                    true,
                    looksLocal ? "tunnel" : getHostStreamMode()
                );
                closeModal();
                if (res?.snapshot) {
                    await applyStartedRoom(res);
                }
            } catch (err) {
                submitBtn.disabled = false;
                submitBtn.textContent = "Abrir";
                errEl.textContent = err instanceof Error ? err.message : "No se pudo abrir esa ruta o URL.";
            }
            return;
        }
        errEl.textContent = "Usa https://, magnet:?xt=... o una ruta local (C:\\...).";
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
    document.body.appendChild(backdrop);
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
        btn.title = "CinemaCord — Abrir Stremio (clic der. introducir URL)";
        btn.setAttribute("aria-label", "CinemaCord — Abrir Stremio (clic der. introducir URL)");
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
        try { showToast?.("CinemaCord: no se pudo leer la ruta del archivo. Usa 'Elegir archivo...' tras reiniciar Discord."); } catch {}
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
    } else if (cmd === "focusTile") {
        activityState.pip = false;
        const callEl = findVisibleCallContainer();
        if (callEl && anchoredTargetEl?.hasAttribute("data-cc-self-replaced") && !activityState.maximized) {
            const selfTile = anchoredTargetEl;
            const totalTiles = getTopVisibleCallTiles(callEl).length;
            const beforeRect = tileRootEl?.getBoundingClientRect();
            const beforeArea = beforeRect ? beforeRect.width * beforeRect.height : 0;
            if (selfTile && totalTiles >= 2 && tryTriggerNativeTileFocus(selfTile)) {
                window.setTimeout(() => {
                    ensureTileMountAndRender();
                    const curCall = findVisibleCallContainer();
                    const afterRect = tileRootEl?.getBoundingClientRect();
                    const afterArea = afterRect ? afterRect.width * afterRect.height : 0;
                    if (curCall && !activityState.maximized && (isCallTileCompact(curCall) || afterArea < beforeArea * 1.15)) {
                        activityState.maximized = true;
                        ensureTileMountAndRender();
                    }
                }, 160);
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
        if (callEl && anchoredTargetEl?.hasAttribute("data-cc-self-replaced")) {
            const selfTile = anchoredTargetEl;
            const totalTiles = getTopVisibleCallTiles(callEl).length;
            const beforeRect = tileRootEl?.getBoundingClientRect();
            const beforeArea = beforeRect ? beforeRect.width * beforeRect.height : 0;
            if (selfTile && totalTiles >= 2 && tryTriggerNativeTileFocus(selfTile)) {
                // Discord's native participant focus handles bringing our tile to the front with other users neatly below!
                window.setTimeout(() => {
                    ensureTileMountAndRender();
                    const curCall = findVisibleCallContainer();
                    if (!curCall || activityState.maximized) return;
                    const afterRect = tileRootEl?.getBoundingClientRect();
                    const afterArea = afterRect ? afterRect.width * afterRect.height : 0;
                    const relDelta = Math.abs(afterArea - beforeArea) / Math.max(1, beforeArea);
                    if (relDelta < 0.12) {
                        activityState.maximized = true;
                        ensureTileMountAndRender();
                    }
                }, 160);
                return;
            }
        }
        activityState.maximized = true;
        ensureTileMountAndRender();
    } else if (cmd === "close" || cmd === "ended") {
        clearCinemaRichPresence();
        sessionConnectedVoiceId = null;
        voiceDisconnectSeenAtMs = null;
        const wasHost = activityState.isHost && cmd === "close";
        const wasMirror = activityState.isMirror;
        if (activityState.token) {
            dismissedTokens.add(activityState.token);
        }
        if (wasHost && lastSharedToken) {
            dismissedTokens.add(lastSharedToken);
        }
        activityState.loading = false;
        activityState.joined = false;
        activityState.embedUrl = null;
        activityState.inviteUrl = null;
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
                tooltip="CinemaCord — Elegir modo y abrir Stremio (clic der. introducir URL)"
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

export default definePlugin({
    name: "CinemaCord",
    description: "Stremio integrado en llamadas de voz de Discord con HLS/fMP4 multilingüe compartido y Torrent Directo.",
    authors: [{ name: "SavinCord", id: 0n }],
    settings,
    chatBarButton: {
        icon: CinemaIcon,
        render: CinemaChatBarButton
    },
    renderMessageAccessory({ message }: { message: { content?: string; }; }) {
        const match = message?.content?.match(CINEMA_LINK_RE);
        if (!match) return null;
        const roomUrl = match[0];
        const meta = extractInviteMeta(message?.content, roomUrl);
        registerInviteFromChat(roomUrl, meta.title, meta.mode);
        return (
            <button
                className="cc-chat-pill"
                onClick={() => void joinActivityFromUrl(roomUrl, meta.title)}
            >
                <CinemaIcon width={16} height={16} />
                <span>{meta.mode === "torrent-direct" ? "Unirse por P2P directo (aviso)" : "Unirse al Modo Cine en llamada"}</span>
            </button>
        );
    },
    start() {
        injectVoiceCallBarButton();
        scanVisibleChatForInvite();
        window.addEventListener("cinemacord:bridge", onGlobalBridgeEvent);
        window.addEventListener("message", onGlobalWindowMessage);
        window.addEventListener("click", onGlobalCallClick, true);
        window.addEventListener("keydown", onGlobalKeyDown, true);
        window.addEventListener("resize", onGlobalResize);
        window.addEventListener("dragenter", onGlobalDragOverOrEnter, true);
        window.addEventListener("dragover", onGlobalDragOverOrEnter, true);
        window.addEventListener("dragleave", onGlobalDragLeave, true);
        window.addEventListener("drop", onGlobalDrop, true);
        window.addEventListener("blur", hideCallDropOverlay);
        domObserver = new MutationObserver(() => scheduleDomSync());
        domObserver.observe(document.body, { childList: true, subtree: true });

        getNative()?.setRuntimeOptions?.({
            allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
            languagePriority1: String(settings.store.languagePriority1 || "Español"),
            languagePriority2: String(settings.store.languagePriority2 || "English"),
            enableP2pSwarm: settings.store.enableP2pSwarm !== false
        }).catch(() => {});
        getNative()?.initCinema?.(settings.store.stremioServerUrl, false).then(st => {
            if (typeof st?.savedVolumePercent === "number" && Number.isFinite(st.savedVolumePercent)) {
                setSavedPlayerVolume(st.savedVolumePercent / 100, false);
            }
            if (st?.savedStreamMode === "tunnel" || st?.savedStreamMode === "torrent-direct") {
                setHostStreamMode(st.savedStreamMode, false);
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
        window.removeEventListener("cinemacord:bridge", onGlobalBridgeEvent);
        window.removeEventListener("message", onGlobalWindowMessage);
        window.removeEventListener("click", onGlobalCallClick, true);
        window.removeEventListener("keydown", onGlobalKeyDown, true);
        window.removeEventListener("resize", onGlobalResize);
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
        if (cfAuthPollTimer !== null) {
            window.clearInterval(cfAuthPollTimer);
            cfAuthPollTimer = null;
        }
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
        void getNative()?.closePipPopoutWindow?.().catch(() => {});
        removeActivityTileDom();
    }
});
