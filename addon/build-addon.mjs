import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "release-out", "addon-dist");

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

fs.mkdirSync(outDir, { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));

function parseArgValue(flag) {
    const idx = process.argv.indexOf(flag);
    if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
    const prefix = `${flag}=`;
    const match = process.argv.find(a => a.startsWith(prefix));
    return match ? match.slice(prefix.length) : null;
}

function normalizePlatform(raw) {
    if (!raw) return null;
    const s = String(raw).trim().toLowerCase();
    const map = {
        "win-x64": "win-x64",
        "win32-x64": "win-x64",
        "windows-x64": "win-x64",
        "win-arm64": "win-arm64",
        "win32-arm64": "win-arm64",
        "windows-arm64": "win-arm64",
        "linux-x64": "linux-x64",
        "linux-amd64": "linux-x64",
        "linux-x86_64": "linux-x64",
        "linux-arm64": "linux-arm64",
        "linux-aarch64": "linux-arm64",
        "macos-universal": "macos-universal",
        "darwin-universal": "macos-universal",
        "macos-arm64": "macos-arm64",
        "darwin-arm64": "macos-arm64",
        "darwin-aarch64": "macos-arm64",
        "macos-x64": "macos-x64",
        "darwin-x64": "macos-x64",
        "darwin-x86_64": "macos-x64",
        "universal": "universal"
    };
    return map[s] || null;
}

function detectHostPlatform() {
    if (process.platform === "win32") return process.arch === "arm64" ? "win-arm64" : "win-x64";
    if (process.platform === "darwin") return "macos-universal";
    if (process.platform === "linux") return process.arch === "arm64" ? "linux-arm64" : "linux-x64";
    return "universal";
}

const rawPlatformOverride =
    parseArgValue("--platform") ||
    process.env.CINEMACORD_TARGET_PLATFORM ||
    process.env.PLUGIN_PLATFORM ||
    process.env.TARGET_PLATFORM;

const targetPlatform = rawPlatformOverride
    ? normalizePlatform(rawPlatformOverride)
    : detectHostPlatform();

