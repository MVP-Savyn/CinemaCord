import { ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { getDataDir, resolveLanguageName, srtToVtt } from "./nativeUtils";
import type {
    MediaType,
    StremioAddonManifest,
    StremioCatalogItem,
    StremioMetaDetail,
    StremioServerStatus,
    StremioStreamItem,
    StremioSubtitleItem
} from "./types";

const DEFAULT_STREMIO_SERVER = "http://127.0.0.1:11470";
const CINEMETA_TRANSPORT = "https://v3-cinemeta.strem.io/manifest.json";
const OPENSUBTITLES_V3_TRANSPORT = "https://opensubtitles-v3.strem.io/manifest.json";
const STREMIO_API_BASE = "https://api.strem.io/api";

interface PersistedStremioConfig {
    serverUrl: string;
    authKey?: string | null;
    email?: string | null;
    customAddonUrls: string[];
    cachedAddons: StremioAddonManifest[];
}

function getConfigPath(): string {
    return path.join(getDataDir(), "stremio-config.json");
}

function loadConfig(): PersistedStremioConfig {
    try {
        const p = getConfigPath();
        if (fs.existsSync(p)) {
            const raw = JSON.parse(fs.readFileSync(p, "utf8"));
            return {
                serverUrl: typeof raw.serverUrl === "string" && raw.serverUrl ? raw.serverUrl : DEFAULT_STREMIO_SERVER,
                authKey: typeof raw.authKey === "string" ? raw.authKey : null,
                email: typeof raw.email === "string" ? raw.email : null,
                customAddonUrls: Array.isArray(raw.customAddonUrls) ? raw.customAddonUrls : [],
                cachedAddons: Array.isArray(raw.cachedAddons) ? raw.cachedAddons : []
            };
        }
    } catch {
        // ignore corrupted config
    }
    return {
        serverUrl: DEFAULT_STREMIO_SERVER,
        authKey: null,
        email: null,
        customAddonUrls: [],
        cachedAddons: []
    };
}

function saveConfig(cfg: PersistedStremioConfig) {
    try {
        fs.writeFileSync(getConfigPath(), JSON.stringify(cfg, null, 2), "utf8");
    } catch {
        // ignore write failure
    }
}

let config: PersistedStremioConfig = loadConfig();
let managedStremioProc: ChildProcess | null = null;
let startedByCinemaCord = false;

export function findStremioServiceExecutable(): { cmd: string; args: string[]; cwd?: string; } | null {
    if (process.platform === "win32") {
        const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
        const serviceDir = path.join(local, "Programs", "StremioService");
        const runtimeExe = path.join(serviceDir, "stremio-runtime.exe");
        const serverJs = path.join(serviceDir, "server.js");
        // Prefer headless stremio-runtime.exe server.js (starts cleanly without tray/GUI popups and stops cleanly on close)
        if (fs.existsSync(runtimeExe) && fs.existsSync(serverJs)) {
            return { cmd: runtimeExe, args: [serverJs], cwd: serviceDir };
        }
        const serviceExe = path.join(serviceDir, "stremio-service.exe");
        if (fs.existsSync(serviceExe)) {
            return { cmd: serviceExe, args: [], cwd: serviceDir };
        }
        const stremio4Dir = path.join(local, "Programs", "LNV", "Stremio-4");
        if (fs.existsSync(path.join(stremio4Dir, "stremio-runtime.exe")) && fs.existsSync(path.join(stremio4Dir, "server.js"))) {
            return { cmd: path.join(stremio4Dir, "stremio-runtime.exe"), args: [path.join(stremio4Dir, "server.js")], cwd: stremio4Dir };
        }
    } else if (process.platform === "darwin") {
        const homeApps = path.join(os.homedir(), "Applications");
        const appRoots = [
            "/Applications/Stremio Service.app/Contents/MacOS",
            path.join(homeApps, "Stremio Service.app", "Contents", "MacOS"),
            "/Applications/Stremio.app/Contents/MacOS",
            path.join(homeApps, "Stremio.app", "Contents", "MacOS")
        ];
        for (const macDir of appRoots) {
            const runtimeBin = path.join(macDir, "stremio-runtime");
            const serverJs = path.join(macDir, "server.js");
            if (fs.existsSync(runtimeBin) && fs.existsSync(serverJs)) {
                return { cmd: runtimeBin, args: [serverJs], cwd: macDir };
            }
            const serviceBin = path.join(macDir, "stremio-service");
            if (fs.existsSync(serviceBin)) {
                return { cmd: serviceBin, args: [], cwd: macDir };
            }
        }
    } else {
        for (const c of ["/usr/bin/stremio-service", "/usr/local/bin/stremio-service"]) {
            if (fs.existsSync(c)) return { cmd: c, args: [] };
        }
    }
    return null;
}

export async function isStremioServerReachable(): Promise<boolean> {
    try {
        await fetchJson(`${getStremioServerUrl()}/settings`, undefined, 1800);
        return true;
    } catch {
        return false;
    }
}

export async function startStremioService(): Promise<{ ok: boolean; alreadyRunning?: boolean; managed?: boolean; error?: string; }> {
    if (await isStremioServerReachable()) {
        return { ok: true, alreadyRunning: true, managed: startedByCinemaCord };
    }

    const bin = findStremioServiceExecutable();
    if (!bin) {
        return { ok: false, error: "No se encontró Stremio Service instalado en este equipo." };
    }

    try {
        const proc = spawn(bin.cmd, bin.args, {
            cwd: bin.cwd,
            stdio: "ignore",
            windowsHide: true
        });
        managedStremioProc = proc;
        startedByCinemaCord = true;
        proc.on("exit", () => {
            if (managedStremioProc === proc) {
                managedStremioProc = null;
                startedByCinemaCord = false;
            }
        });

        const deadline = Date.now() + 12_000;
        while (Date.now() < deadline) {
            if (await isStremioServerReachable()) {
                return { ok: true, alreadyRunning: false, managed: true };
            }
            await new Promise(r => setTimeout(r, 350));
        }
        return { ok: false, error: "Stremio Service arrancó pero aún no responde en 127.0.0.1:11470." };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export function stopStremioServiceIfOwned(): { stopped: boolean; } {
    if (managedStremioProc && startedByCinemaCord) {
        try { managedStremioProc.kill(); } catch { /* ignore */ }
        managedStremioProc = null;
        startedByCinemaCord = false;
        return { stopped: true };
    }
    return { stopped: false };
}

export async function destroyStremioTorrent(infoHash?: string): Promise<void> {
    const hash = String(infoHash || "").trim().toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(hash)) return;
    try {
        const base = getStremioServerUrl().replace(/\/+$/, "");
        await fetch(`${base}/${hash}/destroy`, {
            method: "GET",
            signal: AbortSignal.timeout(2500)
        });
    } catch {
        // Stremio Service may already be stopped or torrent already removed
    }
}

/**
 * Resets a stalled/deadlocked Stremio torrent engine instance (e.g. when cacheSize=0 circular RAM buffer wedges)
 * by destroying and immediately re-creating the torrent with trackers so active selections start clean.
 */
export async function resetStremioTorrent(sourceUrl: string, trackers?: string[]): Promise<boolean> {
    const m = sourceUrl.match(/^(https?:\/\/(?:127\.0\.0\.1|localhost):11470)\/([a-f0-9]{40})\/\d+/i);
    if (!m) return false;
    const base = m[1].replace(/\/+$/, "");
    const hash = m[2].toLowerCase();
    try {
        await fetch(`${base}/${hash}/destroy`, {
            method: "GET",
            signal: AbortSignal.timeout(3000)
        }).catch(() => {});
        await new Promise(r => setTimeout(r, 350));
        const trList = (trackers && trackers.length > 0 ? trackers : DEFAULT_PUBLIC_TRACKERS)
            .map(t => t.replace(/^tracker:/i, "").trim())
            .filter(Boolean);
        await fetch(`${base}/${hash}/create`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                torrent: {
                    infoHash: hash,
                    announce: trList.length > 0 ? trList : DEFAULT_PUBLIC_TRACKERS
                }
            }),
            signal: AbortSignal.timeout(4500)
        }).catch(() => {});
        return true;
    } catch {
        return false;
    }
}

