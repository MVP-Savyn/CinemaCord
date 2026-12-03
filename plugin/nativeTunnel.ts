import { ChildProcess, execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { CspPolicies, ImageAndMediaSrc } from "@main/csp";

import { downloadWithRedirects, getDataDir } from "./nativeUtils";
import type { CloudflareAuthState, TunnelState } from "./types";

const QUICK_TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i;
const LOGIN_URL_RE = /https:\/\/dash\.cloudflare\.com\/(?:argotunnel|login)[^\s"'<>]*/i;
const NAMED_TUNNEL_READY_RE = /(Registered tunnel connection|Connection [0-9a-f-]+ registered|INF\s+Registered tunnel connection)/i;
const LOGIN_MAX_AGE_MS = 6 * 60_000;

const FrameAndMedia = [...ImageAndMediaSrc, "frame-src", "child-src"];

let currentNamedCspHost: string | null = null;

/**
 * Adds a dynamic CSP entry ONLY for custom named tunnel hostnames.
 * `*.trycloudflare.com` stays permanently registered in `native.ts` so both
 * hosts and viewers can always load quick-tunnel rooms.
 */
function addNamedTunnelCspPolicy(tunnelUrl: string) {
    try {
        if (QUICK_TUNNEL_URL_RE.test(tunnelUrl)) return;
        const parsed = new URL(tunnelUrl);
        const host = `${parsed.protocol}//${parsed.host}`;
        if (currentNamedCspHost && currentNamedCspHost !== host) {
            removeNamedTunnelCspPolicy(currentNamedCspHost);
        }
        CspPolicies[host] = FrameAndMedia;
        currentNamedCspHost = host;
    } catch { /* ignore invalid URLs */ }
}

function removeNamedTunnelCspPolicy(host?: string) {
    const targetHost = host || currentNamedCspHost;
    if (targetHost) {
        delete CspPolicies[targetHost];
        if (currentNamedCspHost === targetHost) {
            currentNamedCspHost = null;
        }
    }
}

let tunnelProc: ChildProcess | null = null;
let tunnelGeneration = 0;
let inFlightTunnelStart: Promise<TunnelState> | null = null;
let tunnelState: TunnelState = {
    running: false,
    publicUrl: null,
    status: "stopped",
    error: null,
    binaryInstalled: false,
    mode: "quick"
};

export function getCloudflaredBinaryPath(): string {
    const exe = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
    return path.join(getDataDir(), "bin", exe);
}

function getCloudflaredDownloadUrl(): string {
    const arch = process.arch === "arm64" ? "arm64" : "amd64";
    if (process.platform === "win32") {
        return `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-${arch}.exe`;
    }
    if (process.platform === "darwin") {
        return `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-${arch}.tgz`;
    }
    return `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
}

function extractTarGz(archivePath: string, destDir: string): Promise<void> {
    return new Promise((resolve, reject) => {
        execFile("tar", ["-xzf", archivePath, "-C", destDir], { windowsHide: true }, err => {
            if (err) reject(err);
            else resolve();
        });
    });
}

export function findCloudflaredBinary(): string | null {
    const localBin = getCloudflaredBinaryPath();
    if (fs.existsSync(localBin)) return localBin;

    // Also reuse DiscordP2P's cloudflared if already installed on the same machine
    const siblingBin = path.join(path.dirname(getDataDir()), "DiscordP2P", "bin", path.basename(localBin));
    if (fs.existsSync(siblingBin)) return siblingBin;

    return null;
}

export async function ensureCloudflaredInstalled(): Promise<string> {
    const existing = findCloudflaredBinary();
    if (existing) {
        tunnelState.binaryInstalled = true;
        return existing;
    }

    const dest = getCloudflaredBinaryPath();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const downloadUrl = getCloudflaredDownloadUrl();

    if (process.platform === "darwin") {
        // Cloudflare publishes macOS builds as a .tgz archive.
        const tgz = `${dest}.tgz`;
        await downloadWithRedirects(downloadUrl, tgz);
        await extractTarGz(tgz, path.dirname(dest));
        try { fs.rmSync(tgz, { force: true }); } catch { /* ignore */ }
        const extracted = path.join(path.dirname(dest), "cloudflared");
        if (extracted !== dest && fs.existsSync(extracted)) {
            try { fs.rmSync(dest, { force: true }); } catch { /* ignore */ }
            fs.renameSync(extracted, dest);
        }
        if (!fs.existsSync(dest)) {
            throw new Error("No se pudo extraer cloudflared del archivo .tgz descargado.");
        }
    } else {
        await downloadWithRedirects(downloadUrl, dest);
    }

    if (process.platform !== "win32") {
        try { fs.chmodSync(dest, 0o755); } catch { /* ignore */ }
    }
    tunnelState.binaryInstalled = true;
    return dest;
}

/* ============================================================================
 * Cloudflare account login (optional, free plan, no credit card)
 * `cloudflared tunnel login` opens the browser and writes ~/.cloudflared/cert.pem
 * when the user authorizes the machine.
 * ==========================================================================*/
let loginProc: ChildProcess | null = null;
let loginUrl: string | null = null;
let loginStartedAtMs = 0;
let loginError: string | null = null;

export function getCloudflareCertPath(): string {
    return path.join(os.homedir(), ".cloudflared", "cert.pem");
}

export function isCloudflareLoggedIn(): boolean {
    try {
        return fs.existsSync(getCloudflareCertPath());
    } catch {
        return false;
    }
}

export async function readCloudflareAuthState(): Promise<CloudflareAuthState> {
    const installed = Boolean(findCloudflaredBinary());
    if (isCloudflareLoggedIn()) {
        loginError = null;
        return {
            installed,
            loggedIn: true,
            certPath: getCloudflareCertPath(),
            pending: false,
            loginUrl: null,
            error: null
        };
    }

    if (loginProc && Date.now() - loginStartedAtMs > LOGIN_MAX_AGE_MS) {
        try { loginProc.kill(); } catch { /* ignore */ }
        loginProc = null;
        loginError = "La autorización de Cloudflare caducó. Inténtalo de nuevo.";
    }

    return {
        installed,
        loggedIn: false,
        certPath: null,
        pending: Boolean(loginProc),
        loginUrl,
        error: loginError
    };
}

export async function startCloudflareLoginFlow(): Promise<{ ok: boolean; loginUrl?: string | null; alreadyLoggedIn?: boolean; error?: string | null; }> {
    if (isCloudflareLoggedIn()) {
        return { ok: true, alreadyLoggedIn: true, loginUrl: null };
    }
    if (loginProc) {
        return { ok: true, loginUrl };
    }

    let binPath: string;
    try {
        binPath = await ensureCloudflaredInstalled();
    } catch (err) {
        loginError = err instanceof Error ? err.message : String(err);
        return { ok: false, error: loginError };
    }

    loginUrl = null;
    loginError = null;
    loginStartedAtMs = Date.now();

    const proc = spawn(binPath, ["tunnel", "login"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
    });
    loginProc = proc;

    return await new Promise(resolve => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve({ ok: true, loginUrl });
        };
        const timeout = setTimeout(finish, 12_000);

        const handleOutput = (chunk: Buffer) => {
            const text = chunk.toString("utf8");
            const match = text.match(LOGIN_URL_RE);
            if (match && !loginUrl) {
                loginUrl = match[0];
                finish();
            }
        };
        proc.stdout?.on("data", handleOutput);
        proc.stderr?.on("data", handleOutput);

        proc.on("error", err => {
            if (loginProc === proc) loginProc = null;
            loginError = err.message;
            if (!settled) {
                settled = true;
                clearTimeout(timeout);
                resolve({ ok: false, error: loginError });
            }
        });

        proc.on("exit", code => {
            if (loginProc === proc) loginProc = null;
            if (isCloudflareLoggedIn()) {
                loginError = null;
            } else if (code && code !== 0) {
                loginError = `cloudflared login finalizó con código ${code}.`;
            }
            finish();
        });
    });
}

/* ============================================================================
 * Tunnel lifecycle (Quick trycloudflare.com + optional Named Cloudflare Tunnel)
 * ==========================================================================*/
interface NamedTunnelConfig {
    name: string;
    hostname: string;
}

let namedTunnelConfig: NamedTunnelConfig | null = null;

function getNamedTunnelConfigPath(): string {
    return path.join(getDataDir(), "cloudflare-tunnel.json");
}

function loadNamedTunnelConfig(): NamedTunnelConfig | null {
    if (namedTunnelConfig) return namedTunnelConfig;
    try {
        const raw = fs.readFileSync(getNamedTunnelConfigPath(), "utf8");
        const parsed = JSON.parse(raw) as Partial<NamedTunnelConfig>;
        const name = String(parsed.name || "").trim();
        const hostname = String(parsed.hostname || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
        if (name && hostname) {
            namedTunnelConfig = { name, hostname };
            return namedTunnelConfig;
        }
    } catch { /* no persisted config */ }
    return null;
}

export function setCloudflareTunnelConfigValues(name: string, hostname: string) {
    const cleanName = String(name || "").trim();
    const cleanHost = String(hostname || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    namedTunnelConfig = cleanName && cleanHost ? { name: cleanName, hostname: cleanHost } : null;
    try {
        const file = getNamedTunnelConfigPath();
        if (namedTunnelConfig) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(namedTunnelConfig, null, 2), "utf8");
        } else {
            fs.rmSync(file, { force: true });
        }
    } catch { /* ignore persistence errors */ }
}

function runCloudflared(binPath: string, args: string[], timeoutMs = 30_000): Promise<{ code: number; stdout: string; stderr: string; }> {
    return new Promise(resolve => {
        execFile(binPath, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) => {
            const code = err
                ? (typeof (err as NodeJS.ErrnoException & { code?: unknown; }).code === "number" ? Number((err as any).code) : 1)
                : 0;
            resolve({ code, stdout: String(stdout || ""), stderr: String(stderr || "") });
        });
    });
}

async function ensureNamedTunnelResources(binPath: string, config: NamedTunnelConfig): Promise<string | null> {
    const list = await runCloudflared(binPath, ["tunnel", "list", "--output", "json"], 25_000);
    let exists = false;
    if (list.code === 0) {
        try {
            const parsed = JSON.parse(list.stdout || "[]");
            if (Array.isArray(parsed)) {
                exists = parsed.some((t: any) => String(t?.name || "") === config.name);
            }
        } catch { /* ignore parse errors and let `create` decide */ }
    }

    if (!exists) {
        const created = await runCloudflared(binPath, ["tunnel", "create", config.name], 30_000);
        const createdText = `${created.stderr}\n${created.stdout}`;
        if (created.code !== 0 && !/already exists/i.test(createdText)) {
            return created.stderr.trim() || created.stdout.trim() || `No se pudo crear el túnel "${config.name}" en Cloudflare.`;
        }
    }

    let routed = await runCloudflared(
        binPath,
        ["tunnel", "route", "dns", "--overwrite-dns", config.name, config.hostname],
        30_000
    );
    if (routed.code !== 0 && /unknown flag|flag provided but not defined|incorrect usage/i.test(`${routed.stderr}${routed.stdout}`)) {
        routed = await runCloudflared(binPath, ["tunnel", "route", "dns", config.name, config.hostname], 30_000);
    }
    if (routed.code !== 0) {
        const routedText = `${routed.stderr}\n${routed.stdout}`;
        if (!/already configured|already exists|record with this name/i.test(routedText)) {
            return routedText.trim()
                || `No se pudo crear el DNS ${config.hostname}. Asegúrate de que el dominio está añadido a tu cuenta gratuita de Cloudflare.`;
        }
    }
    return null;
}

export function getTunnelState(): TunnelState {
    tunnelState.binaryInstalled = Boolean(findCloudflaredBinary());
    return { ...tunnelState };
}

interface SpawnTunnelResult {
    publicUrl: string | null;
    ready: boolean;
    error?: string | null;
}

function spawnTunnel(
    binPath: string,
    args: string[],
    myGen: number,
    matchPublicUrl: (text: string) => string | null,
    onUrlFound: (url: string) => void,
    readyRe?: RegExp,
    timeoutMs = 25_000
): Promise<SpawnTunnelResult> {
    return new Promise(resolve => {
        if (myGen !== tunnelGeneration) {
            resolve({ publicUrl: null, ready: false, error: "Túnel reemplazado antes de iniciar." });
            return;
        }
        const proc = spawn(binPath, args, {
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true
        });
        tunnelProc = proc;

        let settled = false;
        let foundUrl: string | null = null;
        let stderrTail = "";
        let readyTimer: NodeJS.Timeout | null = null;
        const finish = (result: SpawnTunnelResult) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (readyTimer) clearTimeout(readyTimer);
            resolve(result);
        };

        const timeout = setTimeout(() => {
            if (myGen !== tunnelGeneration) {
                finish({ publicUrl: null, ready: false, error: "Túnel cancelado." });
                return;
            }
            finish({
                publicUrl: readyRe ? null : (foundUrl || tunnelState.publicUrl),
                ready: !readyRe && Boolean(foundUrl || tunnelState.publicUrl),
                error: "Timeout esperando la URL pública de Cloudflare Tunnel."
            });
        }, timeoutMs);

        const handleOutput = (chunk: Buffer) => {
            if (myGen !== tunnelGeneration) return;
            const text = chunk.toString("utf8");
            stderrTail = `${stderrTail}${text}`.slice(-4000);

            if (!foundUrl) {
                const matchedUrl = matchPublicUrl(text);
                if (matchedUrl) {
                    foundUrl = matchedUrl;
                    onUrlFound(matchedUrl);
                    if (!readyRe) {
                        if (readyTimer) clearTimeout(readyTimer);
                        readyTimer = setTimeout(() => {
                            if (myGen !== tunnelGeneration) {
                                finish({ publicUrl: null, ready: false, error: "Túnel cancelado." });
                                return;
                            }
                            finish({ publicUrl: foundUrl, ready: true });
                        }, 150);
                    }
                }
            }

            if (readyRe && readyRe.test(text) && (foundUrl || tunnelState.publicUrl)) {
                if (readyTimer) clearTimeout(readyTimer);
                readyTimer = setTimeout(() => {
                    if (myGen !== tunnelGeneration) {
                        finish({ publicUrl: null, ready: false, error: "Túnel cancelado." });
                        return;
                    }
                    finish({ publicUrl: foundUrl || tunnelState.publicUrl, ready: true });
                }, 250);
            }
        };

        proc.stdout?.on("data", handleOutput);
        proc.stderr?.on("data", handleOutput);

        proc.on("error", err => {
            if (tunnelProc === proc) tunnelProc = null;
            finish({ publicUrl: null, ready: false, error: err.message });
        });

        proc.on("exit", code => {
            const isCurrent = tunnelProc === proc && myGen === tunnelGeneration;
            if (tunnelProc === proc) tunnelProc = null;
            if (!settled) {
                if (isCurrent && foundUrl && !readyRe) {
                    finish({ publicUrl: foundUrl, ready: true });
                } else {
                    const tail = stderrTail.trim().split(/\r?\n/).slice(-3).join(" ").slice(0, 300);
                    finish({
                        publicUrl: null,
                        ready: false,
                        error: `cloudflared finalizó inesperadamente (código ${code ?? "?"})${tail ? `: ${tail}` : ""}`
                    });
                }
            } else if (isCurrent && tunnelState.running) {
                // Only clear live tunnelState if THIS process is still the active tunnel!
                tunnelState.running = false;
                tunnelState.status = "stopped";
                tunnelState.publicUrl = null;
            }
        });
    });
}

async function startQuickTunnel(localPort: number, binPath: string, myGen: number, priorError?: string | null): Promise<TunnelState> {
    for (let attempt = 0; attempt < 2; attempt++) {
        if (myGen !== tunnelGeneration) return getTunnelState();
        if (attempt > 0) {
            if (tunnelProc) {
                try { tunnelProc.kill(); } catch { /* ignore */ }
                tunnelProc = null;
            }
            await new Promise(r => setTimeout(r, 1500));
            if (myGen !== tunnelGeneration) return getTunnelState();
        }
        tunnelState.mode = "quick";
        const result = await spawnTunnel(
            binPath,
            ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${localPort}`],
            myGen,
            text => text.match(QUICK_TUNNEL_URL_RE)?.[0] || null,
            url => {
                if (myGen !== tunnelGeneration) return;
                tunnelState = {
                    running: true,
                    publicUrl: url,
                    status: "running",
                    error: null,
                    binaryInstalled: true,
                    mode: "quick"
                };
            }
        );

        if (myGen !== tunnelGeneration) return getTunnelState();

        if (result.ready && result.publicUrl) {
            if (priorError) {
                tunnelState.error = priorError;
            }
            return getTunnelState();
        }

        if (attempt === 1) {
            tunnelState = {
                running: false,
                publicUrl: null,
                status: "error",
                error: result.error || priorError || "No se pudo iniciar el túnel rápido de Cloudflare.",
                binaryInstalled: true,
                mode: "quick"
            };
            if (tunnelProc) {
                try { tunnelProc.kill(); } catch { /* ignore */ }
                tunnelProc = null;
            }
            return getTunnelState();
        }
    }
    return getTunnelState();
}

