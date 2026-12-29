/*
 * CinemaCord Non-Destructive Add-on Chain-Loader (GPL-3.0)
 * Loads CinemaCord dynamically on top of Vencord or Equicord without modifying client files.
 */
"use strict";

const electron = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { app, ipcMain, session } = electron;
const ADDON_DIR = __dirname;
const HOME_DIR = os.homedir();

function getDataBaseDir() {
    if (process.platform === "win32") return process.env.LOCALAPPDATA || path.join(HOME_DIR, "AppData", "Local");
    if (process.platform === "darwin") return path.join(HOME_DIR, "Library", "Application Support");
    return process.env.XDG_DATA_HOME || path.join(HOME_DIR, ".local", "share");
}

function getConfigBaseDir() {
    if (process.platform === "win32") return process.env.APPDATA || path.join(HOME_DIR, "AppData", "Roaming");
    if (process.platform === "darwin") return path.join(HOME_DIR, "Library", "Application Support");
    return process.env.XDG_CONFIG_HOME || path.join(HOME_DIR, ".config");
}

const DATA_BASE = getDataBaseDir();
const CONFIG_BASE = getConfigBaseDir();
const TARGET_CONFIG_PATH = path.join(DATA_BASE, "CinemaCord", "addon-target.json");
const RUNTIME_LOG_PATH = path.join(DATA_BASE, "CinemaCord", "addon-runtime.log");

function logRuntime(msg, reset = false) {
    try {
        const line = `[${new Date().toISOString()}] ${msg}\n`;
        fs.mkdirSync(path.dirname(RUNTIME_LOG_PATH), { recursive: true });
        if (reset) fs.writeFileSync(RUNTIME_LOG_PATH, line, "utf8");
        else fs.appendFileSync(RUNTIME_LOG_PATH, line, "utf8");
    } catch {}
}

function makeSyncCaptureEvent(realEvent) {
    const capture = Object.create(realEvent);
    let capturedValue;
    Object.defineProperty(capture, "returnValue", {
        configurable: true,
        enumerable: true,
        get() { return capturedValue; },
        set(val) { capturedValue = val; }
    });
    return { capture, getValue: () => capturedValue };
}

function resolveOriginalPatcher() {
    const candidates = [];
    try {
        if (fs.existsSync(TARGET_CONFIG_PATH)) {
            const cfg = JSON.parse(fs.readFileSync(TARGET_CONFIG_PATH, "utf8").replace(/^\uFEFF/, ""));
            if (cfg && typeof cfg.targetPatcher === "string" && cfg.targetPatcher.trim()) {
                candidates.push(cfg.targetPatcher.trim());
            }
        }
    } catch {}

    candidates.push(
        path.join(CONFIG_BASE, "Equicord", "equicord.asar"),
        path.join(CONFIG_BASE, "Equicord", "desktop.asar"),
        path.join(CONFIG_BASE, "Equicord", "dist", "desktop", "patcher.js"),
        path.join(CONFIG_BASE, "Equicord", "dist", "patcher.js"),
        path.join(CONFIG_BASE, "Vencord", "dist", "patcher.js"),
        path.join(CONFIG_BASE, "Vencord", "dist", "desktop", "patcher.js"),
        path.join(CONFIG_BASE, "Vencord", "vencord.asar"),
        path.join(CONFIG_BASE, "Vencord", "desktop.asar")
    );

    const selfPath = path.resolve(__filename).toLowerCase();
    for (const c of candidates) {
        try {
            if (!c) continue;
            const resolved = path.resolve(c);
            if (resolved.toLowerCase() === selfPath) continue;
            if (fs.existsSync(resolved)) return resolved;
        } catch {}
    }
    return null;
}