export async function getStremioServiceInstallGuide(): Promise<{
    installed: boolean;
    running: boolean;
    platform: string;
    shellLabel: string;
    command: string;
    releasesUrl: string;
}> {
    const installed = Boolean(findStremioServiceExecutable());
    const running = await isStremioServerReachable();
    const releasesUrl = "https://github.com/Stremio/stremio-service/releases/latest";

    if (process.platform === "win32") {
        return {
            installed,
            running,
            platform: "Windows",
            shellLabel: "PowerShell",
            command: `$u=(irm https://api.github.com/repos/Stremio/stremio-service/releases/latest).assets|?{$_.name -like '*.exe'}|select -First 1 -Expand browser_download_url; iwr $u -OutFile "$env:TEMP\\StremioServiceSetup.exe"; Start-Process "$env:TEMP\\StremioServiceSetup.exe"`,
            releasesUrl
        };
    }

    if (process.platform === "darwin") {
        return {
            installed,
            running,
            platform: "macOS",
            shellLabel: "Terminal",
            command: `URL=$(curl -fsSL https://api.github.com/repos/Stremio/stremio-service/releases/latest | grep -oE 'https://[^"]+\\.dmg' | head -n 1) && curl -fL "$URL" -o /tmp/StremioService.dmg && open /tmp/StremioService.dmg`,
            releasesUrl
        };
    }

    return {
        installed,
        running,
        platform: "Linux",
        shellLabel: "Terminal",
        command: `URL=$(curl -fsSL https://api.github.com/repos/Stremio/stremio-service/releases/latest | grep -oE 'https://[^"]+\\.(deb|flatpak)' | head -n 1) && curl -fL "$URL" -o /tmp/stremio-service-pkg && echo "Descargado en /tmp/stremio-service-pkg ($URL)"`,
        releasesUrl
    };
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 10_000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            ...init,
            signal: controller.signal,
            headers: {
                "User-Agent": "CinemaCord/0.1",
                "Accept": "application/json",
                ...(init?.headers || {})
            }
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status} fetching ${url}`);
        }
        return await res.json() as T;
    } finally {
        clearTimeout(timer);
    }
}

function normalizeAddonBaseUrl(transportUrl: string): string {
    return transportUrl.replace(/\/manifest\.json\/?$/i, "").replace(/\/+$/, "");
}

function addonSupportsResource(addon: StremioAddonManifest, resourceName: string, type: string, id?: string): boolean {
    if (!Array.isArray(addon.resources)) return false;
    for (const r of addon.resources) {
        if (typeof r === "string") {
            if (r === resourceName && (!addon.types || addon.types.includes(type))) {
                return true;
            }
        } else if (r && r.name === resourceName) {
            const typesOk = !r.types || r.types.includes(type);
            const prefixOk = !id || !r.idPrefixes || r.idPrefixes.some(p => id.startsWith(p));
            if (typesOk && prefixOk) return true;
        }
    }
    return false;
}

export function getStremioServerUrl(): string {
    return config.serverUrl || DEFAULT_STREMIO_SERVER;
}

export function setStremioServerUrl(url: string) {
    config.serverUrl = (url || DEFAULT_STREMIO_SERVER).replace(/\/+$/, "");
    saveConfig(config);
}

export async function getStremioStatus(): Promise<StremioServerStatus> {
    const baseUrl = getStremioServerUrl();
    let running = false;
    let version: string | undefined;
    try {
        const data = await fetchJson<{ values?: { serverVersion?: string; }; serverVersion?: string; }>(
            `${baseUrl}/settings`,
            undefined,
            2500
        );
        running = true;
        version = data?.values?.serverVersion || data?.serverVersion;
    } catch {
        running = false;
    }
    const addons = await getInstalledAddons();
    return {
        running,
        baseUrl,
        version,
        addonsCount: addons.length,
        loggedInEmail: config.email || null
    };
}

export async function loginStremioAccount(email: string, password: string): Promise<{ ok: boolean; email?: string; addonsCount?: number; error?: string; }> {
    try {
        const res = await fetchJson<{ result?: { authKey?: string; user?: { email?: string; }; }; error?: { message?: string; }; }>(
            `${STREMIO_API_BASE}/login`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type: "Login",
                    email: email.trim(),
                    password,
                    facebook: false
                })
            },
            12_000
        );
        if (res.error || !res.result?.authKey) {
            return { ok: false, error: res.error?.message || "Credenciales de Stremio inválidas" };
        }
        config.authKey = res.result.authKey;
        config.email = res.result.user?.email || email.trim();
        await syncAddonsFromStremioAccount();
        saveConfig(config);
        return { ok: true, email: config.email || undefined, addonsCount: config.cachedAddons.length };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export function logoutStremioAccount() {
    config.authKey = null;
    config.email = null;
    config.cachedAddons = [];
    saveConfig(config);
}

export async function syncAddonsFromStremioAccount(): Promise<StremioAddonManifest[]> {
    if (!config.authKey) return config.cachedAddons;
    try {
        const res = await fetchJson<{
            result?: {
                addons?: Array<{ transportUrl?: string; manifest?: StremioAddonManifest; }>;
            };
        }>(
            `${STREMIO_API_BASE}/addonCollectionGet`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type: "AddonCollectionGet",
                    authKey: config.authKey,
                    update: true
                })
            },
            12_000
        );
        const list: StremioAddonManifest[] = [];
        for (const entry of res.result?.addons || []) {
            if (entry?.transportUrl && entry?.manifest) {
                list.push({
                    ...entry.manifest,
                    transportUrl: entry.transportUrl
                });
            }
        }
        if (list.length > 0) {
            config.cachedAddons = list;
            saveConfig(config);
        }
    } catch {
        // Keep existing cached addons on network error
    }
    return config.cachedAddons;
}

export async function addCustomAddonUrl(manifestUrl: string): Promise<{ ok: boolean; manifest?: StremioAddonManifest; error?: string; }> {
    const clean = manifestUrl.trim().replace(/^stremio:\/\//i, "https://");
    const finalUrl = clean.endsWith("/manifest.json") ? clean : `${clean.replace(/\/+$/, "")}/manifest.json`;
    try {
        const manifest = await fetchJson<StremioAddonManifest>(finalUrl, undefined, 10_000);
        if (!manifest || !manifest.id || !manifest.name) {
            return { ok: false, error: "Manifest de Stremio inválido" };
        }
        if (!config.customAddonUrls.includes(finalUrl)) {
            config.customAddonUrls.push(finalUrl);
        }
        const idx = config.cachedAddons.findIndex(a => a.transportUrl === finalUrl || a.id === manifest.id);
        const entry: StremioAddonManifest = { ...manifest, transportUrl: finalUrl };
        if (idx >= 0) config.cachedAddons[idx] = entry;
        else config.cachedAddons.push(entry);
        saveConfig(config);
        return { ok: true, manifest: entry };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

export function removeCustomAddonUrl(transportUrl: string) {
    config.customAddonUrls = config.customAddonUrls.filter(u => u !== transportUrl);
    config.cachedAddons = config.cachedAddons.filter(a => a.transportUrl !== transportUrl);
    saveConfig(config);
}

const builtinManifestCache = new Map<string, StremioAddonManifest>();

async function ensureBuiltinManifest(url: string): Promise<StremioAddonManifest | null> {
    const cached = builtinManifestCache.get(url);
    if (cached) return cached;
    try {
        const m = await fetchJson<StremioAddonManifest>(url, undefined, 8000);
        const full: StremioAddonManifest = { ...m, transportUrl: url };
        builtinManifestCache.set(url, full);
        return full;
    } catch {
        return null;
    }
}

export async function getInstalledAddons(): Promise<StremioAddonManifest[]> {
    const byUrl = new Map<string, StremioAddonManifest>();
    for (const a of config.cachedAddons) {
        byUrl.set(a.transportUrl, a);
    }
    if (!Array.from(byUrl.values()).some(a => a.id === "com.linvo.cinemeta")) {
        const cinemeta = await ensureBuiltinManifest(CINEMETA_TRANSPORT);
        if (cinemeta) byUrl.set(cinemeta.transportUrl, cinemeta);
    }
    if (!Array.from(byUrl.values()).some(a => /opensubtitles/i.test(a.id))) {
        const subs = await ensureBuiltinManifest(OPENSUBTITLES_V3_TRANSPORT);
        if (subs) byUrl.set(subs.transportUrl, subs);
    }
    return Array.from(byUrl.values());
}

export async function getStremioLibrary(): Promise<StremioCatalogItem[]> {
    if (!config.authKey) return [];
    try {
        const res = await fetchJson<{
            result?: Array<{
                _id?: string;
                name?: string;
                type?: string;
                poster?: string;
                year?: string;
                removed?: boolean;
                temp?: boolean;
                _mtime?: string;
                state?: { lastWatched?: string; timeOffset?: number; duration?: number; };
            }>;
        }>(
            `${STREMIO_API_BASE}/datastoreGet`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    authKey: config.authKey,
                    collection: "libraryItem",
                    all: true
                })
            },
            12_000
        );
        const raw = Array.isArray(res.result) ? res.result : [];
        return raw
            .filter(item => item && !item.removed && (item.type === "movie" || item.type === "series") && item._id)
            .sort((a, b) => {
                const ta = Date.parse(a.state?.lastWatched || a._mtime || "") || 0;
                const tb = Date.parse(b.state?.lastWatched || b._mtime || "") || 0;
                return tb - ta;
            })
            .slice(0, 60)
            .map(item => ({
                id: String(item._id),
                type: item.type as MediaType,
                name: String(item.name || "Sin título"),
                poster: item.poster || `https://images.metahub.space/poster/medium/${encodeURIComponent(String(item._id))}/img`,
                releaseInfo: item.year ? String(item.year) : undefined
            }));
    } catch {
        return [];
    }
}

