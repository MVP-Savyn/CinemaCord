import { ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { downloadWithRedirects, getDataDir } from "./nativeUtils";
import type { TunnelState } from "./types";

const QUICK_TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i;

let tunnelProc: ChildProcess | null = null;
let tunnelState: TunnelState = {
    running: false,
    publicUrl: null,
    status: "stopped",
    error: null,
    binaryInstalled: false
};

function getCloudflaredBinaryPath(): string {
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
    await downloadWithRedirects(getCloudflaredDownloadUrl(), dest);
    if (process.platform !== "win32") {
        try { fs.chmodSync(dest, 0o755); } catch { /* ignore */ }
    }
    tunnelState.binaryInstalled = true;
    return dest;
}

export function getTunnelState(): TunnelState {
    tunnelState.binaryInstalled = Boolean(findCloudflaredBinary());
    return { ...tunnelState };
}

export async function startCloudflareTunnel(localPort: number): Promise<TunnelState> {
    if (tunnelProc && tunnelState.running && tunnelState.publicUrl) {
        return getTunnelState();
    }

    stopCloudflareTunnel();
    tunnelState = {
        running: false,
        publicUrl: null,
        status: "starting",
        error: null,
        binaryInstalled: Boolean(findCloudflaredBinary())
    };

    const binPath = await ensureCloudflaredInstalled();

    return new Promise<TunnelState>(resolve => {
        const proc = spawn(binPath, [
            "tunnel",
            "--no-autoupdate",
            "--url",
            `http://127.0.0.1:${localPort}`
        ], {
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true
        });
        tunnelProc = proc;

        let settled = false;
        const finish = (state: TunnelState) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve({ ...state });
        };

        const timeout = setTimeout(() => {
            tunnelState = {
                running: false,
                publicUrl: null,
                status: "error",
                error: "Timeout esperando la URL pública de Cloudflare Tunnel.",
                binaryInstalled: true
            };
            stopCloudflareTunnel();
            finish(tunnelState);
        }, 25_000);

        const handleOutput = (chunk: Buffer) => {
            const text = chunk.toString("utf8");
            const match = text.match(QUICK_TUNNEL_URL_RE);
            if (match && !tunnelState.publicUrl) {
                tunnelState = {
                    running: true,
                    publicUrl: match[0],
                    status: "running",
                    error: null,
                    binaryInstalled: true
                };
                finish(tunnelState);
            }
        };

        proc.stdout?.on("data", handleOutput);
        proc.stderr?.on("data", handleOutput);

        proc.on("error", err => {
            tunnelState = {
                running: false,
                publicUrl: null,
                status: "error",
                error: err.message,
                binaryInstalled: Boolean(findCloudflaredBinary())
            };
            finish(tunnelState);
        });

        proc.on("exit", code => {
            if (tunnelProc === proc) {
                tunnelProc = null;
            }
            if (!settled) {
                tunnelState = {
                    running: false,
                    publicUrl: null,
                    status: "error",
                    error: `cloudflared finalizó inesperadamente (código ${code ?? "?"})`,
                    binaryInstalled: Boolean(findCloudflaredBinary())
                };
                finish(tunnelState);
            } else if (tunnelState.running) {
                tunnelState.running = false;
                tunnelState.status = "stopped";
                tunnelState.publicUrl = null;
            }
        });
    });
}

export function stopCloudflareTunnel() {
    if (tunnelProc) {
        try { tunnelProc.kill(); } catch { /* ignore */ }
        tunnelProc = null;
    }
    tunnelState = {
        running: false,
        publicUrl: null,
        status: "stopped",
        error: null,
        binaryInstalled: Boolean(findCloudflaredBinary())
    };
}