function setupCinemaCordHooks() {
    let nativeMethods = {};
    try {
        nativeMethods = require(path.join(ADDON_DIR, "addon-native.cjs")) || {};
        logRuntime(`Loaded addon-native.cjs (${Object.keys(nativeMethods).length} exports)`);
    } catch (err) {
        logRuntime(`ERROR loading addon-native.cjs: ${err && err.stack ? err.stack : err}`);
        console.error("[CinemaCord Add-on] Error cargando addon-native.cjs:", err);
        return;
    }

    const ccMappings = {};
    for (const [methodName, fn] of Object.entries(nativeMethods)) {
        if (typeof fn !== "function") continue;
        const channel = `VencordPluginNative_CinemaCord_${methodName}`;
        try { ipcMain.removeHandler(channel); } catch {}
        ipcMain.handle(channel, fn);
        ccMappings[methodName] = channel;
    }

    const wrapSyncListener = (channel, listener) => {
        if (channel === "VencordGetPluginIpcMethodMap") {
            return (event, ...args) => {
                const { capture, getValue } = makeSyncCaptureEvent(event);
                try { listener(capture, ...args); } catch {}
                const origVal = getValue();
                const base = (origVal && typeof origVal === "object") ? origVal : {};
                event.returnValue = base.CinemaCord ? base : { ...base, CinemaCord: ccMappings };
            };
        }
        if (channel === "VencordPreloadGetRendererJs") {
            return (event, ...args) => {
                const { capture, getValue } = makeSyncCaptureEvent(event);
                try { listener(capture, ...args); } catch {}
                let js = typeof getValue() === "string" ? getValue() : "";
                if (!js || js.includes("[CinemaCord Add-on]")) {
                    event.returnValue = js;
                    return;
                }
                try {
                    const metaRe = /(\[[A-Za-z0-9_$]+\.name\]:\{folderName:"(?:src\/plugins\/)?_core\/settings\.tsx",userPlugin:!1\})/;
                    const matched = metaRe.test(js);
                    if (matched && !js.includes("CinemaCord:{folderName:")) {
                        js = js.replace(metaRe, 'CinemaCord:{folderName:"src/userplugins/cinemaCord",userPlugin:!0},$1');
                    }
                    const addonJs = fs.readFileSync(path.join(ADDON_DIR, "addon-renderer.js"), "utf8");
                    logRuntime(`IPC VencordPreloadGetRendererJs injected (base=${js.length}, addon=${addonJs.length}, metaMatched=${matched})`);
                    event.returnValue = js + "\n;\n" + addonJs;
                } catch (err) {
                    logRuntime(`ERROR injecting addon-renderer.js: ${err && err.stack ? err.stack : err}`);
                    event.returnValue = js;
                }
            };
        }
        return listener;
    };

    const origOn = ipcMain.on.bind(ipcMain);
    const origAddListener = typeof ipcMain.addListener === "function" ? ipcMain.addListener.bind(ipcMain) : origOn;
    ipcMain.on = (ch, fn) => origOn(ch, wrapSyncListener(ch, fn));
    ipcMain.addListener = (ch, fn) => origAddListener(ch, wrapSyncListener(ch, fn));

    const origHandle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = function (channel, listener) {
        if (channel === "VencordGetRendererCss") {
            return origHandle(channel, async (event, ...args) => {
                const css = await listener(event, ...args);
                try {
                    const cssPath = path.join(ADDON_DIR, "addon-renderer.css");
                    if (fs.existsSync(cssPath)) {
                        return (typeof css === "string" ? css : "") + "\n" + fs.readFileSync(cssPath, "utf8");
                    }
                } catch {}
                return css;
            });
        }
        return origHandle(channel, listener);
    };

    // Extend CSP to allow CinemaCord embedded iframe (web.stremio.com + 127.0.0.1 + trycloudflare.com + optional named hostnames)
    // AND register addon-preload.js on frames so web.stremio.com playback is captured seamlessly!
    const preloadPath = path.join(ADDON_DIR, "addon-preload.js");
    globalThis.__CINEMACORD_PRELOAD_PATH__ = preloadPath;

    app.whenReady().then(() => {
        if (fs.existsSync(preloadPath)) {
            try {
                if (typeof session.defaultSession.registerPreloads === "function") {
                    session.defaultSession.registerPreloads([{ type: "frame", id: "cinemacord-preload", filePath: preloadPath }]);
                    logRuntime("Registered addon-preload.js via session.registerPreloads");
                } else if (typeof session.defaultSession.setPreloads === "function") {
                    const existing = session.defaultSession.getPreloads?.() || [];
                    if (!existing.includes(preloadPath)) {
                        session.defaultSession.setPreloads([...existing, preloadPath]);
                        logRuntime("Registered addon-preload.js via session.setPreloads");
                    }
                }
            } catch (err) {
                logRuntime("WARN addon-preload registration failed: " + (err?.message || err));
            }
        }

        if (Object.keys(globalThis.__CINEMACORD_CSP_POLICIES__ || {}).length > 0) {
            try {
                const wr = session.defaultSession.webRequest;
                const origOnHeaders = wr.onHeadersReceived.bind(wr);
                let loggedDiscordCsp = false;
                const appendCsp = (details, headers) => {
                    if (!headers) return headers;
                    const reqUrl = String(details?.url || "");
                    // Allow embedding web.stremio.com cleanly if it ever adds frame restrictions
                    if (/^https:\/\/(web\.stremio\.com|app\.strem\.io)/i.test(reqUrl)) {
                        for (const k of Object.keys(headers)) {
                            const kl = k.toLowerCase();
                            if (kl === "x-frame-options") {
                                delete headers[k];
                            } else if (kl === "content-security-policy" && Array.isArray(headers[k]) && headers[k][0]) {
                                let p = String(headers[k][0]).replace(/frame-ancestors\s+[^;]*(;|$)/gi, "");
                                if (/connect-src\b/i.test(p) && !p.includes("127.0.0.1")) {
                                    p = p.replace(/(connect-src\b[^;]*)/i, "$1 http://127.0.0.1:* ws://127.0.0.1:*");
                                }
                                headers[k] = [p];
                            }
                        }
                        return headers;
                    }
                    const key = Object.keys(headers).find(k => k.toLowerCase() === "content-security-policy");
                    if (!key || !Array.isArray(headers[key]) || !headers[key][0]) return headers;
                    let policy = String(headers[key][0]);
                    const dynamicEntries = Object.entries(globalThis.__CINEMACORD_CSP_POLICIES__ || {});
                    for (const [host, directives] of dynamicEntries) {
                        for (const dir of directives) {
                            const re = new RegExp(`(${dir}\\b[^;]*)`, "i");
                            if (re.test(policy)) {
                                policy = policy.replace(re, match => (match.includes(host) ? match : `${match} ${host}`));
                            }
                        }
                    }
                    // Prevent Discord's Sentry CSP violation beacon from reporting local plugin embeds
                    if (/^https:\/\/([a-z0-9-]+\.)?discord\.com\//i.test(reqUrl)) {
                        policy = policy
                            .replace(/(?:^|;\s*)report-uri\s+[^;]*/gi, "")
                            .replace(/(?:^|;\s*)report-to\s+[^;]*/gi, "")
                            .replace(/;\s*;/g, ";")
                            .replace(/^\s*;\s*|\s*;\s*$/g, "");
                    }
                    headers[key] = [policy];
                    if (!loggedDiscordCsp && /^https:\/\/([a-z0-9-]+\.)?discord\.com\/(app|channels|$)/i.test(reqUrl)) {
                        loggedDiscordCsp = true;
                        logRuntime("Extended Discord CSP headers cleanly (frame-src/child-src/media-src + zero report-uri)");
                    }
                    return headers;
                };
                wr.onHeadersReceived = function (filterOrListener, maybeListener) {
                    const hasFilter = typeof filterOrListener !== "function";
                    const userListener = hasFilter ? maybeListener : filterOrListener;
                    if (typeof userListener !== "function") return origOnHeaders(filterOrListener, maybeListener);
                    const wrapped = (details, cb) => {
                        userListener(details, res => {
                            try { if (res?.responseHeaders) res.responseHeaders = appendCsp(details, res.responseHeaders); } catch {}
                            cb(res);
                        });
                    };
                    return hasFilter ? origOnHeaders(filterOrListener, wrapped) : origOnHeaders(wrapped);
                };
            } catch {}
        }
    }).catch(() => {});
}