export async function browseCatalog(type: MediaType, query?: string, catalogId = "top", genre?: string): Promise<StremioCatalogItem[]> {
    const base = normalizeAddonBaseUrl(CINEMETA_TRANSPORT);
    const trimmed = (query || "").trim();
    let url: string;
    if (trimmed) {
        url = `${base}/catalog/${type}/top/search=${encodeURIComponent(trimmed)}.json`;
    } else if (genre && genre !== "all") {
        url = `${base}/catalog/${type}/${encodeURIComponent(catalogId)}/genre=${encodeURIComponent(genre)}.json`;
    } else {
        url = `${base}/catalog/${type}/${encodeURIComponent(catalogId)}.json`;
    }

    const data = await fetchJson<{ metas?: Array<Record<string, unknown>>; }>(url, undefined, 10_000);
    const metas = Array.isArray(data.metas) ? data.metas : [];
    return metas.slice(0, 48).map(m => {
        const id = String(m.imdb_id || m.id || "");
        return {
            id,
            type,
            name: String(m.name || "Sin título"),
            poster: typeof m.poster === "string" && m.poster
                ? m.poster
                : (id ? `https://images.metahub.space/poster/medium/${encodeURIComponent(id)}/img` : undefined),
            background: typeof m.background === "string" ? m.background : (id ? `https://images.metahub.space/background/medium/${encodeURIComponent(id)}/img` : undefined),
            logo: typeof m.logo === "string" ? m.logo : (id ? `https://images.metahub.space/logo/medium/${encodeURIComponent(id)}/img` : undefined),
            releaseInfo: typeof m.releaseInfo === "string" ? m.releaseInfo : (typeof m.year === "string" || typeof m.year === "number" ? String(m.year) : undefined),
            imdbRating: typeof m.imdbRating === "string" ? m.imdbRating : undefined,
            genres: Array.isArray(m.genres) ? m.genres.map(String) : undefined,
            description: typeof m.description === "string" ? m.description : undefined
        };
    }).filter(item => Boolean(item.id));
}