if (!targetPlatform) {
    throw new Error(`Plataforma objetivo invalida: ${rawPlatformOverride}`);
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
function resolveVersion(fallbackVersion) {
    const candidates = [
        parseArgValue("--version"),
        process.env.CINEMACORD_VERSION,
        process.env.PLUGIN_VERSION,
        process.env.RELEASE_VERSION,
        process.env.GITHUB_REF_NAME,
        fallbackVersion
    ];
    for (const raw of candidates) {
        if (typeof raw !== "string") continue;
        const normalized = raw.trim().replace(/^v/i, "");
        if (SEMVER_RE.test(normalized)) return normalized;
    }
    throw new Error(`No se pudo determinar una version semver valida (package.json=${fallbackVersion})`);
}

const pluginVersion = resolveVersion(pkg.version);

function removeIfExists(filePath) {
    try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
}

// Clear previously generated entrypoints so manifest.json only declares files built in this run
for (const stale of ["addon-native.cjs", "addon-renderer.js", "addon-renderer.css", "addon-preload.js", "manifest.json"]) {
    removeIfExists(path.join(outDir, stale));
}

// 1. Build addon-native.cjs (Main Electron process)
const cspShimPlugin = {
    name: "cinemacord-csp-shim",
    setup(build) {
        build.onResolve({ filter: /^@main\/csp$/ }, () => ({
            path: "@main/csp",
            namespace: "cc-csp"
        }));
        build.onLoad({ filter: /.*/, namespace: "cc-csp" }, () => ({
            contents: `
export const ConnectSrc = ["connect-src"];
export const ImageAndMediaSrc = ["img-src", "media-src", "connect-src"];
export const FrameSrc = ["frame-src", "child-src"];
export const CspPolicies = globalThis.__CINEMACORD_CSP_POLICIES__ || (globalThis.__CINEMACORD_CSP_POLICIES__ = {});
`,
            loader: "js"
        }));
    }
};

await esbuild.build({
    entryPoints: [path.join(rootDir, "plugin", "native.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: path.join(outDir, "addon-native.cjs"),
    external: ["electron", "original-fs"],
    plugins: [cspShimPlugin],
    minify: true,
    logLevel: "info"
});

// 2. Build addon-renderer.js + addon-renderer.css (Renderer process)
const lazyHelperCode = `
function __lazy(getter) {
    return new Proxy(function () {}, {
        get(_, prop) {
            const t = getter();
            if (t == null) return undefined;
            const v = t[prop];
            return typeof v === "function" ? v.bind(t) : v;
        },
        apply(_, thisArg, args) { return getter().apply(thisArg, args); }
    });
}
function __fn(getter) { return function (...args) { return getter().apply(this, args); }; }
`;

const vencordGlobalsPlugin = {
    name: "cinemacord-vencord-globals",
    setup(build) {
        const virtualModules = {
            "@webpack/common": `${lazyHelperCode}
export const React = __lazy(() => window.Vencord.Webpack.Common.React);
export const ReactDOM = __lazy(() => window.Vencord.Webpack.Common.ReactDOM);
export const UserStore = __lazy(() => window.Vencord.Webpack.Common.UserStore);
export const openModal = __fn(() => window.Vencord.Webpack.Common.openModal);
export const showToast = __fn(() => window.Vencord.Webpack.Common.showToast);
export const useEffect = __fn(() => window.Vencord.Webpack.Common.useEffect);
export const useMemo = __fn(() => window.Vencord.Webpack.Common.useMemo);
export const useRef = __fn(() => window.Vencord.Webpack.Common.useRef);
export const useState = __fn(() => window.Vencord.Webpack.Common.useState);
`,
            "@api/ChatButtons": `export const ChatBarButton = (props) => window.Vencord.Webpack.Common.React.createElement(window.Vencord.Api.ChatButtons.ChatBarButton, props);`,
            "@api/Settings": `${lazyHelperCode}
export const definePluginSettings = __fn(() => window.Vencord.Api.Settings.definePluginSettings);
`,
            "@utils/discord": `${lazyHelperCode}
export const copyWithToast = __fn(() => window.Vencord.Util.copyWithToast);
export const getCurrentChannel = __fn(() => window.Vencord.Util.getCurrentChannel);
export const sendMessage = __fn(() => window.Vencord.Util.sendMessage);
`,
            "@utils/types": `
export default function definePlugin(p) { return p; }
export const OptionType = { STRING: 0, NUMBER: 1, BIGINT: 2, BOOLEAN: 3, SELECT: 4, SLIDER: 5, COMPONENT: 6, CUSTOM: 7 };
`
        };

        build.onResolve({ filter: /^@(webpack|api|utils)\// }, args => {
            if (args.path in virtualModules) return { path: args.path, namespace: "cc-vc-global" };
            return null;
        });
        build.onLoad({ filter: /.*/, namespace: "cc-vc-global" }, args => ({
            contents: virtualModules[args.path],
            loader: "js"
        }));
    }
};

const entryCode = `
import pluginDef from "../plugin/index.tsx";
(function () {
    try {
        const VC = window.Vencord;
        if (!VC?.Plugins?.plugins || VC.Plugins.plugins.CinemaCord) return;
        const p = pluginDef;
        VC.Plugins.plugins[p.name] = p;
        const Settings = VC.Settings || VC.Api?.Settings?.Settings;
        if (Settings?.plugins && !Settings.plugins[p.name]) {
            Settings.plugins[p.name] = { enabled: true };
        }
        if (p.settings) p.settings.pluginName = p.name;
        if (typeof p.renderMessageAccessory === "function") {
            p.renderMessageAccessory = p.renderMessageAccessory.bind(p);
        }
        for (const apiName of ["ChatInputButtonAPI", "MessageAccessoriesAPI"]) {
            const apiPlugin = VC.Plugins.plugins[apiName];
            if (!apiPlugin) continue;
            apiPlugin.isDependency = true;
            if (Settings?.plugins) Settings.plugins[apiName] = { ...(Settings.plugins[apiName] || {}), enabled: true };
        }
        console.log("[CinemaCord Add-on] Registrado dinámicamente en Vencord/Equicord.");
    } catch (err) {
        console.error("[CinemaCord Add-on] Error registrando plugin:", err);
    }
})();
`;

const tmpEntry = path.join(rootDir, "addon", ".addon-entry.tmp.ts");
fs.writeFileSync(tmpEntry, entryCode, "utf8");
try {
    await esbuild.build({
        entryPoints: [tmpEntry],
        bundle: true,
        platform: "browser",
        format: "iife",
        target: "es2022",
        jsx: "transform",
        jsxFactory: "window.Vencord.Webpack.Common.React.createElement",
        jsxFragment: "window.Vencord.Webpack.Common.React.Fragment",
        outfile: path.join(outDir, "addon-renderer.js"),
        plugins: [vencordGlobalsPlugin],
        minify: true,
        logLevel: "info"
    });
} finally {
    try { fs.unlinkSync(tmpEntry); } catch {}
}

const chainLoaderSrc = path.join(__dirname, "chain-loader.js");
if (fs.existsSync(chainLoaderSrc)) {
    fs.copyFileSync(chainLoaderSrc, path.join(outDir, "chain-loader.js"));
}
const preloadSrc = path.join(__dirname, "addon-preload.js");
if (fs.existsSync(preloadSrc)) {
    fs.copyFileSync(preloadSrc, path.join(outDir, "addon-preload.js"));
}
for (const iconName of ["cinemacord.png", "cinemacord.ico", "cinemacord.svg"]) {
    const iconSrc = path.join(rootDir, "installer", "assets", iconName);
    if (fs.existsSync(iconSrc)) fs.copyFileSync(iconSrc, path.join(outDir, iconName));
}

// Bundle Rust sidecar binary if already compiled into daemon/target/release/ for the target OS
const targetIsWin = targetPlatform.startsWith("win-");
const targetIsLinux = targetPlatform.startsWith("linux-");
const targetIsMac = targetPlatform.startsWith("macos-");
const targetOsMatchesHost =
    (targetIsWin && process.platform === "win32") ||
    (targetIsLinux && process.platform === "linux") ||
    (targetIsMac && process.platform === "darwin");

const daemonExe = targetIsWin ? "cinemacord-daemon.exe" : "cinemacord-daemon";
const daemonSrc = path.join(rootDir, "daemon", "target", "release", daemonExe);
if (targetPlatform !== "macos-universal" && targetOsMatchesHost && fs.existsSync(daemonSrc)) {
    const binDir = path.join(outDir, "bin");
    fs.mkdirSync(binDir, { recursive: true });
    const dest = path.join(binDir, daemonExe);
    fs.copyFileSync(daemonSrc, dest);
    if (!targetIsWin) {
        try { fs.chmodSync(dest, 0o755); } catch {}
    }
}

const hasFile = rel => {
    const full = path.join(outDir, rel);
    return fs.existsSync(full) && fs.statSync(full).isFile();
};

const binDir = path.join(outDir, "bin");
const hasBinDir = fs.existsSync(binDir) && fs.statSync(binDir).isDirectory();
const sidecarRel = targetPlatform === "universal" ? null : `bin/${daemonExe}`;
const hasSidecar = Boolean(sidecarRel && hasBinDir && hasFile(sidecarRel));

if (hasSidecar && !targetIsWin) {
    try { fs.chmodSync(path.join(outDir, sidecarRel), 0o755); } catch {}
}

const entrypoints = {
    native: hasFile("addon-native.cjs") ? "addon-native.cjs" : null,
    renderer: hasFile("addon-renderer.js") ? "addon-renderer.js" : null,
    css: hasFile("addon-renderer.css") ? "addon-renderer.css" : null,
    preload: hasFile("addon-preload.js") ? "addon-preload.js" : null
};

const manifestI18n = {
    es: {
        short: "Mira películas, series, vídeos de YouTube y archivos locales en grupo dentro de Discord, en calidad original y todos sincronizados.",
        summary: "CinemaCord añade una sala de cine dentro de tus canales de voz y llamadas de Discord (o en una ventana flotante). Puedes reproducir películas, series de Stremio, vídeos de YouTube, torrents o archivos de tu ordenador y compartirlos al instante con tus amigos. Todos ven exactamente el mismo segundo, con opción de cambiar el idioma del audio y los subtítulos, e incluso quienes no tienen el plugin pueden entrar desde el navegador o el móvil mediante un enlace.",
        advantages: [
            "Calidad original en HD o 4K sin pixelación, sin tirones y sin necesitar Discord Nitro.",
            "Sincronización automática para que nadie vaya adelantado ni retrasado respecto al resto.",
            "Tus amigos pueden unirse desde un navegador o un teléfono sin instalar plugins.",
            "Control de subtítulos e idioma de audio desde el propio reproductor.",
            "Funciona en canales de voz, llamadas privadas y ventana flotante encima de otras aplicaciones."
        ],
        disclaimer: "Cada usuario es responsable del contenido, los enlaces y los complementos externos que reproduce. En las conexiones directas entre espectadores tu dirección IP puede ser visible para quienes se unan; activa la opción de túnel seguro si prefieres ocultarla."
    },
    en: {
        short: "Watch movies, shows, YouTube videos, and local files together in Discord in original quality, perfectly in sync.",
        summary: "CinemaCord turns your Discord voice channels and private calls (or a floating window) into a shared movie room. You can play movies, Stremio shows, YouTube videos, torrents, or files from your computer and watch them with friends right away. Everyone stays on the exact same second, with options to pick audio languages and subtitles, and friends without the plugin can still join from a web browser or phone with a link.",
        advantages: [
            "Original HD or 4K video quality without screen-share blur, frame drops, or Discord Nitro.",
            "Automatic playback sync so nobody ends up ahead of or behind the group.",
            "Friends can join from a web browser or phone without installing any plugins.",
            "Built-in audio language and subtitle controls right inside the player.",
            "Works in voice channels, private calls, and a floating window over other apps."
        ],
        disclaimer: "Each user is responsible for the content, links, and external add-ons they choose to play. Direct connections between viewers may reveal your IP address to people who join; turn on the secure tunnel option if you want to hide it."
    },
    pt: {
        short: "Assista a filmes, séries, vídeos do YouTube e arquivos locais em grupo no Discord, em qualidade original e todos sincronizados.",
        summary: "O CinemaCord transforma seus canais de voz e chamadas do Discord (ou uma janela flutuante) em uma sala de cinema compartilhada. Você pode reproduzir filmes, séries do Stremio, vídeos do YouTube, torrents ou arquivos do seu computador com seus amigos na hora. Todos acompanham exatamente o mesmo segundo, com escolha de idioma de áudio e legendas, e quem não tem o plugin também pode entrar pelo navegador ou celular usando um link.",
        advantages: [
            "Qualidade original em HD ou 4K sem imagem borrada, sem travamentos e sem precisar de Discord Nitro.",
            "Sincronização automática para que ninguém fique adiantado ou atrasado em relação ao grupo.",
            "Seus amigos podem entrar pelo navegador ou celular sem instalar plugins.",
            "Controle de idioma de áudio e legendas direto no próprio reprodutor.",
            "Funciona em canais de voz, chamadas privadas e em janela flutuante sobre outros aplicativos."
        ],
        disclaimer: "Cada usuário é responsável pelo conteúdo, links e complementos externos que escolhe reproduzir. Em conexões diretas entre espectadores, seu endereço IP pode ficar visível para quem entrar; ative a opção de túnel seguro se preferir ocultá-lo."
    },
    fr: {
        short: "Regardez des films, séries, vidéos YouTube et fichiers locaux ensemble dans Discord, en qualité d'origine et bien synchronisés.",
        summary: "CinemaCord transforme vos salons vocaux et appels Discord (ou une fenêtre flottante) en salle de cinéma partagée. Vous pouvez lancer des films, des séries Stremio, des vidéos YouTube, des torrents ou des fichiers de votre ordinateur pour les regarder aussitôt avec vos amis. Tout le monde reste calé sur la même seconde, avec le choix de la langue audio et des sous-titres, et même sans le plugin vos amis peuvent rejoindre depuis un navigateur ou un téléphone via un lien.",
        advantages: [
            "Qualité d'image HD ou 4K d'origine sans flou de partage d'écran, sans saccades et sans Discord Nitro.",
            "Synchronisation automatique pour que personne ne soit en avance ou en retard sur le groupe.",
            "Vos amis peuvent rejoindre depuis un navigateur web ou un téléphone sans installer de plugin.",
            "Réglage des sous-titres et de la langue audio directement dans le lecteur.",
            "Fonctionne en salon vocal, en appel privé et en fenêtre flottante par-dessus vos applications."
        ],
        disclaimer: "Chaque utilisateur est responsable des contenus, liens et extensions externes qu'il choisit de lire. Avec une connexion directe entre spectateurs, votre adresse IP peut être visible par les participants ; activez l'option de tunnel sécurisé si vous préférez la masquer."
    }
};

const manifest = {
    id: "CinemaCord",
    name: "CinemaCord",
    version: pluginVersion,
    description: typeof pkg.description === "string" && pkg.description.trim()
        ? pkg.description.trim()
        : "Modo Cine integrado en llamadas de voz de Discord impulsado por sidecar Rust (librqbit), HLS/fMP4 en RAM y P2P WebRTC",
    repo: "MVP-Savyn/CinemaCord",
    ipcPrefix: "CinemaCord",
    folderName: "src/userplugins/cinemaCord",
    entrypoints,
    bin: hasBinDir ? "bin" : null,
    sidecarBinary: hasSidecar ? sidecarRel : null,
    platforms: [targetPlatform],
    csp: {},
    allowFrameEmbedding: ["web.stremio.com", "app.strem.io"],
    i18n: manifestI18n
};

fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8"
);

for (const f of fs.readdirSync(outDir)) {
    const full = path.join(outDir, f);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
        for (const sub of fs.readdirSync(full)) {
            const subSz = fs.statSync(path.join(full, sub)).size;
            console.log(`CINEMACORD ADDON: ${f}/${sub} (${(subSz / 1024).toFixed(1)} KB)`);
        }
    } else {
        console.log(`CINEMACORD ADDON: ${f} (${(st.size / 1024).toFixed(1)} KB)`);
    }
}
