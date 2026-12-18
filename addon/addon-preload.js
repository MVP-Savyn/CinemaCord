"use strict";
/*
 * CinemaCord Preload Hook
 * Injects into the main world of https://web.stremio.com/ (via Electron webFrame
 * when available so contextIsolation does not block fetch/XHR hooks), captures
 * the exact stream URL or infoHash when the user hits Play, cancels Stremio's
 * duplicate local player/hlsv2 transcode, and hands the stream to CinemaCord.
 */
(function () {
    // Expose CinemaCord pop-out PiP window bridge when loaded in frameless Electron popout (?popout=1)
    try {
        const searchStr = String(globalThis.location && globalThis.location.search || "");
        if (/[?&]popout=1(?:&|$)/i.test(searchStr)) {
            const electron = require("electron");
            const contextBridge = electron.contextBridge;
            const ipcRenderer = electron.ipcRenderer;
            if (contextBridge && ipcRenderer && typeof ipcRenderer.send === "function") {
                contextBridge.exposeInMainWorld("__CINEMACORD_POPOUT__", {
                    dragStart() {
                        try { ipcRenderer.send("cinemacord:pip-drag-start"); } catch {}
                    },
                    dragMove() {
                        try { ipcRenderer.send("cinemacord:pip-drag-move"); } catch {}
                    },
                    dragEnd() {
                        try { ipcRenderer.send("cinemacord:pip-drag-end"); } catch {}
                    },
                    resizeStart(relX, relY) {
                        try { ipcRenderer.send("cinemacord:pip-resize-start", { relX, relY }); } catch {}
                    },
                    resizeMove() {
                        try { ipcRenderer.send("cinemacord:pip-resize-move"); } catch {}
                    },
                    resizeEnd() {
                        try { ipcRenderer.send("cinemacord:pip-resize-end"); } catch {}
                    },
                    moveTo(x, y) {
                        try { ipcRenderer.send("cinemacord:pip-move", { x, y }); } catch {}
                    },
                    resizeTo(bounds) {
                        try { ipcRenderer.send("cinemacord:pip-resize", bounds); } catch {}
                    },
                    setAspectRatio(ratio) {
                        try { ipcRenderer.send("cinemacord:pip-aspect", ratio); } catch {}
                    },
                    dock() {
                        try { ipcRenderer.send("cinemacord:pip-dock"); } catch {}
                    },
                    closeRoom() {
                        try { ipcRenderer.send("cinemacord:pip-close-room"); } catch {}
                    },
                    backToYouTube() {
                        try { ipcRenderer.send("cinemacord:pip-back-youtube"); } catch {}
                    },
                    toggleFullscreen() {
                        try { ipcRenderer.send("cinemacord:pip-fs"); } catch {}
                    },
                    toggleNetworkHud(enabled) {
                        try { ipcRenderer.send("cinemacord:pip-hud", Boolean(enabled)); } catch {}
                    },
                    reportPresence(data) {
                        try { ipcRenderer.send("cinemacord:pip-presence", data); } catch {}
                    },
                    reportVolume(volume) {
                        try { ipcRenderer.send("cinemacord:pip-volume", volume); } catch {}
                    }
                });
            }
            return;
        }
    } catch {}

    // Expose Electron webUtils.getPathForFile inside Discord main window (so dragged video files on Voice Call resolve disk path without needing any other plugin)
    try {
        const curHost = String(globalThis.location && globalThis.location.hostname || "").toLowerCase();
        if (curHost === "discord.com" || curHost.endsWith(".discord.com")) {
            const electron = require("electron");
            const contextBridge = electron.contextBridge;
            const webUtils = electron.webUtils;
            if (contextBridge && webUtils && typeof webUtils.getPathForFile === "function") {
                contextBridge.exposeInMainWorld("__CINEMACORD_PRELOAD__", {
                    getPathForFile(file) {
                        try {
                            const p = webUtils.getPathForFile(file);
                            return typeof p === "string" && p.length > 0 ? p : undefined;
                        } catch {
                            return undefined;
                        }
                    }
                });
            }
            return;
        }
    } catch {}

    const MAIN_WORLD_HOOK = `(function () {
        const GUARD = Symbol.for("cinemacord.stremio.hook.v2");
        if (globalThis[GUARD]) return;
        globalThis[GUARD] = true;

        const host = String(globalThis.location && globalThis.location.hostname || "").toLowerCase();
        if (host !== "web.stremio.com" && host !== "app.strem.io") return;

        let lastSentKey = "";
        let lastSentAt = 0;

        function decodeBase64UrlJson(raw) {
            try {
                const decoded = decodeURIComponent(raw);
                const b64 = decoded.replace(/-/g, "+").replace(/_/g, "/");
                const pad = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
                const bin = atob(pad);
                const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
                const text = new TextDecoder("utf-8").decode(bytes);
                if (text.trimStart().startsWith("{")) return JSON.parse(text);
            } catch {}
            return null;
        }

        function parsePlayerHash() {
            const hash = String(globalThis.location.hash || "");
            if (!hash.startsWith("#/player/")) return null;
            const rawParts = hash.slice("#/player/".length).split("/");
            const streamObj = decodeBase64UrlJson(rawParts[0] || "");
            const typeMatch = hash.match(/\\/(movie|series|channel|tv)\\/([^/?]+)(?:\\/([^/?]+))?/i);
            const mediaType = (typeMatch && typeMatch[1].toLowerCase() === "series") ? "series" : "movie";
            const imdbId = typeMatch && typeMatch[2] ? decodeURIComponent(typeMatch[2]) : "";
            const videoId = typeMatch && typeMatch[3] ? decodeURIComponent(typeMatch[3]) : imdbId;
            return { streamObj, mediaType, imdbId, videoId, hash };
        }

        function isGenericStremioTitle(raw) {
            const s = String(raw || "").trim();
            if (!s) return true;
            return /^(stremio(\\s+web)?|freedom\\s+to\\s+stream|cinemacord|loading\\.{0,3})$/i.test(s);
        }

        function getCleanTitle() {
            let t = String(document.title || "")
                .replace(/\\s*[-–|·]\\s*Stremio.*$/i, "")
                .replace(/^Stremio\\s*[-–|·]\\s*/i, "")
                .replace(/^Freedom\\s+to\\s+Stream$/i, "")
                .trim();
            if (!isGenericStremioTitle(t)) return t;

            try {
                const selectors = [
                    '[class*="meta-info"] [class*="name"]',
                    '[class*="meta-details"] [class*="title"]',
                    '[class*="player-container"] [class*="title"]',
                    '[class*="top-bar"] [class*="title"]',
                    'img[class*="logo"][alt]',
                    'h1'
                ];
                for (const sel of selectors) {
                    const el = document.querySelector(sel);
                    if (!el) continue;
                    const cand = (el.getAttribute && el.getAttribute("alt")) || el.textContent || "";
                    const cleaned = cand.trim();
                    if (cleaned && cleaned.length >= 2 && cleaned.length <= 120 && !isGenericStremioTitle(cleaned)) {
                        return cleaned;
                    }
                }
            } catch {}
            return "";
        }

        function getMetaLogoUrl() {
            try {
                const img = document.querySelector('img[class*="logo"][src]');
                const src = img && img.getAttribute("src");
                if (src && /^https?:\\/\\//i.test(src)) return src;
            } catch {}
            return "";
        }

        function getMetaPosterUrl() {
            try {
                const selectors = [
                    'img[class*="poster"][src]',
                    '[class*="meta-details"] img[src]',
                    '[class*="metadetails"] img[src]'
                ];
                for (const sel of selectors) {
                    const img = document.querySelector(sel);
                    const src = img && img.getAttribute("src");
                    if (src && /^https?:\\/\\//i.test(src)) return src;
                }
            } catch {}
            return "";
        }

        function silenceLocalPlayers() {
            try {
                document.querySelectorAll("video").forEach(v => {
                    try {
                        v.muted = true;
                        v.volume = 0;
                        if (v.readyState >= 2 && !v.paused) {
                            v.pause();
                        }
                    } catch {}
                });
            } catch {}
        }

        function emitResolvedTitleIfReady() {
            if (!String(globalThis.location.hash || "").startsWith("#/player/")) return;
            const t = getCleanTitle();
            if (!t) return;
            try {
                window.postMessage({
                    type: "CINEMACORD_STREMIO_TITLE",
                    title: t,
                    logo: getMetaLogoUrl()
                }, "*");
            } catch {}
        }

        function notifyHostPlay(payload) {
            const key = String(payload.sourceUrl || payload.infoHash || "") + "|" + String(payload.videoId || "");
            const now = Date.now();
            if (!key || key === "|") return;
            if (key === lastSentKey && now - lastSentAt < 4000) return;
            lastSentKey = key;
            lastSentAt = now;

            const enriched = {
                ...payload,
                title: isGenericStremioTitle(payload.title) ? getCleanTitle() : payload.title,
                logo: payload.logo || getMetaLogoUrl(),
                poster: payload.poster || getMetaPosterUrl()
            };

            silenceLocalPlayers();
            setTimeout(silenceLocalPlayers, 250);
            setTimeout(emitResolvedTitleIfReady, 350);
            setTimeout(emitResolvedTitleIfReady, 1100);

            try {
                window.postMessage({
                    type: "CINEMACORD_STREMIO_PLAY",
                    ...enriched
                }, "*");
                if (window.top && window.top !== window) {
                    window.top.postMessage({
                        type: "CINEMACORD_STREMIO_PLAY",
                        ...enriched
                    }, "*");
                }
            } catch {}
        }

        function inspectLocalServerUrl(rawUrl) {
            if (!rawUrl || typeof rawUrl !== "string") return;
            if (!rawUrl.includes("127.0.0.1:11470") && !rawUrl.includes("localhost:11470")) return;
            try {
                const u = new URL(rawUrl, globalThis.location.href);
                const mediaParam = u.searchParams.get("mediaURL");
                if (mediaParam && /^https?:\\/\\//i.test(mediaParam)) {
                    const h = parsePlayerHash();
                    const hashInMedia = mediaParam.match(/^https?:\\/\\/(?:127\\.0\\.0\\.1|localhost):11470\\/([a-f0-9]{40})\\/(\\d+)/i);
                    notifyHostPlay({
                        sourceUrl: mediaParam,
                        infoHash: hashInMedia ? hashInMedia[1].toLowerCase() : undefined,
                        fileIdx: hashInMedia ? Number(hashInMedia[2]) : undefined,
                        title: getCleanTitle(),
                        mediaType: (h && h.mediaType) || "movie",
                        imdbId: (h && h.imdbId) || "",
                        videoId: (h && h.videoId) || ""
                    });
                    return;
                }
                const hashMatch = u.pathname.match(/^\\/([a-f0-9]{40})\\/(\\d+)(?:\\/|$)/i);
                if (hashMatch && !u.pathname.endsWith("/stats.json") && !u.pathname.endsWith("/thumb.jpg")) {
                    const h = parsePlayerHash();
                    notifyHostPlay({
                        sourceUrl: "http://127.0.0.1:11470/" + hashMatch[1].toLowerCase() + "/" + hashMatch[2],
                        infoHash: hashMatch[1].toLowerCase(),
                        fileIdx: Number(hashMatch[2]),
                        title: getCleanTitle(),
                        mediaType: (h && h.mediaType) || "movie",
                        imdbId: (h && h.imdbId) || "",
                        videoId: (h && h.videoId) || ""
                    });
                }
            } catch {}
        }

        function checkCurrentState() {
            const h = parsePlayerHash();
            if (!h) return;

            if (h.streamObj) {
                const bh = h.streamObj.behaviorHints || {};
                const srcList = Array.isArray(h.streamObj.sources) ? h.streamObj.sources : undefined;
                if (h.streamObj.infoHash) {
                    const hash = String(h.streamObj.infoHash).toLowerCase();
                    const idx = typeof h.streamObj.fileIdx === "number" ? h.streamObj.fileIdx : 0;
                    notifyHostPlay({
                        sourceUrl: "http://127.0.0.1:11470/" + hash + "/" + idx,
                        infoHash: hash,
                        fileIdx: idx,
                        sources: srcList,
                        filename: typeof bh.filename === "string" ? bh.filename : undefined,
                        title: getCleanTitle(),
                        mediaType: h.mediaType,
                        imdbId: h.imdbId,
                        videoId: h.videoId
                    });
                    return;
                }
                if (h.streamObj.url && /^https?:\\/\\//i.test(h.streamObj.url)) {
                    notifyHostPlay({
                        sourceUrl: h.streamObj.url,
                        sources: srcList,
                        filename: typeof bh.filename === "string" ? bh.filename : undefined,
                        title: getCleanTitle(),
                        mediaType: h.mediaType,
                        imdbId: h.imdbId,
                        videoId: h.videoId
                    });
                    return;
                }
            }

            const vids = document.querySelectorAll("video");
            for (const v of vids) {
                const src = v.currentSrc || v.src || "";
                if (!src || src.startsWith("blob:")) continue;
                if (src.includes("127.0.0.1:11470") || src.includes("localhost:11470")) {
                    inspectLocalServerUrl(src);
                    return;
                }
                if (/^https?:\\/\\//i.test(src)) {
                    notifyHostPlay({
                        sourceUrl: src,
                        title: getCleanTitle(),
                        mediaType: h.mediaType,
                        imdbId: h.imdbId,
                        videoId: h.videoId
                    });
                    return;
                }
            }
        }

        function isBlockedStremioMediaUrl(rawUrl) {
            if (!rawUrl || typeof rawUrl !== "string") return false;
            return /^https?:\\/\\/(?:127\\.0\\.0\\.1|localhost):11470\\/(?:hlsv2\\/|[a-f0-9]{40}\\/\\d+(?:\\/?(?:\\?.*)?)?$)/i.test(rawUrl);
        }

        // Hook main-world fetch()
        const origFetch = globalThis.fetch;
        if (typeof origFetch === "function") {
            globalThis.fetch = function (input, init) {
                let urlStr = "";
                try {
                    urlStr = typeof input === "string" ? input : (input && input.url ? String(input.url) : "");
                    inspectLocalServerUrl(urlStr);
                } catch {}
                if (isBlockedStremioMediaUrl(urlStr)) {
                    return Promise.reject(new DOMException("Intercepted by CinemaCord", "AbortError"));
                }
                return origFetch.apply(this, arguments);
            };
        }

        // Hook main-world XMLHttpRequest (used by Stremio hls.js)
        const OrigXHR = globalThis.XMLHttpRequest;
        if (OrigXHR && OrigXHR.prototype && typeof OrigXHR.prototype.open === "function") {
            const origOpen = OrigXHR.prototype.open;
            OrigXHR.prototype.open = function (method, url) {
                const urlStr = String(url || "");
                try {
                    inspectLocalServerUrl(urlStr);
                } catch {}
                if (isBlockedStremioMediaUrl(urlStr)) {
                    return origOpen.call(this, method, "about:blank");
                }
                return origOpen.apply(this, arguments);
            };
        }

        window.addEventListener("hashchange", () => {
            if (!String(globalThis.location.hash || "").startsWith("#/player/")) {
                lastSentKey = "";
            } else {
                setTimeout(checkCurrentState, 30);
            }
        });

        document.addEventListener("loadstart", () => { silenceLocalPlayers(); checkCurrentState(); emitResolvedTitleIfReady(); }, true);
        document.addEventListener("loadeddata", () => { silenceLocalPlayers(); emitResolvedTitleIfReady(); }, true);
        document.addEventListener("canplay", () => { silenceLocalPlayers(); emitResolvedTitleIfReady(); }, true);
        document.addEventListener("play", () => { silenceLocalPlayers(); checkCurrentState(); emitResolvedTitleIfReady(); }, true);
        setInterval(() => {
            if (String(globalThis.location.hash || "").startsWith("#/player/")) {
                silenceLocalPlayers();
                checkCurrentState();
                emitResolvedTitleIfReady();
            }
        }, 250);
    })();`;

    try {
        const host = String(globalThis.location?.hostname || "").toLowerCase();
        if (host !== "web.stremio.com" && host !== "app.strem.io") return;

        try {
            const electron = require("electron");
            if (electron?.ipcRenderer?.send) {
                globalThis.addEventListener("message", ev => {
                    try {
                        if (ev?.data?.type === "CINEMACORD_STREMIO_PLAY") {
                            electron.ipcRenderer.send("cinemacord:stremio-play", ev.data);
                        } else if (ev?.data?.type === "CINEMACORD_STREMIO_TITLE") {
                            electron.ipcRenderer.send("cinemacord:stremio-title", ev.data);
                        }
                    } catch {}
                });
            }
        } catch {}

        let injectedMain = false;
        try {
            const electron = require("electron");
            if (electron?.webFrame?.executeJavaScript) {
                electron.webFrame.executeJavaScript(MAIN_WORLD_HOOK).catch(() => {});
                injectedMain = true;
            }
        } catch {}

        if (!injectedMain) {
            // Fallback when webFrame is unavailable (same-world execution)
            (0, eval)(MAIN_WORLD_HOOK);
        }
    } catch {}
})();