export async function getMetaDetail(type: MediaType, id: string): Promise<StremioMetaDetail | null> {
    const base = normalizeAddonBaseUrl(CINEMETA_TRANSPORT);
    const data = await fetchJson<{ meta?: Record<string, unknown>; }>(
        `${base}/meta/${type}/${encodeURIComponent(id)}.json`,
        undefined,
        10_000
    );
    const m = data.meta;
    if (!m) return null;
    const rawVideos = Array.isArray(m.videos) ? m.videos as Array<Record<string, unknown>> : [];
    return {
        id: String(m.imdb_id || m.id || id),
        type,
        name: String(m.name || "Sin título"),
        poster: typeof m.poster === "string" ? m.poster : undefined,
        background: typeof m.background === "string" ? m.background : undefined,
        logo: typeof m.logo === "string" ? m.logo : undefined,
        releaseInfo: typeof m.releaseInfo === "string" ? m.releaseInfo : undefined,
        imdbRating: typeof m.imdbRating === "string" ? m.imdbRating : undefined,
        genres: Array.isArray(m.genres) ? m.genres.map(String) : undefined,
        description: typeof m.description === "string" ? m.description : undefined,
        runtime: typeof m.runtime === "string" ? m.runtime : undefined,
        cast: Array.isArray(m.cast) ? m.cast.map(String) : undefined,
        director: Array.isArray(m.director) ? m.director.map(String) : undefined,
        videos: rawVideos.map(v => ({
            id: String(v.id || ""),
            title: String(v.title || v.name || `Episodio ${v.episode ?? ""}`),
            season: typeof v.season === "number" ? v.season : Number(v.season || 0),
            episode: typeof v.episode === "number" ? v.episode : Number(v.episode || 0),
            released: typeof v.released === "string" ? v.released : undefined,
            thumbnail: typeof v.thumbnail === "string" ? v.thumbnail : undefined,
            overview: typeof v.overview === "string" ? v.overview : undefined
        })).filter(v => Boolean(v.id))
    };
}

