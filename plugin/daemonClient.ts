import { ChildProcess, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export function getDataDir(): string {
    let base: string;
    if (process.platform === "win32") {
        base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    } else if (process.platform === "darwin") {
        base = path.join(os.homedir(), "Library", "Application Support");
    } else {
        base = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    }
    const dir = path.join(base, "CinemaCord");
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
}

export interface DaemonHandle {
    mediaPort: number;
    controlPort: number;
    token: string;
    version: string;
}

let daemonProc: ChildProcess | null = null;
let daemonInfo: DaemonHandle | null = null;
let startInFlight: Promise<DaemonHandle> | null = null;

function appendDaemonLog(msg: string) {
    try {
        const logPath = path.join(getDataDir(), "addon-runtime.log");
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] [daemon] ${msg}\n`, "utf8");
    } catch {}
}

export function findDaemonBinary(): string | null {
    const exe = process.platform === "win32" ? "cinemacord-daemon.exe" : "cinemacord-daemon";
    const dataDir = getDataDir();
    const candidates = [
        path.join(__dirname, "bin", exe),
        path.join(__dirname, exe),
        path.join(dataDir, "addon-dist", "bin", exe),
        path.join(dataDir, "bin", exe),
        path.join(process.cwd(), "release-out", "addon-dist", "bin", exe),
        path.join(process.cwd(), "daemon", "target", "release", exe),
        path.join(process.cwd(), "daemon", "target", "debug", exe)
    ];
    for (const c of candidates) {
        try {
            if (c && fs.existsSync(c) && fs.statSync(c).isFile()) {
                return c;
            }
        } catch {}
    }
    return null;
}

export function getDaemonHandleSync(): DaemonHandle | null {
    if (daemonProc && !daemonProc.killed && daemonProc.exitCode === null && daemonInfo) {
        return daemonInfo;
    }
    return null;
}

export async function ensureDaemonStarted(): Promise<DaemonHandle> {
    const live = getDaemonHandleSync();
    if (live) return live;
    if (startInFlight) return startInFlight;

    startInFlight = (async () => {
        const bin = findDaemonBinary();
        if (!bin) {
            throw new Error(
                "No se encontró el binario nativo cinemacord-daemon. Reinstala CinemaCord o ejecuta 'npm run build:daemon'."
            );
        }

        if (process.platform !== "win32") {
            try { fs.chmodSync(bin, 0o755); } catch {}
        }

        const token = crypto.randomBytes(32).toString("hex");
        const args = [
            "--port", "0",
            "--control-port", "0",
            "--parent-pid", String(process.pid)
        ];

        const proc = spawn(bin, args, {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
            env: {
                ...process.env,
                CINEMACORD_DAEMON_TOKEN: token,
                RUST_LOG: process.env.CINEMACORD_RUST_LOG || "info,librqbit=warn"
            }
        });

        daemonProc = proc;
        const stderrTail: string[] = [];

        proc.stderr?.on("data", (chunk: Buffer) => {
            const text = chunk.toString("utf8").trim();
            if (!text) return;
            for (const line of text.split(/\r?\n/)) {
                const l = line.trim();
                if (!l) continue;
                stderrTail.push(l);
                if (stderrTail.length > 20) stderrTail.shift();
                if (l.includes("ERROR") || l.includes("WARN") || l.includes("Tunnel ready")) {
                    appendDaemonLog(l);
                }
            }
        });

        proc.on("exit", (code, sig) => {
            appendDaemonLog(`exited code=${code} sig=${sig || "none"}`);
            if (daemonProc === proc) {
                daemonProc = null;
                daemonInfo = null;
            }
        });

        const handle = await new Promise<DaemonHandle>((resolve, reject) => {
            let settled = false;
            let stdoutBuf = "";
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                try { proc.kill("SIGKILL"); } catch {}
                reject(new Error(`Timeout arrancando cinemacord-daemon (${stderrTail.slice(-3).join(" | ")})`));
            }, 12_000);

            const finish = (err: Error | null, res?: DaemonHandle) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (err) reject(err);
                else resolve(res!);
            };

            proc.on("error", err => finish(new Error(`No se pudo arrancar cinemacord-daemon: ${err.message}`)));
            proc.on("exit", code => {
                if (!settled) {
                    finish(new Error(`cinemacord-daemon terminó prematuramente (código ${code}): ${stderrTail.slice(-3).join(" | ")}`));
                }
            });

            proc.stdout?.on("data", (chunk: Buffer) => {
                if (settled) return;
                stdoutBuf += chunk.toString("utf8");
                const nl = stdoutBuf.indexOf("\n");
                if (nl < 0) return;
                const line = stdoutBuf.slice(0, nl).trim();
                try {
                    const parsed = JSON.parse(line) as {
                        ready?: boolean;
                        mediaPort?: number;
                        controlPort?: number;
                        version?: string;
                    };
                    if (parsed?.ready && parsed.mediaPort && parsed.controlPort) {
                        appendDaemonLog(
                            `ready v${parsed.version || "0.3.0"} mediaPort=${parsed.mediaPort} controlPort=${parsed.controlPort}`
                        );
                        finish(null, {
                            mediaPort: parsed.mediaPort,
                            controlPort: parsed.controlPort,
                            token,
                            version: parsed.version || "0.3.0"
                        });
                    }
                } catch {
                    // Wait for valid JSON handshake line
                    stdoutBuf = stdoutBuf.slice(nl + 1);
                }
            });
        });

        daemonInfo = handle;
        return handle;
    })().finally(() => {
        startInFlight = null;
    });

    return startInFlight;
}

export async function daemonRequest<T = any>(
    endpoint: string,
    opts: {
        method?: "GET" | "POST";
        body?: unknown;
        timeoutMs?: number;
        signal?: AbortSignal;
    } = {}
): Promise<T> {
    const h = await ensureDaemonStarted();
    const url = `http://127.0.0.1:${h.controlPort}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
    const headers: Record<string, string> = {
        "X-CinemaCord-Token": h.token
    };
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
        headers["Content-Type"] = "application/json";
        bodyStr = JSON.stringify(opts.body);
    }

    const signals: AbortSignal[] = [];
    if (opts.timeoutMs && opts.timeoutMs > 0) {
        signals.push(AbortSignal.timeout(opts.timeoutMs));
    }
    if (opts.signal) {
        signals.push(opts.signal);
    }
    const signal = signals.length > 1
        ? AbortSignal.any(signals)
        : signals[0];

    const resp = await fetch(url, {
        method: opts.method || (bodyStr !== undefined ? "POST" : "GET"),
        headers,
        body: bodyStr,
        signal
    });

    const text = await resp.text();
    let parsed: any = null;
    if (text) {
        try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    }
    if (!resp.ok) {
        const msg = (parsed && typeof parsed.error === "string" && parsed.error)
            ? parsed.error
            : `Daemon HTTP ${resp.status} en ${endpoint}`;
        throw new Error(msg);
    }
    return parsed as T;
}

export function stopDaemon() {
    const proc = daemonProc;
    daemonProc = null;
    daemonInfo = null;
    if (!proc) return;
    try { proc.stdin?.end(); } catch {}
    try { proc.kill("SIGTERM"); } catch {}
    setTimeout(() => {
        try {
            if (proc.exitCode === null) proc.kill("SIGKILL");
        } catch {}
    }, 600);
}