function loadOptionalScreenShareCompanion() {
    try {
        const candidates = [
            path.join(ADDON_DIR, "modules", "screenshare-enhanced", "chain-loader.js"),
            path.join(DATA_BASE, "ScreenShareEnhanced", "addon-dist", "chain-loader.js")
        ];
        const modPath = candidates.find(p => fs.existsSync(p));
        if (!modPath) return;
        const mod = require(modPath);
        if (typeof mod?.setupScreenShareHooks === "function") {
            mod.setupScreenShareHooks();
            logRuntime(`Loaded opt-in companion ScreenShareEnhanced from ${modPath}`);
        }
    } catch (err) {
        logRuntime(`WARN optional ScreenShareEnhanced companion skipped: ${err && err.message ? err.message : err}`);
    }
}

const targetPatcher = resolveOriginalPatcher();
logRuntime(`Booting chain-loader (addonDir=${ADDON_DIR}, targetPatcher=${targetPatcher || "NONE"})`, true);
if (targetPatcher) {
    setupCinemaCordHooks();
    loadOptionalScreenShareCompanion();
    require(targetPatcher);
} else {
    const resourcesDir = path.dirname(require.main.path);
    const asarPath = ["_app.asar", "app.asar"]
        .map(name => path.join(resourcesDir, name))
        .find(p => fs.existsSync(p)) || path.join(resourcesDir, "_app.asar");
    const discordPkg = require(path.join(asarPath, "package.json"));
    require.main.filename = path.join(asarPath, discordPkg.main);
    app.setAppPath(asarPath);
    require(require.main.filename);
}