export async function getStreamsForMedia(type: MediaType, id: string): Promise<StremioStreamItem[]> {
    const addons = await getInstalledAddons();
    const streamAddons = addons.filter(a => addonSupportsResource(a, "stream", type, id));
    const results: StremioStreamItem[] = [];

    await Promise.allSettled(streamAddons.map(async addon => {
        const base = normalizeAddonBaseUrl(addon.transportUrl);
        const url = `${base}/stream/${type}/${encodeURIComponent(id)}.json`;
        try {
            const data = await fetchJson<{ streams?: StremioStreamItem[]; }>(url, undefined, 12_000);
            for (const s of data.streams || []) {
                if (!s.url && !s.infoHash) continue;
                results.push({
                    ...s,
                    addonName: addon.name
                });
            }
        } catch {
            // Skip slow/offline addon without failing the rest
        }
    }));

    return results;
}

export interface MediaHashMetadata {
    videoHash?: string;
    videoSize?: number;
    filename?: string;
    trackers?: string[];
}

function hashBuffersOpenSubtitles(videoSize: number, headBuf: Buffer, tailBuf: Buffer): string {
    let sum = BigInt(videoSize);
    for (const buf of [headBuf, tailBuf]) {
        for (let i = 0; i + 8 <= buf.length; i += 8) {
            sum = (sum + buf.readBigUInt64LE(i)) & 0xFFFFFFFFFFFFFFFFn;
        }
    }
    return sum.toString(16).padStart(16, "0");
}