async function startNamedTunnel(localPort: number, binPath: string, config: NamedTunnelConfig, myGen: number): Promise<TunnelState> {
    tunnelState.mode = "named";
    const namedUrl = `https://${config.hostname}`;
    tunnelState.publicUrl = namedUrl;
    addNamedTunnelCspPolicy(namedUrl);

    const prepError = await ensureNamedTunnelResources(binPath, config);
    if (myGen !== tunnelGeneration) return getTunnelState();
    if (prepError) {
        removeNamedTunnelCspPolicy(namedUrl);
        return {
            running: false,
            publicUrl: null,
            status: "error",
            error: prepError,
            binaryInstalled: true,
            mode: "named"
        };
    }

    const result = await spawnTunnel(
        binPath,
        [
            "--no-autoupdate",
            "tunnel",
            "run",
            "--url",
            `http://127.0.0.1:${localPort}`,
            config.name
        ],
        myGen,
        () => null,
        () => { /* fixed hostname */ },
        NAMED_TUNNEL_READY_RE,
        18_000
    );

    if (myGen !== tunnelGeneration) return getTunnelState();

    if (result.ready && tunnelState.publicUrl) {
        tunnelState = {
            running: true,
            publicUrl: namedUrl,
            status: "running",
            error: null,
            binaryInstalled: true,
            mode: "named"
        };
        return getTunnelState();
    }

    removeNamedTunnelCspPolicy(namedUrl);
    return {
        running: false,
        publicUrl: null,
        status: "error",
        error: result.error || `No se pudo conectar el túnel "${config.name}". Comprueba que el túnel y el DNS del dominio estén creados en Cloudflare.`,
        binaryInstalled: true,
        mode: "named"
    };
}

