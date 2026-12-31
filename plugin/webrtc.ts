const CHUNK_SIZE = 64 * 1024;
const MAX_BUFFERED_AMOUNT = 8 * 1024 * 1024;
const LOW_BUFFERED_THRESHOLD = 2 * 1024 * 1024;
const MAX_CONCURRENT_HTTP = 16;
const MAX_CONCURRENT_SSE = 4;
const DEFAULT_SIGNALING_URL = "wss://0.peerjs.com/peerjs";
const DISCONNECT_GRACE_MS = 12_000;
export const DEFAULT_P2P_PAGE_URL = "https://mvp-savyn.github.io/CinemaCord/p2p/";

const BASE_STUN_SERVERS: RTCIceServer[] = [
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
];

const ALLOWED_REQ_HEADERS = new Set([
    "range",
    "content-type",
    "accept",
    "if-range",
    "if-none-match",
    "if-modified-since",
    "last-event-id"
]);

const ALLOWED_RES_HEADERS = new Set([
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "content-disposition",
    "cache-control",
    "x-content-type-options",
    "x-cinemacord-pruned",
    "content-security-policy",
    "etag",
    "last-modified",
    "vary"
]);

export interface CinemaWebRTCSource {
    token: string;
    title: string;
    localServerPort: number;
    active: boolean;
}

function randomId(len: number): string {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const arr = crypto.getRandomValues(new Uint8Array(len));
    let out = "";
    for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
    return out;
}

function buildSignalingWsUrl(baseUrl: string, peerId: string, wsToken: string): string {
    const u = new URL(baseUrl);
    if (u.hostname.endsWith("peerjs.com") || u.pathname.endsWith("/peerjs")) {
        u.searchParams.set("key", u.searchParams.get("key") || "peerjs");
        u.searchParams.set("id", peerId);
        u.searchParams.set("token", wsToken);
        u.searchParams.set("version", "1.5.4");
    } else {
        u.searchParams.set("id", peerId);
        u.searchParams.set("token", wsToken);
    }
    return u.toString();
}

function waitForBufferLow(dc: RTCDataChannel, timeoutMs = 250): Promise<void> {
    if (dc.bufferedAmount <= MAX_BUFFERED_AMOUNT || dc.readyState !== "open") {
        return Promise.resolve();
    }
    return new Promise<void>(resolve => {
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            dc.removeEventListener("bufferedamountlow", finish);
            resolve();
        };
        const timer = setTimeout(finish, timeoutMs);
        dc.addEventListener("bufferedamountlow", finish, { once: true });
    });
}

function frameMuxChunk(reqSeq: number, payload: Uint8Array): Uint8Array {
    const out = new Uint8Array(4 + payload.byteLength);
    const view = new DataView(out.buffer);
    view.setUint32(0, reqSeq >>> 0, false);
    out.set(payload, 4);
    return out;
}

function getSafeChunkSize(pc: RTCPeerConnection, overheadBytes = 4): number {
    const sctpMax = pc.sctp?.maxMessageSize;
    const limit = (typeof sctpMax === "number" && Number.isFinite(sctpMax) && sctpMax > 1024)
        ? Math.min(CHUNK_SIZE, sctpMax)
        : CHUNK_SIZE;
    return Math.max(8 * 1024, limit - overheadBytes - 64);
}

function decodeBase64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function isAllowedCinemaHttpPath(rawPath: string, roomToken: string): boolean {
    if (!rawPath || typeof rawPath !== "string" || !rawPath.startsWith("/") || rawPath.startsWith("//")) return false;
    if (rawPath.includes("\0") || rawPath.includes("\\") || rawPath.includes("..")) return false;
    let pathname = "";
    try {
        const parsed = new URL(rawPath, "http://127.0.0.1");
        if (parsed.origin !== "http://127.0.0.1") return false;
        pathname = decodeURIComponent(parsed.pathname);
    } catch {
        return false;
    }
    if (pathname.includes("..") || pathname.includes("\\") || pathname.includes("\0")) return false;
    if (
        pathname.startsWith("/control") ||
        pathname.startsWith("/internal") ||
        pathname.startsWith("/iroh-proxy") ||
        pathname.startsWith("/compat")
    ) {
        return false;
    }
    if (pathname === "/health" || /^\/assets\/[A-Za-z0-9._-]+$/.test(pathname)) return true;
    const esc = roomToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const roomRe = new RegExp(`^\\/(?:cinema|hls|media|subs|api\\/room)\\/${esc}(?:\\/|$)`);
    return roomRe.test(pathname);
}