/**
 * Computes the standard 64-bit OpenSubtitles file hash (first 64KB + last 64KB + size)
 * for both Stremio/HTTP URLs and local video files on disk.
 */
export async function computeOpenSubtitlesHash(sourceUrl: string): Promise<MediaHashMetadata> {
    if (!sourceUrl) return {};
    if (!/^https?:\/\//i.test(sourceUrl)) {
        try {
            if (!fs.existsSync(sourceUrl)) return {};
            const st = await fs.promises.stat(sourceUrl);
            const filename = path.basename(sourceUrl);
            if (!st.isFile() || st.size < 131072) {
                return { videoSize: st.size, filename };
            }
            const fh = await fs.promises.open(sourceUrl, "r");
            try {
                const headBuf = Buffer.allocUnsafe(65536);
                const tailBuf = Buffer.allocUnsafe(65536);
                await fh.read(headBuf, 0, 65536, 0);
                await fh.read(tailBuf, 0, 65536, st.size - 65536);
                return {
                    videoHash: hashBuffersOpenSubtitles(st.size, headBuf, tailBuf),
                    videoSize: st.size,
                    filename
                };
            } finally {
                await fh.close();
            }
        } catch {
            return {};
        }
    }

    let videoSize: number | undefined;
    let filename: string | undefined;
    let trackers: string[] | undefined;

    if (/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/[a-f0-9]{40}\/\d+(?:\/|$)/i.test(sourceUrl)) {
        try {
            const cleanUrl = sourceUrl.replace(/\/+$/, "");
            const statsRes = await fetch(`${cleanUrl}/stats.json`, { signal: AbortSignal.timeout(1800) });
            if (statsRes.ok) {
                const stats = await statsRes.json() as {
                    streamName?: string;
                    streamLen?: number;
                    opts?: { peerSearch?: { sources?: string[]; }; };
                };
                if (typeof stats.streamName === "string" && stats.streamName.trim()) {
                    filename = stats.streamName.trim();
                }
                if (typeof stats.streamLen === "number" && stats.streamLen > 0) {
                    videoSize = stats.streamLen;
                }
                const rawSources = stats.opts?.peerSearch?.sources;
                if (Array.isArray(rawSources)) {
                    const tr = rawSources
                        .filter(s => typeof s === "string" && /^tracker:/i.test(s))
                        .map(s => s.replace(/^tracker:/i, "").trim());
                    if (tr.length) trackers = tr;
                }
            }
        } catch {
            // fallback to HEAD below
        }
    }

    if (!videoSize) {
        try {
            const headRes = await fetch(sourceUrl, { method: "HEAD", signal: AbortSignal.timeout(2500) });
            const len = Number(headRes.headers.get("content-length") || 0);
            if (Number.isFinite(len) && len > 0) videoSize = len;
            const disp = headRes.headers.get("content-disposition") || "";
            const m = disp.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
            if (!filename && m?.[1]) {
                try { filename = decodeURIComponent(m[1].trim()); } catch { filename = m[1].trim(); }
            }
        } catch {
            // ignore HEAD failure
        }
    }

    if (!filename) {
        try {
            const u = new URL(sourceUrl);
            const seg = decodeURIComponent(u.pathname.split("/").pop() || "");
            if (/\.(mkv|mp4|avi|mov|webm)$/i.test(seg)) filename = seg;
        } catch {
            // ignore
        }
    }

    if (!videoSize || videoSize < 131072) {
        return { videoSize, filename, trackers };
    }

    try {
        const [rHead, rTail] = await Promise.all([
            fetch(sourceUrl, { headers: { Range: "bytes=0-65535" }, signal: AbortSignal.timeout(3500) }),
            fetch(sourceUrl, { headers: { Range: `bytes=${videoSize - 65536}-${videoSize - 1}` }, signal: AbortSignal.timeout(3500) })
        ]);
        if (!rHead.ok || !rTail.ok) return { videoSize, filename, trackers };
        const [ab1, ab2] = await Promise.all([rHead.arrayBuffer(), rTail.arrayBuffer()]);
        const b1 = Buffer.from(ab1);
        const b2 = Buffer.from(ab2);
        if (b1.length < 65536 || b2.length < 65536) return { videoSize, filename, trackers };
        return { videoHash: hashBuffersOpenSubtitles(videoSize, b1, b2), videoSize, filename, trackers };
    } catch {
        return { videoSize, filename, trackers };
    }
}

