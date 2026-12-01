const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'plugin', 'index.tsx');
const content = fs.readFileSync(filePath, 'utf8');

const pos = content.indexOf('export default definePlugin({');
if (pos === -1) {
    console.error('export default definePlugin not found');
    process.exit(1);
}

const handleAddonShare = `function handleAddonShare(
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

`;

const showAddonShareToast = `function showAddonShareToast(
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

`;

const newContent = content.substring(0, pos) + "\n" + handleAddonShare + "\n" + showAddonShareToast + "\n" + content.substring(pos);
fs.writeFileSync(filePath, content.substring(0, pos) + "\n" + handleAddonShare + "\n" + showAddonShareToast + "\n" + content.substring(pos), 'utf8');
console.log('Done');