export class CinemaWebRTCSeeder {
    private ws: WebSocket | null = null;
    private heartbeatTimer: number | null = null;
    private reconnectTimer: number | null = null;
    private manualDisconnect = false;
    private peerId: string;
    private wsToken: string;
    private signalingUrl: string;
    private sources = new Map<string, CinemaWebRTCSource>();
    private activePeers = new Map<string, RTCPeerConnection>();
    private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
    private connected = false;
    private connectPromise: Promise<string> | null = null;

    constructor(signalingUrl = DEFAULT_SIGNALING_URL) {
        this.signalingUrl = signalingUrl.trim() || DEFAULT_SIGNALING_URL;
        this.peerId = `cc_${randomId(14)}`;
        this.wsToken = randomId(12);
    }

    getPeerId(): string {
        return this.peerId;
    }

    setSource(source: CinemaWebRTCSource) {
        this.sources.set(source.token, source);
    }

    removeSource(token: string) {
        this.sources.delete(token);
        if (this.sources.size === 0) {
            this.disconnect();
        }
    }

    clearSources() {
        this.sources.clear();
        this.disconnect();
    }

    buildShareUrl(token: string, title: string, irohTicket?: string | null, baseUrl = DEFAULT_P2P_PAGE_URL): string {
        const cleanBase = baseUrl.trim().replace(/\/+$/, "");
        const params = new URLSearchParams({
            peer: this.peerId,
            key: token,
            title: (title || "CinemaCord").slice(0, 96)
        });
        if (irohTicket && irohTicket.trim()) {
            params.set("iroh", irohTicket.trim());
        }
        if (this.signalingUrl !== DEFAULT_SIGNALING_URL) {
            params.set("sig", this.signalingUrl);
        }
        return `${cleanBase}/#${params.toString()}`;
    }

    async ensureConnected(): Promise<string> {
        this.manualDisconnect = false;
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.connected && this.ws?.readyState === WebSocket.OPEN) {
            return this.peerId;
        }
        if (this.connectPromise) return this.connectPromise;

        this.connectPromise = new Promise<string>((resolve, reject) => {
            let settled = false;
            const settleOk = (id: string) => {
                if (settled) return;
                settled = true;
                resolve(id);
            };
            const settleErr = (err: unknown) => {
                if (settled) return;
                settled = true;
                reject(err);
            };

            try {
                const ws = new WebSocket(buildSignalingWsUrl(this.signalingUrl, this.peerId, this.wsToken));
                this.ws = ws;

                const timeout = window.setTimeout(() => {
                    if (!this.connected) {
                        this.connectPromise = null;
                        try { ws.close(); } catch {}
                        settleErr(new Error("Tiempo agotado conectando a señalización WebRTC."));
                    }
                }, 15_000);

                ws.onmessage = ev => {
                    try {
                        const msg = JSON.parse(String(ev.data));
                        if (msg.type === "OPEN") {
                            clearTimeout(timeout);
                            this.connected = true;
                            this.connectPromise = null;
                            this.startHeartbeat();
                            settleOk(this.peerId);
                            return;
                        }
                        if (msg.type === "ERROR" || msg.type === "ID-TAKEN") {
                            clearTimeout(timeout);
                            this.connectPromise = null;
                            if (msg.type === "ID-TAKEN") {
                                this.peerId = `cc_${randomId(14)}`;
                            }
                            settleErr(new Error(msg.payload?.msg || msg.type));
                            return;
                        }
                        void this.handleSignal(msg);
                    } catch {
                        // ignore malformed message
                    }
                };

                ws.onerror = () => {
                    clearTimeout(timeout);
                    this.connected = false;
                    this.connectPromise = null;
                    settleErr(new Error("Error conectando a señalización WebRTC."));
                };

                ws.onclose = () => {
                    clearTimeout(timeout);
                    const wasConnected = this.connected;
                    this.connected = false;
                    this.connectPromise = null;
                    this.ws = null;
                    this.stopHeartbeat();
                    if (!wasConnected) {
                        settleErr(new Error("Señalización WebRTC cerrada."));
                    }
                    if (!this.manualDisconnect && this.sources.size > 0) {
                        this.scheduleReconnect();
                    }
                };
            } catch (err) {
                this.connectPromise = null;
                settleErr(err);
            }
        });