export async function getSubtitlesForMedia(
    type: MediaType,
    id: string,
    opts?: { sourceUrl?: string; filename?: string; fallbackId?: string; videoSize?: number; videoHash?: string; }
): Promise<{ subtitles: StremioSubtitleItem[]; meta: MediaHashMetadata; }> {
    const addons = await getInstalledAddons();
    const subAddons = addons.filter(a => addonSupportsResource(a, "subtitles", type, id));

    let hashMeta: MediaHashMetadata = {
        videoHash: opts?.videoHash,
        videoSize: opts?.videoSize,
        filename: opts?.filename
    };
    if ((!hashMeta.videoHash || !hashMeta.videoSize) && opts?.sourceUrl) {
        const computed = await computeOpenSubtitlesHash(opts.sourceUrl);
        hashMeta = {
            videoHash: hashMeta.videoHash || computed.videoHash,
            videoSize: hashMeta.videoSize || computed.videoSize,
            filename: hashMeta.filename || computed.filename
        };
    }

    const extraParts: string[] = [];
    if (hashMeta.videoSize) extraParts.push(`videoSize=${hashMeta.videoSize}`);
    if (hashMeta.videoHash) extraParts.push(`videoHash=${hashMeta.videoHash}`);
    if (hashMeta.filename) extraParts.push(`filename=${encodeURIComponent(hashMeta.filename)}`);
    // Stremio protocol keeps '=' and '&' unescaped in the extraArgs path segment
    const extraPath = extraParts.length > 0 ? extraParts.join("&") : "";

    const out: StremioSubtitleItem[] = [];
    const seen = new Set<string>();

    await Promise.allSettled(subAddons.map(async addon => {
        const base = normalizeAddonBaseUrl(addon.transportUrl);
        const encId = encodeURIComponent(id);
        const candidateUrls = extraPath
            ? [`${base}/subtitles/${type}/${encId}/${extraPath}.json`, `${base}/subtitles/${type}/${encId}.json`]
            : [`${base}/subtitles/${type}/${encId}.json`];

        for (const url of candidateUrls) {
            try {
                const data = await fetchJson<{
                    subtitles?: Array<{
                        id?: string;
                        url?: string;
                        lang?: string;
                        subtitleFileName?: string;
                        SubFileName?: string;
                        movieReleaseName?: string;
                        title?: string;
                    }>;
                }>(url, undefined, 4_500);
                const items = Array.isArray(data.subtitles) ? data.subtitles : [];
                if (!items.length) continue;

                for (const sub of items) {
                    if (!sub.url || seen.has(sub.url)) continue;
                    seen.add(sub.url);
                    const lang = (sub.lang || "und").toLowerCase();
                    const releaseLabel = String(
                        sub.subtitleFileName || sub.SubFileName || sub.movieReleaseName || sub.title || ""
                    ).trim();
                    out.push({
                        id: sub.id || `${addon.id}_${out.length}`,
                        url: sub.url,
                        lang,
                        label: releaseLabel || `${resolveLanguageName(lang)} · ${addon.name}`,
                        addonName: addon.name
                    });
                }
                break;
            } catch {
                // Skip timeout/404 variant or offline subtitle addon without blocking the rest
            }
        }
    }));

    return { subtitles: out, meta: hashMeta };
}

const DEFAULT_PUBLIC_TRACKERS = [
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.moeking.me:6969/announce",
    "udp://explodie.org:6969/announce"
];