export async function startCloudflareTunnel(localPort: number): Promise<TunnelState> {
    if (tunnelProc && tunnelState.running && tunnelState.publicUrl) {
        return getTunnelState();
    }
    // Single-flight deduplication: if a tunnel startup is already in progress, await it instead of killing it!
    if (inFlightTunnelStart) {
        return inFlightTunnelStart;
    }

    stopCloudflareTunnel();
    const myGen = ++tunnelGeneration;
    tunnelState = {
        running: false,
        publicUrl: null,
        status: "starting",
        error: null,
        binaryInstalled: Boolean(findCloudflaredBinary()),
        mode: "quick"
    };

    const run = (async (): Promise<TunnelState> => {
        try {
            const binPath = await ensureCloudflaredInstalled();
            if (myGen !== tunnelGeneration) return getTunnelState();
            const named = loadNamedTunnelConfig();
            const canUseNamed = Boolean(named && isCloudflareLoggedIn());

            if (named && canUseNamed) {
                const namedState = await startNamedTunnel(localPort, binPath, named, myGen);
                if (myGen !== tunnelGeneration) return getTunnelState();
                if (namedState.running) return namedState;

                const fallbackReason = namedState.error
                    ? `${namedState.error} Se usó el túnel rápido como respaldo.`
                    : "Se usó el túnel rápido como respaldo.";
                if (tunnelProc) {
                    try { tunnelProc.kill(); } catch { /* ignore */ }
                    tunnelProc = null;
                }
                removeNamedTunnelCspPolicy();
                tunnelState = {
                    running: false,
                    publicUrl: null,
                    status: "starting",
                    error: null,
                    binaryInstalled: true,
                    mode: "quick"
                };
                return await startQuickTunnel(localPort, binPath, myGen, fallbackReason);
            }

            return await startQuickTunnel(localPort, binPath, myGen, null);
        } catch (err) {
            if (myGen === tunnelGeneration) {
                tunnelState = {
                    running: false,
                    publicUrl: null,
                    status: "error",
                    error: err instanceof Error ? err.message : String(err),
                    binaryInstalled: Boolean(findCloudflaredBinary()),
                    mode: tunnelState.mode || "quick"
                };
            }
            return getTunnelState();
        } finally {
            if (myGen === tunnelGeneration) {
                inFlightTunnelStart = null;
            }
        }
    })();

    inFlightTunnelStart = run;
    return run;
}

export function stopCloudflareTunnel() {
    tunnelGeneration += 1;
    inFlightTunnelStart = null;
    if (tunnelProc) {
        try { tunnelProc.kill(); } catch { /* ignore */ }
        tunnelProc = null;
    }
    removeNamedTunnelCspPolicy();
    tunnelState = {
        running: false,
        publicUrl: null,
        status: "stopped",
        error: null,
        binaryInstalled: Boolean(findCloudflaredBinary()),
        mode: tunnelState.mode || "quick"
    };
}