        return this.connectPromise;
    }

    private scheduleReconnect(delayMs = 2500) {
        if (this.manualDisconnect || this.reconnectTimer !== null || this.sources.size === 0) return;
        this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = null;
            if (this.manualDisconnect || this.sources.size === 0) return;
            void this.ensureConnected().catch(() => {
                this.scheduleReconnect(Math.min(15_000, delayMs * 2));
            });
        }, delayMs);
    }

    disconnect() {
        this.manualDisconnect = true;
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.stopHeartbeat();
        this.connected = false;
        this.connectPromise = null;
        if (this.ws) {
            try { this.ws.close(); } catch {}
            this.ws = null;
        }
        for (const pc of this.activePeers.values()) {
            try { pc.close(); } catch {}
        }
        this.activePeers.clear();
        this.pendingCandidates.clear();
    }

    private startHeartbeat() {
        this.stopHeartbeat();
        this.heartbeatTimer = window.setInterval(() => {
            if (this.ws?.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({ type: "HEARTBEAT" }));
            }
        }, 20_000);
    }

    private stopHeartbeat() {
        if (this.heartbeatTimer !== null) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    private sendSignal(msg: Record<string, any>) {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    private async handleSignal(msg: any) {
        const remoteId = msg.src as string | undefined;
        if (!remoteId) return;
        const connId = msg.payload?.connectionId || remoteId;
        const key = `${remoteId}:${connId}`;

        if (msg.type === "OFFER") {
            const pc = new RTCPeerConnection({ iceServers: BASE_STUN_SERVERS });
            this.activePeers.set(key, pc);
            let disconnectTimer: number | null = null;
            const clearDisconnectTimer = () => {
                if (disconnectTimer !== null) {
                    clearTimeout(disconnectTimer);
                    disconnectTimer = null;
                }
            };
            const closePeer = () => {
                clearDisconnectTimer();
                this.activePeers.delete(key);
                this.pendingCandidates.delete(key);
                try { pc.close(); } catch {}
            };

            pc.onicecandidate = ev => {
                if (ev.candidate) {
                    this.sendSignal({
                        type: "CANDIDATE",
                        dst: remoteId,
                        payload: {
                            candidate: ev.candidate,
                            connectionId: connId,
                            type: "data"
                        }
                    });
                }
            };

            pc.onconnectionstatechange = () => {
                const state = pc.connectionState;
                if (state === "connected" || state === "connecting") {
                    clearDisconnectTimer();
                    return;
                }
                if (state === "disconnected") {
                    clearDisconnectTimer();
                    disconnectTimer = window.setTimeout(() => {
                        if (["disconnected", "failed", "closed"].includes(pc.connectionState)) {
                            closePeer();
                        }
                    }, DISCONNECT_GRACE_MS);
                    return;
                }
                if (state === "failed" || state === "closed") {
                    closePeer();
                }
            };

            pc.ondatachannel = ev => {
                this.attachDataChannel(ev.channel, pc, key);
            };

            await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
            const queued = this.pendingCandidates.get(key);
            if (queued?.length) {
                this.pendingCandidates.delete(key);
                for (const c of queued) {
                    await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
                }
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            const answerSdp = pc.localDescription?.toJSON ? pc.localDescription.toJSON() : pc.localDescription;
            this.sendSignal({
                type: "ANSWER",
                dst: remoteId,
                payload: {
                    sdp: answerSdp,
                    connectionId: connId,
                    type: "data",
                    browser: "Chrome"
                }
            });
        } else if (msg.type === "CANDIDATE") {
            const pc = this.activePeers.get(key);
            const cand = msg.payload?.candidate;
            if (!cand) return;
            if (pc && pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            } else {
                const list = this.pendingCandidates.get(key) || [];
                if (list.length < 64) list.push(cand);
                this.pendingCandidates.set(key, list);
            }
        }
    }

    private attachDataChannel(dc: RTCDataChannel, pc: RTCPeerConnection, peerKey: string) {
        dc.binaryType = "arraybuffer";
        dc.bufferedAmountLowThreshold = LOW_BUFFERED_THRESHOLD;

        let authedSource: CinemaWebRTCSource | null = null;
        let cancelled = false;
        const activeHttp = new Map<number, { isSse: boolean; cancelled: boolean; abort: AbortController; }>();

        const cleanup = () => {
            cancelled = true;
            for (const h of activeHttp.values()) {
                h.cancelled = true;
                try { h.abort.abort(); } catch {}
            }
            activeHttp.clear();
            this.activePeers.delete(peerKey);
        };

        dc.onclose = cleanup;
        dc.onerror = cleanup;

        dc.onmessage = async ev => {
            if (typeof ev.data !== "string") return;
            try {
                const req = JSON.parse(ev.data);
                if (req.type === "AUTH") {
                    const source = this.sources.get(String(req.token ?? ""));
                    if (!source || !source.active) {
                        dc.send(JSON.stringify({ type: "ERROR", message: "La sala ya no está activa." }));
                        dc.close();
                        return;
                    }
                    authedSource = source;
                    dc.send(JSON.stringify({
                        type: "META",
                        token: source.token,
                        title: source.title,
                        mux: true,
                        http: true
                    }));
                } else if (req.type === "HTTP_REQ" && authedSource) {
                    const reqSeq = Number(req.reqSeq) >>> 0;
                    const rawPath = String(req.path || "");
                    const method = String(req.method || "GET").toUpperCase();
                    if (!reqSeq) return;
                    if (!authedSource.active) {
                        dc.send(JSON.stringify({ type: "HTTP_RES_ERR", reqSeq, status: 410, message: "Sala cerrada." }));
                        return;
                    }
                    if (method !== "GET" && method !== "HEAD" && method !== "POST") {
                        dc.send(JSON.stringify({ type: "HTTP_RES_ERR", reqSeq, status: 405, message: "Método no permitido." }));
                        return;
                    }
                    if (!isAllowedCinemaHttpPath(rawPath, authedSource.token)) {
                        dc.send(JSON.stringify({ type: "HTTP_RES_ERR", reqSeq, status: 403, message: "Ruta no permitida." }));
                        return;
                    }
                    const isSse = /^\/api\/room\/[^/]+\/events(?:\?|$)/.test(rawPath);
                    if (isSse) {
                        let sseCount = 0;
                        let oldestSse: number | undefined;
                        for (const [k, v] of activeHttp.entries()) {
                            if (v.isSse) {
                                sseCount++;
                                if (oldestSse === undefined) oldestSse = k;
                            }
                        }
                        if (sseCount >= MAX_CONCURRENT_SSE && oldestSse !== undefined) {
                            const old = activeHttp.get(oldestSse);
                            if (old) {
                                old.cancelled = true;
                                try { old.abort.abort(); } catch {}
                            }
                            activeHttp.delete(oldestSse);
                        }
                    } else {
                        let nonSseCount = 0;
                        let oldestNonSse: number | undefined;
                        for (const [k, v] of activeHttp.entries()) {
                            if (!v.isSse) {
                                nonSseCount++;
                                if (oldestNonSse === undefined) oldestNonSse = k;
                            }
                        }
                        if (nonSseCount >= MAX_CONCURRENT_HTTP && oldestNonSse !== undefined) {
                            const old = activeHttp.get(oldestNonSse);
                            if (old) {
                                old.cancelled = true;
                                try { old.abort.abort(); } catch {}
                            }
                            activeHttp.delete(oldestNonSse);
                        }
                    }

                    const state = { isSse, cancelled: false, abort: new AbortController() };
                    activeHttp.set(reqSeq, state);
                    const reqHeaders: Record<string, string> = {
                        "x-forwarded-for": "webrtc-p2p"
                    };
                    if (req.headers && typeof req.headers === "object") {
                        for (const [k, v] of Object.entries(req.headers)) {
                            const lower = k.toLowerCase();
                            if (ALLOWED_REQ_HEADERS.has(lower) && typeof v === "string") {
                                reqHeaders[lower] = v;
                            }
                        }
                    }
                    let bodyBytes: Uint8Array | undefined;
                    if (method === "POST" && typeof req.bodyBase64 === "string" && req.bodyBase64.length > 0) {
                        if (req.bodyBase64.length > 2 * 1024 * 1024) {
                            activeHttp.delete(reqSeq);
                            dc.send(JSON.stringify({ type: "HTTP_RES_ERR", reqSeq, status: 413, message: "Cuerpo demasiado grande." }));
                            return;
                        }
                        bodyBytes = decodeBase64ToBytes(req.bodyBase64);
                    }
                    void this.proxyHttpOverChannel(
                        authedSource,
                        dc,
                        pc,
                        reqSeq,
                        method,
                        rawPath,
                        reqHeaders,
                        bodyBytes,
                        () => cancelled || state.cancelled,
                        state.abort.signal
                    ).finally(() => {
                        if (activeHttp.get(reqSeq) === state) activeHttp.delete(reqSeq);
                    });
                } else if (req.type === "HTTP_ABORT") {
                    const targetSeq = Number(req.reqSeq) >>> 0;
                    const state = activeHttp.get(targetSeq);
                    if (state) {
                        state.cancelled = true;
                        try { state.abort.abort(); } catch {}
                        activeHttp.delete(targetSeq);
                    }
                }
            } catch (err: any) {
                try {
                    dc.send(JSON.stringify({ type: "ERROR", message: err?.message || "Error interno P2P." }));
                } catch {}
            }
        };
    }

    private async proxyHttpOverChannel(
        source: CinemaWebRTCSource,
        dc: RTCDataChannel,
        pc: RTCPeerConnection,
        reqSeq: number,
        method: string,
        rawPath: string,
        headers: Record<string, string>,
        bodyBytes: Uint8Array | undefined,
        isCancelled: () => boolean,
        signal: AbortSignal
    ) {
        const maxPayload = getSafeChunkSize(pc, 4);
        try {
            const resp = await fetch(`http://127.0.0.1:${source.localServerPort}${rawPath}`, {
                method,
                headers,
                body: bodyBytes ? (bodyBytes as unknown as BodyInit) : undefined,
                redirect: "manual",
                signal
            });
            if (isCancelled() || dc.readyState !== "open") return;

            const outHeaders: Record<string, string> = {};
            resp.headers.forEach((value, key) => {
                const lower = key.toLowerCase();
                if (ALLOWED_RES_HEADERS.has(lower)) {
                    outHeaders[lower] = value;
                }
            });
            if (resp.status >= 300 && resp.status < 400) {
                const loc = resp.headers.get("location");
                if (loc && loc.startsWith("/") && isAllowedCinemaHttpPath(loc, source.token)) {
                    outHeaders["location"] = loc;
                }
            }
            dc.send(JSON.stringify({
                type: "HTTP_RES_HEAD",
                reqSeq,
                status: resp.status,
                headers: outHeaders
            }));

            if (method === "HEAD" || !resp.body || resp.status === 204 || resp.status === 304) {
                if (!isCancelled() && dc.readyState === "open") {
                    dc.send(JSON.stringify({ type: "HTTP_RES_END", reqSeq }));
                }
                return;
            }

            const reader = resp.body.getReader();
            try {
                while (!isCancelled() && dc.readyState === "open") {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (!value || value.byteLength === 0) continue;
                    let pos = 0;
                    while (pos < value.byteLength && !isCancelled() && dc.readyState === "open") {
                        if (dc.bufferedAmount > MAX_BUFFERED_AMOUNT) {
                            await waitForBufferLow(dc);
                            continue;
                        }
                        const next = Math.min(pos + maxPayload, value.byteLength);
                        const slice = value.subarray(pos, next);
                        dc.send(frameMuxChunk(reqSeq, slice) as unknown as ArrayBuffer);
                        pos = next;
                    }
                }
            } finally {
                await reader.cancel().catch(() => {});
            }
            if (!isCancelled() && dc.readyState === "open") {
                dc.send(JSON.stringify({ type: "HTTP_RES_END", reqSeq }));
            }
        } catch (err: any) {
            if (isCancelled() || dc.readyState !== "open") return;
            try {
                dc.send(JSON.stringify({
                    type: "HTTP_RES_ERR",
                    reqSeq,
                    status: 502,
                    message: `${err?.message || "Error conectando con el servidor local."} (${method} ${rawPath.split("?")[0]})`
                }));
            } catch {}
        }
    }
}