export function buildMagnetUri(infoHash: string, displayName?: string, trackers?: string[]): string {
    const hash = infoHash.trim().toLowerCase();
    const parts = [`xt=urn:btih:${hash}`];
    if (displayName && displayName.trim()) {
        parts.push(`dn=${encodeURIComponent(displayName.trim())}`);
    }
    const trList = (trackers && trackers.length > 0 ? trackers : DEFAULT_PUBLIC_TRACKERS).slice(0, 12);
    for (const tr of trList) {
        const clean = tr.replace(/^tracker:/i, "").trim();
        if (/^(udp|http|https|wss):\/\//i.test(clean)) {
            parts.push(`tr=${encodeURIComponent(clean)}`);
        }
    }
    return `magnet:?${parts.join("&")}`;
}

/**
 * Resolves a StremioStreamItem into a playable HTTP URL for the host's single FFmpeg pipeline.
 * - Direct HTTP(S) streams (Debrid, HTTP addons) -> used directly.
 * - BitTorrent streams (infoHash + fileIdx) -> registered via Stremio local engine at 127.0.0.1:11470.
 */
export async function resolveStreamPlaybackUrl(stream: StremioStreamItem): Promise<string> {
    if (stream.url && (/^https?:\/\//i.test(stream.url) || fs.existsSync(stream.url))) {
        return stream.url;
    }
    if (!stream.infoHash) {
        throw new Error("El stream seleccionado no contiene URL ni infoHash.");
    }

    const baseUrl = getStremioServerUrl();
    const hash = stream.infoHash.toLowerCase();
    const fileIdx = typeof stream.fileIdx === "number" ? stream.fileIdx : 0;

    // Ensure Stremio Service is running before attempting to register/stream the torrent.
    // Prevents opaque "TypeError: fetch failed" errors when 127.0.0.1:11470 is not listening.
    if (!(await isStremioServerReachable())) {
        const started = await startStremioService();
        if (!started.ok) {
            throw new Error(
                `Stremio Service no está disponible en ${baseUrl}: ${started.error || "no responde"}. ` +
                "Instala o abre Stremio / Stremio Service y vuelve a intentarlo."
            );
        }
    }

    // Register torrent with local Stremio streaming server with trackers + public DHT fallback
    const explicitTrackers = (stream.sources || [])
        .filter(s => typeof s === "string" && s.startsWith("tracker:"))
        .map(s => s.slice("tracker:".length));
    const trackers = explicitTrackers.length > 0 ? explicitTrackers : DEFAULT_PUBLIC_TRACKERS;

    try {
        await fetch(`${baseUrl}/${hash}/create`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                torrent: {
                    infoHash: hash,
                    announce: trackers
                }
            }),
            signal: AbortSignal.timeout(4000)
        });
    } catch {
        // Stremio server also auto-creates on GET /{hash}/{fileIdx}
    }

    return `${baseUrl}/${hash}/${fileIdx}`;
}

/**
 * Pre-warms initial torrent header bytes via StremioService so ffprobe/FFmpeg never hang on cold piece 0.
 */
export async function warmTorrentStream(
    sourceUrl: string,
    signal?: AbortSignal,
    minBytes = 768 * 1024,
    timeoutMs = 20_000
): Promise<void> {
    if (!/^https?:\/\/(?:127\.0\.0\.1|localhost):11470\/[a-f0-9]{40}\/\d+/i.test(sourceUrl)) {
        return;
    }

    const ac = new AbortController();
    const onParentAbort = () => ac.abort(signal?.reason);
    if (signal) {
        if (signal.aborted) throw new Error("__CINEMACORD_CANCELLED__");
        signal.addEventListener("abort", onParentAbort, { once: true });
    }
    const timer = setTimeout(() => ac.abort(new Error("TORRENT_WARM_TIMEOUT")), timeoutMs);

    try {
        const res = await fetch(sourceUrl, {
            method: "GET",
            headers: { Range: "bytes=0-1572863" },
            signal: ac.signal
        });
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        let received = 0;
        while (received < minBytes) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value?.byteLength || 0;
        }
        try { await reader.cancel(); } catch {}
    } catch (err) {
        if (signal?.aborted) {
            throw new Error("__CINEMACORD_CANCELLED__");
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (ac.signal.reason instanceof Error && ac.signal.reason.message === "TORRENT_WARM_TIMEOUT") {
            throw new Error("El torrent no recibió datos en 20 s (sin seeds suficientes). Prueba otro stream o pulsa Cancelar.");
        }
        if (msg.includes("abort")) return;
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onParentAbort);
    }
}

export async function fetchExternalSubtitleAsVtt(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { "User-Agent": "CinemaCord/0.1" }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        return srtToVtt(text);
    } finally {
        clearTimeout(timer);
    }
}
