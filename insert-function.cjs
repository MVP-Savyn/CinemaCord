const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'plugin', 'index.tsx');
const content = fs.readFileSync(filePath, 'utf8');

const pos = content.indexOf('export default definePlugin({');
if (pos === -1) {
    console.error('export default definePlugin not found');
    process.exit(1);
}

const newFunc = `function showAddonShareToast(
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

const newContent = content.substring(0, pos) + "\n" + newFunc + "\n" + content.substring(pos);
fs.writeFileSync(filePath, newContent, 'utf8');
console.log('Done');