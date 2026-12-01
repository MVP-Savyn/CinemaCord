import "./styles.css";

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { copyWithToast, getCurrentChannel, sendMessage } from "@utils/discord";
import definePlugin, { IconComponent } from "@utils/types";
import { React, showToast, UserStore } from "@webpack/common";

import { settings } from "./settings";
import type { CinemaRoomSnapshot, CloudflareAuthState, MediaType, StreamShareMode, StremioServerStatus, StremioStreamItem, TunnelState } from "./types";

const CINEMA_LINK_RE = /https?:\/\/[^\s)"'<>]+\/cinema\/([A-Za-z0-9_-]+)(?:\?[^\s)>\]]*)?/i;

type BridgeEventEntry = {
    seq?: number;
    kind?: "starting" | "started" | "error" | "escape" | "tunnel-ready" | "cancel" | "stremio-playback-detected";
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
    }>;
    setRuntimeOptions: (opts: { allowHevcPassthrough?: boolean; streamMode?: StreamShareMode; }) => Promise<{ ok: boolean; }>;
    openExternalStremioWindow: (hostName: string, ensurePublicTunnel?: boolean, streamMode?: StreamShareMode) => Promise<{ ok: boolean; }>;
    pickLocalMediaFile: () => Promise<{ filePath: string; filename: string; } | null>;
    startCinemaFromLocalFile: (hostName: string, filePath: string, ensurePublicTunnel?: boolean) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    startCinemaFromUrl: (hostName: string, payload: { sourceUrl: string; title?: string; mediaType?: MediaType; imdbId?: string; videoId?: string; infoHash?: string; fileIdx?: number; }, ensurePublicTunnel?: boolean, streamMode?: StreamShareMode) => Promise<{ snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }>;
    stremioGetStreams: (type: MediaType, id: string) => Promise<StremioStreamItem[]>;
    joinTorrentDirectRoom: (viewerName: string, roomUrl: string) => Promise<{ snapshot: CinemaRoomSnapshot; }>;
    closeViewerMirror: () => Promise<{ ok: boolean; }>;
    pollBridgeEvents: (afterSeq: number) => Promise<BridgeEventEntry[]>;
    getStatus: () => Promise<{ stremio: StremioServerStatus; tunnel: TunnelState; activeRoom: CinemaRoomSnapshot | null; hostSecret: string | null; }>;
    getCinemaServerPortIpc: () => Promise<{ port: number }>;
    fetchPosterImage: (posterUrl?: string) => Promise<{ base64: string; mime: string; filename: string; } | null>;
    closeCinemaSession: () => Promise<{ ok: boolean; }>;
    startCloudflareLogin: () => Promise<{ ok: boolean; loginUrl?: string | null; alreadyLoggedIn?: boolean; error?: string | null; }>;
    getCloudflareAuthState: () => Promise<CloudflareAuthState>;
    setCloudflareTunnelConfig: (name: string, hostname: string) => Promise<{ ok: boolean; }>;
    startStremioPlaybackDetection: () => Promise<{ ok: boolean; }>;
    stopStremioPlaybackDetection: () => Promise<{ ok: boolean; }>;
    getStremioPlaybackStatus: () => Promise<any>;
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
    activityState.loading = true;
    activityState.joined = false;
    activityState.embedUrl = null;
    activityState.inviteUrl = null;
    activityState.maximized = false;
    activityState.pip = false;
    ensureTileMountAndRender();
    try {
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

function openNativeStremio(trigger: "chat" | "voice" = "chat") {
    const native = getNative();
    if (!native) return;
    // El host solo elige la FUENTE. Los espectadores eligen después cómo
    // conectarse (túnel o P2P), así que la sala siempre publica túnel + torrent.
    const chosenMode: StreamShareMode = "tunnel";
    settings.store.defaultStreamMode = chosenMode;
    captureActiveChatTargets(trigger);
    void native.setRuntimeOptions?.({
        allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
        streamMode: chosenMode
    }).catch(() => {});
    void native.setCloudflareTunnelConfig?.(
        settings.store.cloudflareTunnelName || "",
        settings.store.cloudflareHostname || ""
    ).catch(() => {});

    // Montar el tile dentro de Discord para que el host vea el estado del stream.
    // Cuando se inicie una sesión real (applyStartedRoom), embedUrl se actualizará
    // automáticamente y el tile mostrará el stream en lugar del spinner de carga.
    activityState.loading = true;
    activityState.joined = true;
    activityState.embedUrl = null;
    activityState.inviteUrl = null;
    activityState.title = "Stremio";
    activityState.token = "stremio-host";
    activityState.isHost = true;
    activityState.isMirror = false;
    activityState.maximized = false;
    ensureTileMountAndRender();

    // El túnel es obligatorio para poder compartir el enlace (y para los
    // espectadores que elijan túnel), incluso si el host prefiere P2P.
    void native.openExternalStremioWindow?.(
        getHostDisplayName(),
        true,
        chosenMode
    ).catch(() => {});
}

const MODE_ICONS = {
    tunnel: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/><path d="M9.5 12.2l1.8 1.8 3.4-3.6"/></svg>',
    torrent: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/></svg>',
    local: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10 9.5 15.5 12 10 14.5 10 9.5" fill="currentColor" stroke="none"/></svg>',
    native: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><path d="M7 12h10M12 7v10"/></svg>'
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
    desc.textContent = "Tú eliges la fuente del contenido. Cada espectador decidirá al unirse si usa el túnel Cloudflare o P2P directo.";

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

    const optStremio = makeCard({
        iconSvg: MODE_ICONS.torrent,
        accent: "torrent",
        titleText: "Stremio (ventana integrada)",
        badgeText: "Catálogo online",
        descText: "Busca películas y series en Stremio Web. Al unirse, cada espectador elige túnel Cloudflare o P2P directo.",
        onClick: () => {
            closeModal();
            openNativeStremio(trigger);
        }
    });

    const optNative = makeCard({
        iconSvg: MODE_ICONS.native,
        accent: "best",
        titleText: "Stremio nativo (app de escritorio)",
        badgeText: "Calidad máxima",
        descText: "Ya estás viendo algo en la app nativa de Stremio. Busca el título aquí y compártelo en la llamada con calidad 4K/HDR/TrueHD.",
        onClick: () => {
            closeModal();
            openStremioNativeSearchModal(trigger);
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

    // Install Stremio Addon card
    const optInstallAddon = makeCard({
        iconSvg: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
        accent: "tunnel",
        titleText: "Instalar addon Stremio",
        badgeText: "Addon",
        descText: "Instala el addon 'CinemaCord Share' en Stremio para compartir lo que ves con un clic desde la app nativa.",
        onClick: () => {
            closeModal();
            const native = getNative();
            if (native?.getCinemaServerPortIpc) {
                native.getCinemaServerPortIpc?.().then(portInfo => {
                    const port = portInfo?.port || 0;
                    native.getStatus?.().then(st => {
                        const tunnelUrl = st?.tunnel?.publicUrl;
                        const port = portInfo?.port || 0;
                        const manifestUrl = tunnelUrl ? `${tunnelUrl}/addon/manifest.json` : `http://127.0.0.1:${port}/addon/manifest.json`;
                        const stremioUrl = `stremio://addon/${encodeURIComponent(manifestUrl)}`;
                        window.location.href = stremioUrl;
                        // Also open web.stremio.com as fallback
                        setTimeout(() => {
                            window.open(`https://web.stremio.com/addon/${encodeURIComponent(manifestUrl)}`, '_blank');
                        }, 500);
                    }).catch(() => {
                        showToast?.("No se pudo obtener la URL del túnel. Asegúrate de tener una sesión activa.");
                    });
                });
            } else {
                showToast?.("API nativa no disponible.");
            }
        }
    });

    grid.append(
        makeSectionLabel("Fuente del contenido"),
        optStremio,
        optNative,
        optLocal,
        makeSectionLabel("Addon Stremio"),
        optInstallAddon,
        makeSectionLabel("Cuenta de Cloudflare (opcional)"),
        createCloudflareAuthRow()
    );
    card.append(title, desc, grid);
    backdrop.appendChild(card);
    backdrop.onclick = closeModal;
    document.body.appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
}

/**
 * Modal para buscar contenido en catálogo Cinemeta y compartirlo
 * desde la app nativa de Stremio (calidad máxima 4K/HDR/TrueHD).
 */
function openStremioNativeSearchModal(trigger: "chat" | "voice" = "chat") {
    document.getElementById("cc-url-modal-backdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "cc-url-modal-backdrop";
    backdrop.className = "cc-url-modal-backdrop";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal";
    card.style.maxWidth = "640px";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "🖥 Stremio nativo — Buscar para compartir";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = "Escribe el título de lo que estás viendo en la app nativa de Stremio. Usaremos Cinemeta para encontrar el torrent y crear la sala.";

    const searchWrapper = document.createElement("div");
    searchWrapper.style.display = "flex";
    searchWrapper.style.gap = "8px";
    searchWrapper.style.marginBottom = "12px";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "cc-url-input";
    input.placeholder = "Ej: Breaking Bad, The Matrix, Juego de Tronos...";
    input.style.flex = "1";
    input.autofocus = true;

    const searchBtn = document.createElement("button");
    searchBtn.type = "button";
    searchBtn.className = "cc-url-btn primary";
    searchBtn.textContent = "Buscar";
    searchBtn.style.flexShrink = "0";

    searchWrapper.append(input, searchBtn);

    const resultsContainer = document.createElement("div");
    resultsContainer.className = "cc-native-results";
    resultsContainer.style.maxHeight = "360px";
    resultsContainer.style.overflowY = "auto";
    resultsContainer.style.display = "flex";
    resultsContainer.style.flexDirection = "column";
    resultsContainer.style.gap = "8px";

    const loadingEl = document.createElement("div");
    loadingEl.className = "cc-native-loading";
    loadingEl.style.display = "none";
    loadingEl.style.padding = "20px";
    loadingEl.style.textAlign = "center";
    loadingEl.style.color = "rgba(236, 232, 255, 0.7)";
    loadingEl.textContent = "Buscando...";

    const errorEl = document.createElement("div");
    errorEl.className = "cc-url-error";
    errorEl.style.display = "none";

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

    const doSearch = async (query: string) => {
        const q = query.trim();
        if (!q) return;
        resultsContainer.innerHTML = "";
        loadingEl.style.display = "block";
        errorEl.style.display = "none";

        try {
            const res = await fetch(`https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(q)}.json`, {
                headers: { Accept: "application/json" },
                signal: AbortSignal.timeout(10000)
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            const metas = data.metas || [];

            // Also search series
            const seriesRes = await fetch(`https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(q)}.json`, {
                headers: { Accept: "application/json" },
                signal: AbortSignal.timeout(10000)
            });
            if (seriesRes.ok) {
                const seriesData = await seriesRes.json();
                metas.push(...(seriesData.metas || []));
            }

            loadingEl.style.display = "none";

            if (metas.length === 0) {
                errorEl.textContent = "No se encontraron resultados. Prueba con otro título.";
                errorEl.style.display = "block";
                return;
            }

            // Render results
            metas.forEach((meta: any) => {
                const isSeries = meta.type === "series";
                const item = document.createElement("button");
                item.type = "button";
                item.className = "cc-native-result-item";
                item.style.display = "flex";
                item.style.alignItems = "center";
                item.style.gap = "12px";
                item.style.padding = "10px 12px";
                item.style.background = "rgba(255, 255, 255, 0.04)";
                item.style.border = "1px solid rgba(255, 255, 255, 0.08)";
                item.style.borderRadius = "10px";
                item.style.color = "#f5f3ff";
                item.style.textAlign = "left";
                item.style.cursor = "pointer";
                item.style.transition = "background 0.15s, border-color 0.15s";

                const poster = document.createElement("img");
                poster.src = meta.poster || `https://images.metahub.space/poster/medium/${meta.id}/img`;
                poster.alt = "";
                poster.style.width = "56px";
                poster.style.height = "84px";
                poster.style.objectFit = "cover";
                poster.style.borderRadius = "6px";
                poster.style.flexShrink = "0";
                poster.onerror = () => { poster.src = "https://images.metahub.space/poster/medium/tt0000000/img"; };

                const info = document.createElement("div");
                info.style.flex = "1";
                info.style.minWidth = "0";

                const name = document.createElement("div");
                name.style.fontWeight = "600";
                name.style.fontSize = "14px";
                name.style.whiteSpace = "nowrap";
                name.style.overflow = "hidden";
                name.style.textOverflow = "ellipsis";
                name.textContent = meta.name || meta.title || "Sin título";

                const metaInfo = document.createElement("div");
                metaInfo.style.fontSize = "12px";
                metaInfo.style.color = "rgba(236, 232, 255, 0.65)";
                metaInfo.style.marginTop = "2px";
                const year = meta.year ? ` · ${meta.year}` : "";
                const typeLabel = isSeries ? "Serie" : "Película";
                metaInfo.textContent = `${typeLabel}${year}`;

                info.append(name, metaInfo);

                const arrow = document.createElement("span");
                arrow.textContent = "→";
                arrow.style.color = "rgba(236, 232, 255, 0.4)";
                arrow.style.fontSize = "18px";
                arrow.style.flexShrink = "0";

                item.append(poster, info, arrow);

                item.onmouseenter = () => {
                    item.style.background = "rgba(255, 255, 255, 0.08)";
                    item.style.borderColor = "rgba(167, 139, 250, 0.4)";
                };
                item.onmouseleave = () => {
                    item.style.background = "rgba(255, 255, 255, 0.04)";
                    item.style.borderColor = "rgba(255, 255, 255, 0.08)";
                };

                item.onclick = () => {
                    if (isSeries) {
                        openSeasonEpisodeSelector(meta, trigger, closeModal);
                    } else {
                        closeModal();
                        startNativeStremioSession(meta, trigger);
                    }
                };

                resultsContainer.appendChild(item);
            });
        } catch (err) {
            loadingEl.style.display = "none";
            errorEl.textContent = `Error: ${err instanceof Error ? err.message : "No se pudo buscar"}`;
            errorEl.style.display = "block";
        }
    };

    const openSeasonEpisodeSelector = (meta: any, trigger: "chat" | "voice", onClose: () => void) => {
        // Fetch seasons
        fetch(`https://v3-cinemeta.strem.io/meta/series/${meta.id}.json`, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(10000)
        })
        .then(r => r.json())
        .then(data => {
            const fullMeta = data.meta;
            if (!fullMeta || !fullMeta.videos) return;

            // Group by season
            const seasons: Record<number, typeof fullMeta.videos> = {};
            fullMeta.videos.forEach((ep: any) => {
                const s = Number(ep.season);
                if (!seasons[s]) seasons[s] = [];
                seasons[s].push(ep);
            });

            // Replace results with season selector
            resultsContainer.innerHTML = "";

            const backBtn = document.createElement("button");
            backBtn.type = "button";
            backBtn.className = "cc-url-btn secondary";
            backBtn.textContent = "← Volver a resultados";
            backBtn.style.marginBottom = "12px";
            backBtn.onclick = () => {
                input.value = meta.name || "";
                doSearch(meta.name || "");
            };
            resultsContainer.appendChild(backBtn);

            Object.keys(seasons).sort((a, b) => Number(a) - Number(b)).forEach(seasonNum => {
                const eps = seasons[Number(seasonNum)];
                const seasonDiv = document.createElement("div");
                seasonDiv.style.marginBottom = "12px";

                const seasonTitle = document.createElement("div");
                seasonTitle.style.fontWeight = "600";
                seasonTitle.style.marginBottom = "8px";
                seasonTitle.style.color = "#c4b5fd";
                seasonTitle.textContent = `Temporada ${seasonNum}`;
                seasonDiv.appendChild(seasonTitle);

                const epsGrid = document.createElement("div");
                epsGrid.style.display = "grid";
                epsGrid.style.gridTemplateColumns = "repeat(auto-fill, minmax(140px, 1fr))";
                epsGrid.style.gap = "8px";

                eps.forEach((ep: any) => {
                    const epBtn = document.createElement("button");
                    epBtn.type = "button";
                    epBtn.className = "cc-native-ep-btn";
                    epBtn.style.padding = "10px 12px";
                    epBtn.style.background = "rgba(255, 255, 255, 0.04)";
                    epBtn.style.border = "1px solid rgba(255, 255, 255, 0.08)";
                    epBtn.style.borderRadius = "8px";
                    epBtn.style.color = "#f5f3ff";
                    epBtn.style.fontSize = "13px";
                    epBtn.style.cursor = "pointer";
                    epBtn.style.transition = "background 0.15s";
                    epBtn.textContent = `E${String(ep.episode).padStart(2, "0")} · ${ep.title || ""}`;

                    epBtn.onmouseenter = () => epBtn.style.background = "rgba(255, 255, 255, 0.08)";
                    epBtn.onmouseleave = () => epBtn.style.background = "rgba(255, 255, 255, 0.04)";

                    epBtn.onclick = () => {
                        onClose();
                        startNativeStremioSeasonEpisode(meta, trigger, Number(seasonNum), Number(ep.episode));
                    };
                    epsGrid.appendChild(epBtn);
                });

                seasonDiv.appendChild(epsGrid);
                resultsContainer.appendChild(seasonDiv);
            });
        })
        .catch(() => {
            errorEl.textContent = "No se pudieron cargar las temporadas";
            errorEl.style.display = "block";
        });
    };

    const startNativeStremioSession = async (meta: any, trigger: "chat" | "voice") => {
        const native = getNative();
        if (!native) return;

        const mediaType = meta.type === "series" ? "series" : "movie";
        const mediaId = meta.id;

        // Fetch streams from Stremio addons to get infoHash/fileIdx
        try {
            showToast?.("Buscando streams disponibles...");
            const streams: StremioStreamItem[] = await native.stremioGetStreams?.(mediaType, mediaId) || [];
            if (!streams.length) {
                throw new Error("No se encontraron streams para este contenido");
            }

            // Prefer torrent stream (has infoHash) for best quality + P2P option
            // Fallback to first stream if no torrent
            const torrentStream = streams.find((s: StremioStreamItem) => s.infoHash);
            const selectedStream = torrentStream || streams[0];

            const hasTorrent = !!selectedStream.infoHash;
            const fileIdx = typeof selectedStream.fileIdx === "number" ? selectedStream.fileIdx : 0;
            const sourceUrl = selectedStream.infoHash
                ? `http://127.0.0.1:11470/${selectedStream.infoHash.toLowerCase()}/${fileIdx}`
                : (selectedStream.url || "");

            captureActiveChatTargets(trigger);
            void native.setRuntimeOptions?.({
                allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
                streamMode: "tunnel"
            }).catch(() => {});
            void native.setCloudflareTunnelConfig?.(
                settings.store.cloudflareTunnelName || "",
                settings.store.cloudflareHostname || ""
            ).catch(() => {});

            activityState.loading = true;
            activityState.joined = true;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
            activityState.title = meta.name || meta.title || "CinemaCord";
            activityState.token = "stremio-host";
            activityState.isHost = true;
            activityState.isMirror = false;
            activityState.maximized = false;
            ensureTileMountAndRender();

            // Start the cinema session with the selected stream
            const res = await native.startCinemaFromUrl?.(
                getHostDisplayName(),
                {
                    sourceUrl,
                    title: meta.name || meta.title,
                    mediaType: mediaType as MediaType,
                    imdbId: meta.id.startsWith("tt") ? mediaId : undefined,
                    infoHash: selectedStream.infoHash,
                    fileIdx,
                },
                true,
                "tunnel"
            );

            if (res?.snapshot) {
                showToast?.(hasTorrent
                    ? "Sesión iniciada con torrent (P2P disponible)"
                    : "Sesión iniciada (stream directo)"
                );
            }
        } catch (err) {
            console.error("[CinemaCord] Error starting native Stremio session:", err);
            showToast?.(`Error: ${err instanceof Error ? err.message : "No se pudo iniciar"}`);
            activityState.loading = false;
            activityState.joined = false;
            activityState.token = null;
            ensureTileMountAndRender();
        }
    };

    const startNativeStremioSeasonEpisode = async (meta: any, trigger: "chat" | "voice", season: number, episode: number) => {
        const native = getNative();
        if (!native) return;

        const mediaId = meta.id;

        // Fetch streams for this specific episode
        try {
            showToast?.("Buscando stream del episodio...");
            const streams: StremioStreamItem[] = await native.stremioGetStreams?.("series", mediaId) || [];
            if (!streams.length) {
                throw new Error("No se encontraron streams para este episodio");
            }

            // Find the specific episode stream
            const epStream = streams.find((s: StremioStreamItem) => s.season === season && s.episode === episode);
            if (!epStream) {
                throw new Error(`No se encontró stream para S${season}E${episode}`);
            }

            const hasTorrent = !!epStream.infoHash;
            const fileIdx = typeof epStream.fileIdx === "number" ? epStream.fileIdx : 0;
            const sourceUrl = epStream.infoHash
                ? `http://127.0.0.1:11470/${epStream.infoHash.toLowerCase()}/${fileIdx}`
                : (epStream.url || "");

            captureActiveChatTargets(trigger);
            void native.setRuntimeOptions?.({
                allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
                streamMode: "tunnel"
            }).catch(() => {});
            void native.setCloudflareTunnelConfig?.(
                settings.store.cloudflareTunnelName || "",
                settings.store.cloudflareHostname || ""
            ).catch(() => {});

            activityState.loading = true;
            activityState.joined = true;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
            activityState.title = `${meta.name || meta.title} S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
            activityState.token = "stremio-host";
            activityState.isHost = true;
            activityState.isMirror = false;
            activityState.maximized = false;
            ensureTileMountAndRender();

            // Start the cinema session with the selected episode stream
            const res = await native.startCinemaFromUrl?.(
                getHostDisplayName(),
                {
                    sourceUrl,
                    title: `${meta.name || meta.title} S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`,
                    mediaType: "series",
                    imdbId: meta.id.startsWith("tt") ? mediaId : undefined,
                    infoHash: epStream.infoHash,
                    fileIdx,
                },
                true,
                "tunnel"
            );

            if (res?.snapshot) {
                showToast?.(hasTorrent
                    ? "Episodio iniciado con torrent (P2P disponible)"
                    : "Episodio iniciado (stream directo)"
                );
            }
        } catch (err) {
            console.error("[CinemaCord] Error starting native Stremio episode:", err);
            showToast?.(`Error: ${err instanceof Error ? err.message : "No se pudo iniciar"}`);
            activityState.loading = false;
            activityState.joined = false;
            activityState.token = null;
            ensureTileMountAndRender();
        }
    };

    const handleSearch = () => {
        doSearch(input.value);
    };

    searchBtn.onclick = handleSearch;
    input.onkeydown = (ev) => {
        if (ev.key === "Enter") handleSearch();
    };

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cc-url-btn cancel";
    cancelBtn.textContent = "Cancelar";
    cancelBtn.onclick = closeModal;
    actions.appendChild(cancelBtn);

    card.append(title, desc, searchWrapper, loadingEl, errorEl, resultsContainer, actions);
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
    pipRect: null
};

const dismissedTokens = new Set<string>();
let tileRootEl: HTMLDivElement | null = null;
let tileFrameEl: HTMLIFrameElement | null = null;
let pipGestureCleanup: (() => void) | null = null;
let loadedFrameSrc = "";
let lastSharedToken = "";
let lastTriggerSource: "chat" | "voice" = "chat";
let lastTriggerChannelId: string | null = null;
let lastTriggerVoiceChannelId: string | null = null;
let lastHandledBridgeSeq = 0;

function clearGridHostClasses(except?: HTMLElement | null) {
    document.querySelectorAll(".cc-grid-host").forEach(el => {
        if (except && el === except) return;
        el.classList.remove("cc-grid-host");
        (el as HTMLElement).removeAttribute("data-cc-peers");
    });
}

function getCommonStores(): {
    SelectedChannelStore?: { getChannelId?: () => string | null; getVoiceChannelId?: () => string | null; };
    ChannelStore?: { getChannel?: (id: string) => { id: string; type?: number; guild_id?: string; } | null; };
    RestAPI?: { post?: (opts: { url: string; body: any; }) => Promise<{ body?: any; }>; };
} {
    const common = (window as unknown as { Vencord?: { Webpack?: { Common?: Record<string, any>; }; }; }).Vencord?.Webpack?.Common;
    return {
        SelectedChannelStore: common?.SelectedChannelStore,
        ChannelStore: common?.ChannelStore,
        RestAPI: common?.RestAPI
    };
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

function findVisibleCallContainer(): HTMLElement | null {
    const candidates = Array.from(document.querySelectorAll('[class*="callContainer_"]')) as HTMLElement[];
    let best: HTMLElement | null = null;
    let bestArea = 0;
    for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        const area = rect.width * rect.height;
        if (rect.width >= 300 && rect.height >= 220 && area > bestArea) {
            best = el;
            bestArea = area;
        }
    }
    return best;
}

function findCallParticipantsGrid(callEl: HTMLElement): HTMLElement | null {
    const tiles = Array.from(callEl.querySelectorAll('[class*="tile_"], [class*="participant_"], [class*="tileChild_"]')) as HTMLElement[];
    const visibleTiles = tiles.filter(el => {
        if (el.id === "cc-activity-tile" || el.closest("#cc-activity-tile")) return false;
        if (el.closest('[class*="bottomControls_"]')) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 110 && r.height >= 80;
    });

    if (visibleTiles.length > 0) {
        // Walk up to the container holding multiple participant cards (or widest flex/grid grid row)
        const first = visibleTiles[0];
        let cur: HTMLElement | null = first.parentElement;
        for (let depth = 0; depth < 4 && cur && cur !== callEl; depth++) {
            const tileChildren = Array.from(cur.children).filter(c => {
                const el = c as HTMLElement;
                if (el.id === "cc-activity-tile") return true;
                const r = el.getBoundingClientRect();
                return r.width >= 110 && r.height >= 80 && !el.closest('[class*="bottomControls_"]');
            });
            const cs = window.getComputedStyle(cur);
            if (tileChildren.length >= 2 || ((cs.display.includes("flex") || cs.display.includes("grid")) && cur.getBoundingClientRect().width >= callEl.getBoundingClientRect().width * 0.65)) {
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

function syncFrameHostState() {
    try {
        tileFrameEl?.contentWindow?.postMessage({
            type: "CINEMACORD_HOST_STATE",
            pip: activityState.pip,
            maximized: activityState.maximized
        }, "*");
    } catch {}
}

function clampPipRect(rect: PipRect): PipRect {
    const minW = 260;
    const minH = 146;
    const maxW = Math.max(minW, window.innerWidth - 16);
    const maxH = Math.max(minH, window.innerHeight - 16);
    const width = Math.max(minW, Math.min(maxW, Math.round(rect.width)));
    const height = Math.max(minH, Math.min(maxH, Math.round(rect.height)));
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, Math.round(rect.left)));
    const top = Math.max(8, Math.min(window.innerHeight - height - 8, Math.round(rect.top)));
    return { left, top, width, height };
}

function ensureDefaultPipRect(): PipRect {
    if (activityState.pipRect) {
        activityState.pipRect = clampPipRect(activityState.pipRect);
        return activityState.pipRect;
    }
    const width = Math.min(520, Math.max(320, Math.round(window.innerWidth * 0.36)));
    const height = Math.round((width * 9) / 16);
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

type PipInteractionController = {
    updateFromScreen: (screenX: number, screenY: number) => void;
    cleanup: () => void;
};
let activePipInteraction: PipInteractionController | null = null;

function startPipInteraction(mode: "drag" | "resize", startScreenX: number, startScreenY: number, relX = 0.85, relY = 0.85) {
    if (!activityState.pip || !tileRootEl) return;
    if (pipGestureCleanup) pipGestureCleanup();

    const r = tileRootEl.getBoundingClientRect();
    const startRect: PipRect = {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height
    };
    const anchorLeft = relX < 0.45;
    const anchorTop = relY < 0.45;
    const minW = 260;
    const minH = 146;
    const requiredButtonMask = mode === "drag" ? 1 : 2;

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
        if (!tileRootEl) return;
        const dx = screenX - startScreenX;
        const dy = screenY - startScreenY;

        let next: PipRect;
        if (mode === "drag") {
            next = clampPipRect({
                left: startRect.left + dx,
                top: startRect.top + dy,
                width: startRect.width,
                height: startRect.height
            });
        } else {
            let left = startRect.left;
            let top = startRect.top;
            let width = startRect.width;
            let height = startRect.height;

            if (anchorLeft) {
                const maxLeft = startRect.left + startRect.width - minW;
                left = Math.max(8, Math.min(maxLeft, startRect.left + dx));
                width = startRect.left + startRect.width - left;
            } else {
                width = Math.max(minW, Math.min(window.innerWidth - startRect.left - 8, startRect.width + dx));
            }

            if (anchorTop) {
                const maxTop = startRect.top + startRect.height - minH;
                top = Math.max(8, Math.min(maxTop, startRect.top + dy));
                height = startRect.top + startRect.height - top;
            } else {
                height = Math.max(minH, Math.min(window.innerHeight - startRect.top - 8, startRect.height + dy));
            }

            next = clampPipRect({ left, top, width, height });
        }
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
        if (mode === "resize") {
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

function removeActivityTileDom() {
    if (pipGestureCleanup) pipGestureCleanup();
    clearGridHostClasses();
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

function ensureTileMountAndRender() {
    const callEl = findVisibleCallContainer();
    const hasContent = activityState.loading || (activityState.joined && activityState.embedUrl) || (activityState.inviteUrl && callEl);

    if (!hasContent) {
        removeActivityTileDom();
        return;
    }

    if (!tileRootEl) {
        const root = document.createElement("div");
        root.id = "cc-activity-tile";
        root.className = "cc-activity-tile";
        root.addEventListener("mousedown", ev => {
            if (!activityState.pip || !tileRootEl) return;
            if (ev.button === 2) {
                ev.preventDefault();
                ev.stopPropagation();
                const r = tileRootEl.getBoundingClientRect();
                startPipInteraction(
                    "resize",
                    ev.screenX,
                    ev.screenY,
                    (ev.clientX - r.left) / Math.max(1, r.width),
                    (ev.clientY - r.top) / Math.max(1, r.height)
                );
            } else if (ev.button === 0) {
                ev.preventDefault();
                startPipInteraction("drag", ev.screenX, ev.screenY);
            }
        });
        root.addEventListener("contextmenu", ev => {
            if (activityState.pip) {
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
        if (loadedFrameSrc !== activityState.embedUrl) {
            loadedFrameSrc = activityState.embedUrl;
            tileFrameEl.src = activityState.embedUrl;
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

    if (activityState.joined && activityState.pip) {
        clearGridHostClasses();
        tileRootEl.className = "cc-activity-tile pip-mode";
        const pipRect = ensureDefaultPipRect();
        applyPipRectToTile(tileRootEl, pipRect);
        if (tileRootEl.parentElement !== document.body) {
            document.body.appendChild(tileRootEl);
        }
        syncFrameHostState();
        return;
    }

    if (callEl && activityState.maximized) {
        clearGridHostClasses();
        const rect = callEl.getBoundingClientRect();
        tileRootEl.className = "cc-activity-tile maximized";
        tileRootEl.style.left = `${Math.round(rect.left + 8)}px`;
        tileRootEl.style.top = `${Math.round(rect.top + 8)}px`;
        tileRootEl.style.width = `${Math.max(320, Math.round(rect.width - 16))}px`;
        tileRootEl.style.height = `${Math.max(220, Math.round(rect.height - 86))}px`;
        if (tileRootEl.parentElement !== document.body) {
            document.body.appendChild(tileRootEl);
        }
        syncFrameHostState();
        return;
    }

    tileRootEl.style.left = "";
    tileRootEl.style.top = "";
    tileRootEl.style.width = "";
    tileRootEl.style.height = "";

    if (callEl) {
        const grid = findCallParticipantsGrid(callEl);
        tileRootEl.className = "cc-activity-tile";
        if (grid) {
            clearGridHostClasses(grid);
            if (grid !== callEl) {
                grid.classList.add("cc-grid-host");
                // Contar peers recursivamente: buscar todos los tiles de participantes
                // (excluyendo nuestro tile y elementos de controles inferiores)
                const participantTiles = grid.querySelectorAll('[class*="tile_"], [class*="participant_"], [class*="tileChild_"]');
                const peers = Array.from(participantTiles).filter((el: Element): el is HTMLElement => {
                    const h = el as HTMLElement;
                    if (h.id === "cc-activity-tile" || h.closest("#cc-activity-tile")) return false;
                    if (h.closest('[class*="bottomControls_"]')) return false;
                    const r = h.getBoundingClientRect();
                    return r.width >= 80 && r.height >= 60;
                }).length;
                grid.dataset.ccPeers = String(Math.max(1, peers));
            }
            if (tileRootEl.parentElement !== grid) {
                grid.appendChild(tileRootEl);
            }
        }
        syncFrameHostState();
    } else if (activityState.joined) {
        clearGridHostClasses();
        tileRootEl.className = "cc-activity-tile floating-fallback";
        if (tileRootEl.parentElement !== document.body) {
            document.body.appendChild(tileRootEl);
        }
        syncFrameHostState();
    } else {
        removeActivityTileDom();
    }
}

function detectInviteMode(roomUrl: string): StreamShareMode {
    return /[?&]mode=torrent\b/i.test(roomUrl) ? "torrent-direct" : "tunnel";
}

async function peekRemoteRoomState(roomUrl: string, token: string | null): Promise<(CinemaRoomSnapshot & { closed?: boolean; reason?: string; }) | null> {
    if (!token) return null;
    let u: URL;
    try {
        u = new URL(roomUrl);
    } catch {
        return null;
    }
    const stateUrl = `${u.origin}/api/room/${encodeURIComponent(token)}/state`;
    // A single failed request (tunnel warming up, Wi-Fi hiccup) must not make the
    // viewer believe the host ended the session, so try twice before giving up.
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const resp = await fetch(stateUrl, {
                cache: "no-store",
                signal: AbortSignal.timeout(attempt === 0 ? 5000 : 8000)
            });
            if (resp.status === 404 || resp.status === 410) {
                const body = await resp.json().catch(() => null) as { reason?: string; error?: string; } | null;
                if (attempt === 0) {
                    // The host may be re-registering the room (new tunnel / restart).
                    await new Promise(r => setTimeout(r, 1200));
                    continue;
                }
                return {
                    closed: true,
                    reason: body?.reason || "Esa sesión ya no está disponible. Pide al host que comparta un enlace nuevo."
                } as any;
            }
            if (!resp.ok) {
                if (attempt === 0) continue;
                return null;
            }
            return await resp.json();
        } catch {
            if (attempt === 0) {
                await new Promise(r => setTimeout(r, 900));
                continue;
            }
        }
    }
    return null;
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
    desc.textContent = `Has elegido P2P directo para «${displayTitle}» (host: ${hostName}). Tu PC se conectará al torrent con Stremio Service, sin pasar el vídeo por Cloudflare. Necesitas el plugin CinemaCord y Stremio Service en ejecución.`;

    const errEl = document.createElement("div");
    errEl.className = "cc-url-error";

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
            errEl.textContent = err instanceof Error ? err.message : "No se pudo conectar al torrent.";
        }
    };

    actions.append(cancelBtn, confirmBtn);
    card.append(title, desc, errEl, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
}

/**
 * El host comparte la fuente; el espectador decide cómo conectarse.
 * Túnel = vídeo retransmitido por el host (IP oculta, funciona en web/móvil). — RECOMENDADO
 * P2P = el espectador descarga el torrent con su Stremio Service. — AVANZADO
 */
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
    hint.textContent = "Recomendado: Túnel Cloudflare (funciona en todo dispositivo, IP oculta). P2P solo si el túnel falla o quieres ahorrar ancho de banda al host.";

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
        descText: "El vídeo pasa por Cloudflare desde el host. Funciona en PC, web y móvil; tu IP no se expone. Sin configurar nada.",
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
        descText: "Tu PC descarga el torrent con Stremio Service. Solo PC con el plugin; útil si el túnel falla o para ahorrar ancho de banda al host.",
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

/**
 * Modal para confirmar compartir contenido detectado en Stremio nativo.
 * Se abre cuando el usuario clica "Compartir en llamada" en el toast.
 */
function openStremioShareModal(
    displayTitle: string,
    meta: { imdbId?: string; tmdbId?: string; season?: number; episode?: number; fileIdx?: number; infoHash?: string }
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
    title.textContent = "🎬 Compartir en llamada";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.textContent = `Stremio está reproduciendo <b>${displayTitle}</b>. ¿Quieres abrirlo en la llamada de voz para que tus amigos lo vean contigo?`;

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

    const makeBtn = (opts: {
        label: string;
        variant: "primary" | "secondary";
        onClick: () => void;
    }) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `cc-url-btn ${opts.variant}`;
        btn.textContent = opts.label;
        btn.onclick = () => {
            closeModal();
            opts.onClick();
        };
        return btn;
    };

    const btnShare = makeBtn({
        label: "Sí, compartir en llamada",
        variant: "primary",
        onClick: async () => {
            const native = getNative();
            if (!native) return;
            try {
                // Start cinema session with detected Stremio content
                // We'll use the infoHash if available, or try to find the stream by imdbId/tmdbId
                const mediaInfo: any = {
                    title: displayTitle,
                    type: "movie" // default, could be series if season/episode
                };
                if (meta.imdbId) mediaInfo.imdbId = meta.imdbId;
                if (meta.tmdbId) mediaInfo.tmdbId = meta.tmdbId;
                if (meta.season && meta.episode) {
                    mediaInfo.type = "series";
                    mediaInfo.season = meta.season;
                    mediaInfo.episode = meta.episode;
                }
                if (meta.infoHash) mediaInfo.infoHash = meta.infoHash;
                if (typeof meta.fileIdx === "number") mediaInfo.fileIdx = meta.fileIdx;

                // Open Stremio window and start tunnel
                captureActiveChatTargets("voice");
                void native.setRuntimeOptions?.({
                    allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
                    streamMode: "tunnel"
                }).catch(() => {});
                void native.setCloudflareTunnelConfig?.(
                    settings.store.cloudflareTunnelName || "",
                    settings.store.cloudflareHostname || ""
                ).catch(() => {});

                activityState.loading = true;
                activityState.joined = true;
                activityState.embedUrl = null;
                activityState.inviteUrl = null;
                activityState.title = displayTitle;
                activityState.token = "stremio-host";
                activityState.isHost = true;
                activityState.isMirror = false;
                activityState.maximized = false;
                ensureTileMountAndRender();

                await native.openExternalStremioWindow?.(
                    getHostDisplayName(),
                    true, // ensurePublicTunnel
                    "tunnel"
                ).catch(() => {});
            } catch (err) {
                console.error("[CinemaCord] Error starting Stremio share:", err);
                showToast?.("Error al iniciar la sesión de cine");
            }
        }
    });

    const btnCancel = makeBtn({
        label: "Cancelar",
        variant: "secondary",
        onClick: () => {}
    });

    grid.append(btnShare, btnCancel);
    card.append(title, desc, grid);
    backdrop.appendChild(card);
    backdrop.onclick = closeModal;
    document.body.appendChild(backdrop);
    window.addEventListener("keydown", onKey, true);
}

/**
 * Toast modal para detectar reproducción en Stremio nativo.
 * Se auto-cierra tras 15s o al clicar fuera.
 */
function showStremioPlaybackToast(
    fullTitle: string,
    meta: { imdbId?: string; tmdbId?: string; season?: number; episode?: number; fileIdx?: number; infoHash?: string }
) {
    // Avoid spamming if another toast is already showing
    if (document.getElementById("cc-stremio-toast-backdrop")) return;

    const backdrop = document.createElement("div");
    backdrop.id = "cc-stremio-toast-backdrop";
    backdrop.className = "cc-url-modal-backdrop";
    backdrop.style.zIndex = "9999";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal cc-stremio-toast";
    card.onclick = e => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "🎬 Stremio detectado";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.innerHTML = `Reproduciendo <b>${fullTitle}</b>. ¿Compartir en la llamada?`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cc-url-btn primary";
    btn.textContent = "Compartir en llamada";
    btn.onclick = () => {
        backdrop.remove();
        openStremioShareModal(fullTitle, meta);
    };

    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "cc-url-btn secondary";
    dismiss.textContent = "Ignorar";
    dismiss.onclick = () => backdrop.remove();

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";
    actions.style.marginTop = "12px";
    actions.append(btn, dismiss);

    card.append(title, desc, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    // Auto-dismiss after 15s
    setTimeout(() => backdrop.remove(), 15000);
    backdrop.onclick = () => backdrop.remove();
}

function joinTunnelViewer(embedUrl: string, roomUrl: string, token: string | null, title: string) {
    activityState.joined = true;
    activityState.embedUrl = embedUrl;
    activityState.inviteUrl = null;
    activityState.shareUrl = roomUrl;
    activityState.title = title || "CinemaCord";
    activityState.token = token;
    activityState.isHost = false;
    activityState.isMirror = false;
    activityState.maximized = false;
    ensureTileMountAndRender();
}

async function joinActivityFromUrl(roomUrl: string, title = "CinemaCord") {
    const match = roomUrl.match(CINEMA_LINK_RE);
    const token = match?.[1] || null;
    const native = getNative();
    let embedUrl = `${roomUrl}${roomUrl.includes("?") ? "&" : "?"}embed=1`;
    let isHost = false;
    try {
        const st = await native?.getStatus?.();
        if (st?.activeRoom && st.hostSecret && token && st.activeRoom.token === token && !st.activeRoom.isMirror) {
            embedUrl = `${st.activeRoom.localUrl}?embed=1&host=${encodeURIComponent(st.hostSecret)}`;
            isHost = true;
        }
    } catch {}

    if (isHost) {
        activityState.joined = true;
        activityState.embedUrl = embedUrl;
        activityState.shareUrl = roomUrl;
        activityState.title = title;
        activityState.token = token;
        activityState.isHost = true;
        activityState.isMirror = false;
        activityState.maximized = false;
        ensureTileMountAndRender();
        return;
    }

    const remoteSnap = await peekRemoteRoomState(roomUrl, token);
    if (remoteSnap?.closed) {
        const reason = remoteSnap.reason || "Esa sesión ya no está disponible. Pide al host que comparta un enlace nuevo.";
        try { showToast?.(`CinemaCord: ${reason}`); } catch {}
        if (token) dismissedTokens.add(token);
        activityState.inviteUrl = null;
        activityState.token = null;
        ensureTileMountAndRender();
        return;
    }

    if (!remoteSnap) {
        // No pudimos verificar la sala (túnel arrancando, red inestable). El
        // reproductor reintenta por su cuenta; no bloqueamos la entrada.
        try { showToast?.("CinemaCord: no se pudo verificar la sala, intentando conectar…"); } catch {}
        joinTunnelViewer(embedUrl, roomUrl, token, title);
        return;
    }

    const displayTitle = remoteSnap.media?.title || title || "CinemaCord";
    const hostName = remoteSnap.hostName || "Host";

    // Si el host tiene un torrent (Stremio), el espectador elige conexión.
    const hasTorrent = Boolean(remoteSnap.media?.infoHash || remoteSnap.media?.magnetUri);
    if (!hasTorrent) {
        // Sin torrent: directo a túnel (única opción posible)
        try { showToast?.("CinemaCord: conectando por túnel Cloudflare…"); } catch {}
        joinTunnelViewer(embedUrl, roomUrl, token, displayTitle);
        return;
    }

    // Con torrent: mostramos modal con túnel como opción principal
    openConnectionChoiceModal(displayTitle, hostName,
        () => {
            try { showToast?.("CinemaCord: conectando por túnel Cloudflare…"); } catch {}
            joinTunnelViewer(embedUrl, roomUrl, token, displayTitle);
        },
        () => {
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
                activityState.title = res.snapshot.media?.title || displayTitle;
                activityState.token = res.snapshot.token;
                activityState.isHost = false;
                activityState.isMirror = true;
                activityState.maximized = false;
                ensureTileMountAndRender();
            });
        }
    );
}

function registerInviteFromChat(roomUrl: string, title: string, modeHint?: StreamShareMode) {
    if (activityState.joined) return;
    const m = roomUrl.match(CINEMA_LINK_RE);
    const token = m?.[1] || null;
    if (token && dismissedTokens.has(token)) return;
    const nextMode = modeHint || detectInviteMode(roomUrl);
    if (activityState.token === token && activityState.inviteUrl === roomUrl && activityState.inviteMode === nextMode) return;
    activityState.inviteUrl = roomUrl;
    activityState.inviteMode = nextMode;
    activityState.token = token;
    activityState.title = title || "CinemaCord";
    if (findVisibleCallContainer()) {
        ensureTileMountAndRender();
    }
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
    if (activityState.joined || !findVisibleCallContainer()) return;
    const links = Array.from(document.querySelectorAll('a[href*="/cinema/"]')) as HTMLAnchorElement[];
    for (let i = links.length - 1; i >= 0; i--) {
        const a = links[i];
        const href = a.href || a.textContent || "";
        const m = href.match(CINEMA_LINK_RE);
        if (!m) continue;
        const msgEl = a.closest('[id^="chat-messages-"], [class*="message_"]');
        const meta = extractInviteMeta(msgEl?.textContent, m[0]);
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
    // Los espectadores eligen túnel o P2P al unirse: no fijamos el modo en el enlace.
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

async function applyStartedRoom(res: { snapshot: CinemaRoomSnapshot; hostSecret: string; tunnel: TunnelState; }) {
    const publicShare = res.snapshot.publicUrl || res.tunnel?.publicUrl || "";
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
    activityState.token = res.snapshot.token;
    activityState.isHost = true;
    activityState.isMirror = false;
    activityState.maximized = false;
    ensureTileMountAndRender();

    await shareCinemaLinkIfNeeded(finalTitle, publicShare, res.snapshot.token, posterUrl, mode);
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
        if (activityState.joined) {
            activityState.shareUrl = entry.data.publicUrl;
            const tok = entry.data.token || activityState.token || "active";
            const posterUrl = entry.data.poster || activityState.poster || "";
            const mode: StreamShareMode = entry.data.streamMode === "torrent-direct" ? "torrent-direct" : "tunnel";
            void shareCinemaLinkIfNeeded(entry.data.title || activityState.title, entry.data.publicUrl, tok, posterUrl, mode);
        }
    } else if (entry.kind === "error" && entry.error) {
        showToast?.(`Error en CinemaCord: ${entry.error}`);
    } else if (entry.kind === "cancel") {
        // Stremio window closed before stream started -> clear loading state
        if (activityState.loading && activityState.token === "stremio-host") {
            activityState.loading = false;
            activityState.joined = false;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
            activityState.token = null;
            activityState.isHost = false;
            activityState.isMirror = false;
            activityState.maximized = false;
            ensureTileMountAndRender();
        }
    } else if (entry.kind === "stremio-playback-detected" && entry.data) {
        // Stremio native app started playback -> offer to share in call
        const { title, type, imdbId, tmdbId, season, episode, fileIdx, infoHash } = entry.data;
        const displayTitle = title || "Contenido en Stremio";
        const episodeStr = season && episode ? ` S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}` : "";
        const fullTitle = `${displayTitle}${episodeStr}`;

        // Show modal toast with action button to share (auto-dismisses after 15s)
        try {
            showStremioPlaybackToast(fullTitle, { imdbId, tmdbId, season, episode, fileIdx, infoHash });
        } catch {}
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
                void native.setCloudflareTunnelConfig?.(
                    settings.store.cloudflareTunnelName || "",
                    settings.store.cloudflareHostname || ""
                ).catch(() => {});
                const res = await native.startCinemaFromUrl(
                    getHostDisplayName(),
                    { sourceUrl: raw, title: looksLocal ? undefined : "Stream externo" },
                    true,
                    "tunnel"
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
        btn.title = "CinemaCord — Elegir fuente (clic der. introducir URL)";
        btn.setAttribute("aria-label", "CinemaCord — Elegir fuente (clic der. introducir URL)");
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
    if (ev.data.type === "CINEMACORD_PIP_GESTURE") {
        if (ev.data.phase === "start" && (ev.data.mode === "drag" || ev.data.mode === "resize")) {
            startPipInteraction(
                ev.data.mode,
                Number(ev.data.screenX) || 0,
                Number(ev.data.screenY) || 0,
                typeof ev.data.relX === "number" ? ev.data.relX : 0.85,
                typeof ev.data.relY === "number" ? ev.data.relY : 0.85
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
        activityState.pip = !activityState.pip;
        if (activityState.pip) activityState.maximized = false;
        ensureTileMountAndRender();
    } else if (cmd === "toggleMaximize") {
        activityState.pip = false;
        activityState.maximized = !activityState.maximized;
        ensureTileMountAndRender();
    } else if (cmd === "close" || cmd === "ended") {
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
                tooltip="CinemaCord — Elegir fuente y compartir en la llamada (clic der. introducir URL)"
                onClick={() => openStreamModeModal("chat")}
            >
                <CinemaIcon />
            </ChatBarButton>
        </span>
    );
};


function handleAddonShare(
    type: "movie" | "series",
    id: string,
    meta: { title?: string; poster?: string; imdbId?: string; season?: number; episode?: number }
) {
    const native = getNative();
    if (!native) return;

    const mediaType = type === "series" ? "series" : "movie";
    const mediaId = id;

    (async () => {
        try {
            showToast?.("Buscando stream para compartir...");
            const streams = await native.stremioGetStreams?.(mediaType, mediaId) || [];
            if (!streams.length) {
                throw new Error("No se encontraron streams para este contenido");
            }

            let selectedStream;
            if (type === "series" && meta.season && meta.episode) {
                const epStream = streams.find(s => s.season === meta.season && s.episode === meta.episode);
                if (!epStream) throw new Error("No se encontró stream para S" + meta.season + "E" + meta.episode);
                selectedStream = epStream;
            } else {
                const torrentStream = streams.find(s => s.infoHash);
                selectedStream = torrentStream || streams[0];
            }

            const hasTorrent = !!selectedStream.infoHash;
            const fileIdx = typeof selectedStream.fileIdx === "number" ? selectedStream.fileIdx : 0;
            const sourceUrl = selectedStream.infoHash
                ? "http://127.0.0.1:11470/" + selectedStream.infoHash.toLowerCase() + "/" + fileIdx
                : (selectedStream.url || "");

            captureActiveChatTargets("voice");
            await native.setRuntimeOptions?.({
                allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough),
                streamMode: "tunnel"
            }).catch(() => {});
            await native.setCloudflareTunnelConfig?.(
                settings.store.cloudflareTunnelName || "",
                settings.store.cloudflareHostname || ""
            ).catch(() => {});

            activityState.loading = true;
            activityState.joined = true;
            activityState.embedUrl = null;
            activityState.inviteUrl = null;
            activityState.title = meta.title || "CinemaCord";
            activityState.token = "stremio-host";
            activityState.isHost = true;
            activityState.isMirror = false;
            activityState.maximized = false;
            ensureTileMountAndRender();

            const res = await native.startCinemaFromUrl?.(
                getHostDisplayName(),
                {
                    sourceUrl,
                    title: meta.title,
                    mediaType: mediaType,
                    imdbId: meta.imdbId,
                    infoHash: selectedStream.infoHash,
                    fileIdx,
                },
                true,
                "tunnel"
            );

            if (res?.snapshot) {
                showToast?.(hasTorrent
                    ? "Sesión iniciada con torrent (P2P disponible)"
                    : "Sesión iniciada (stream directo)"
                );
            }
        } catch (err) {
            console.error("[CinemaCord] Error starting addon share:", err);
            showToast?.("Error: " + (err instanceof Error ? err.message : "No se pudo iniciar"));
            activityState.loading = false;
            activityState.joined = false;
            activityState.token = null;
            ensureTileMountAndRender();
        }
    })();
}


function showAddonShareToast(
    fullTitle: string,
    meta: { type: "movie" | "series"; id: string; poster?: string; imdbId?: string; season?: number; episode?: number }
) {
    if (document.getElementById("cc-stremio-toast-backdrop")) return;

    const backdrop = document.createElement("div");
    backdrop.id = "cc-stremio-toast-backdrop";
    backdrop.className = "cc-url-modal-backdrop";
    backdrop.style.zIndex = "9999";

    const card = document.createElement("div");
    card.className = "cc-url-modal cc-mode-modal cc-stremio-toast";
    card.onclick = (e) => e.stopPropagation();

    const title = document.createElement("div");
    title.className = "cc-url-modal-title";
    title.textContent = "Compartir en CinemaCord";

    const desc = document.createElement("p");
    desc.className = "cc-url-modal-desc";
    desc.innerHTML = "<b>" + fullTitle + "</b> — ¿Compartir en la llamada?";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cc-url-btn primary";
    btn.textContent = "Sí, compartir en llamada";
    btn.onclick = () => {
        backdrop.remove();
        handleAddonShare(meta.type, meta.id, { title: fullTitle, poster: meta.poster, imdbId: meta.imdbId, season: meta.season, episode: meta.episode });
    };

    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "cc-url-btn secondary";
    dismiss.textContent = "Ignorar";
    dismiss.onclick = () => backdrop.remove();

    const actions = document.createElement("div");
    actions.className = "cc-url-actions";
    actions.style.marginTop = "12px";
    actions.append(btn, dismiss);

    card.append(title, desc, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    setTimeout(() => backdrop.remove(), 20000);
    backdrop.onclick = () => backdrop.remove();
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
        window.addEventListener("dragenter", onGlobalDragOverOrEnter, true);
        window.addEventListener("dragover", onGlobalDragOverOrEnter, true);
        window.addEventListener("dragleave", onGlobalDragLeave, true);
        window.addEventListener("drop", onGlobalDrop, true);
        window.addEventListener("blur", hideCallDropOverlay);
        domObserver = new MutationObserver(() => scheduleDomSync());
        domObserver.observe(document.body, { childList: true, subtree: true });

        getNative()?.setRuntimeOptions?.({ allowHevcPassthrough: Boolean(settings.store.allowHevcPassthrough) }).catch(() => {});
        getNative()?.initCinema?.(settings.store.stremioServerUrl, false).then(st => {
            if (st?.activeRoom && !activityState.joined) {
                const r = st.activeRoom;
                const share = r.publicUrl || r.localUrl;
                const isMir = Boolean(r.isMirror);
                const embed = (!isMir && st.hostSecret) ? `${r.localUrl}?embed=1&host=${encodeURIComponent(st.hostSecret)}` : `${r.localUrl}?embed=1`;
                activityState.joined = true;
                activityState.embedUrl = embed;
                activityState.shareUrl = share;
                activityState.title = r.media?.title || "CinemaCord";
                activityState.token = r.token;
                activityState.isHost = !isMir && Boolean(st.hostSecret);
                activityState.isMirror = isMir;
                ensureTileMountAndRender();
            }
        }).catch(() => {});

        // Start Stremio playback detection (auto-detect play in native Stremio app)
        console.log("[CinemaCord] Calling startStremioPlaybackDetection...");
        getNative()?.startStremioPlaybackDetection?.()
            .then(() => console.log("[CinemaCord] startStremioPlaybackDetection OK"))
            .catch(err => console.error("[CinemaCord] startStremioPlaybackDetection ERROR:", err));

        bridgePollTimer = window.setInterval(async () => {
            try {
                const evs = await getNative()?.pollBridgeEvents?.(lastHandledBridgeSeq);
                if (Array.isArray(evs)) {
                    for (const ev of evs) handleBridgeEventEntry(ev);
                }
            } catch {}
        }, 900);

        tileSyncTimer = window.setInterval(() => {
            if (activityState.joined || activityState.inviteUrl) {
                ensureTileMountAndRender();
            }
        }, 750);
    },
    stop() {
        window.removeEventListener("cinemacord:bridge", onGlobalBridgeEvent);
        window.removeEventListener("message", onGlobalWindowMessage);
        window.removeEventListener("dragenter", onGlobalDragOverOrEnter, true);
        window.removeEventListener("dragover", onGlobalDragOverOrEnter, true);
        window.removeEventListener("dragleave", onGlobalDragLeave, true);
        window.removeEventListener("drop", onGlobalDrop, true);
        window.removeEventListener("blur", hideCallDropOverlay);
        hideCallDropOverlay();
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
        // Stop Stremio playback detection
        getNative()?.stopStremioPlaybackDetection?.().catch(() => {});

        if (domObserver) {
            domObserver.disconnect();
            domObserver = null;
        }
        document.querySelectorAll("[data-cinemacord-call-btn]").forEach(el => el.remove());
        removeActivityTileDom();
    }
});
