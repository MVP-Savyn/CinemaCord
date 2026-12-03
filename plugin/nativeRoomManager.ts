import * as http from "node:http";

import { SharedHlsPipeline } from "./nativeHlsPipeline";
import { buildMagnetUri, destroyStremioTorrent, getSubtitlesForMedia, resetStremioTorrent, resolveStreamPlaybackUrl, warmTorrentStream } from "./nativeStremio";
import { generateRoomCode, generateToken } from "./nativeUtils";
import type { CinemaMediaInfo, CinemaRoomSnapshot, StreamShareMode, StremioStreamItem, StremioSubtitleItem, SubtitleTrackMeta, ViewerProfile } from "./types";

interface SseClient {
    viewerId: string;
    name: string;
    avatar?: string;
    isHost: boolean;
    res: http.ServerResponse;
    connectedAtMs: number;
    lastSeenMs: number;
    keepAlive?: ReturnType<typeof setInterval>;
}

interface RemoteHostSync {
    origin: string;
    token: string;
    viewerId: string;
    viewerName: string;
    abort: AbortController;
    latestRemoteSnap: CinemaRoomSnapshot;
    remoteClockOffsetMs: number;
    seekInFlight: boolean;
    seekQueued: boolean;
}

interface SeekBarrierInternal {
    id: number;
    targetSec: number;
    epoch: number;
    resumePaused: boolean;
    expectedIds: Set<string>;
    readyIds: Set<string>;
    timer: ReturnType<typeof setTimeout> | null;
}

export interface CinemaRoom {
    token: string;
    roomCode: string;
    hostSecret: string;
    hostName: string;
    streamMode: StreamShareMode;
    isMirror?: boolean;
    remoteHost?: RemoteHostSync | null;
    media: CinemaMediaInfo | null;
    pipeline: SharedHlsPipeline;
    paused: boolean;
    baseTimeSec: number;
    playbackRate: number;
    updatedAtMs: number;
    revision: number;
    allowAllControl: boolean;
    p2pEnabled: boolean;
    viewersOverride?: number;
    viewerListOverride?: ViewerProfile[];
    seekBarrierSeq: number;
    seekBarrier: SeekBarrierInternal | null;
    pendingSeekResumePaused?: boolean | null;
    clients: Map<string, SseClient>;
    externalSubMap: Map<string, string>;
}

function extractTrackersFromMagnet(magnetUri?: string): string[] {
    if (!magnetUri) return [];
    const out: string[] = [];
    const re = /[?&]tr=([^&]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(magnetUri)) !== null) {
        try {
            const decoded = decodeURIComponent(m[1]).trim();
            if (decoded && !out.includes(decoded)) out.push(decoded);
        } catch { /* ignore */ }
    }
    return out;
}

function extractHashFromMagnet(magnetUri?: string): string {
    const m = String(magnetUri || "").match(/btih:([a-f0-9]{40})/i);
    return m ? m[1].toLowerCase() : "";
}

const MAX_SIGNAL_BODY = 64 * 1024;

function describeNetworkError(err: unknown, targetUrl: string): string {
    const e = err as (Error & { cause?: { code?: string; message?: string; errno?: number; }; }) | null;
    const causeCode = e?.cause?.code || "";
    const causeMsg = e?.cause?.message || "";
    const baseMsg = e instanceof Error ? e.message : String(err || "error de red");
    let hostLabel = targetUrl;
    try {
        hostLabel = new URL(targetUrl).host;
    } catch { /* ignore */ }

    if (causeCode === "ECONNREFUSED") {
        return `Conexión rechazada por ${hostLabel} (¿está el servicio en ejecución?).`;
    }
    if (causeCode === "ENOTFOUND" || causeCode === "EAI_AGAIN") {
        return `No se pudo resolver el dominio ${hostLabel} (comprueba tu DNS/conexión o si el túnel sigue activo).`;
    }
    if (causeCode === "ETIMEDOUT" || causeCode === "UND_ERR_CONNECT_TIMEOUT" || baseMsg.includes("TimeoutError") || baseMsg.includes("aborted")) {
        return `Tiempo de espera agotado al conectar con ${hostLabel}.`;
    }
    if (causeCode) {
        return `No se pudo conectar con ${hostLabel} (${causeCode}${causeMsg ? `: ${causeMsg}` : ""}).`;
    }
    return causeMsg ? `No se pudo conectar con ${hostLabel}: ${causeMsg}` : `No se pudo conectar con ${hostLabel}: ${baseMsg}`;
}

function sanitizeViewerAvatar(raw?: string): string | undefined {
    const s = String(raw || "").trim().slice(0, 260);
    if (!s) return undefined;
    if (/^https:\/\/cdn\.discordapp\.com\/(avatars|embed\/avatars)\//i.test(s)) {
        return s;
    }
    return undefined;
}

function sanitizeViewerName(raw?: string, fallback = "Invitado"): string {
    const s = String(raw || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 42);
    return s || fallback;
}

export class CinemaRoomManager {
    private rooms = new Map<string, CinemaRoom>();
    private closedRoomReasons = new Map<string, string>();
    private activeRoomToken: string | null = null;
    private localPort = 0;
    private publicBaseUrl: string | null = null;
    private subtitlePriorityLangs: [string, string] = ["Español", "English"];
    private defaultP2pSwarmEnabled = true;
    /** Consecutive 404/410s from the remote host, avoiding false "host ended" screens on transient blips. */
    private remoteMissStreak = new Map<string, number>();

    public setLanguagePriorities(priority1?: string, priority2?: string) {
        const p1 = String(priority1 || "").trim() || "Español";
        const p2 = String(priority2 || "").trim() || "English";
        this.subtitlePriorityLangs = [p1, p2];
        for (const room of this.rooms.values()) {
            room.pipeline.setLanguagePriorities(p1, p2);
        }
    }

    public setSubtitlePriorities(priority1?: string, priority2?: string) {
        this.setLanguagePriorities(priority1, priority2);
    }

    public setDefaultP2pSwarmEnabled(enabled: boolean) {
        this.defaultP2pSwarmEnabled = Boolean(enabled);
    }

    private noteRemoteMiss(room: CinemaRoom, reason?: string): boolean {
        const streak = (this.remoteMissStreak.get(room.token) || 0) + 1;
        this.remoteMissStreak.set(room.token, streak);
        if (streak >= 2) {
            this.closeRoomByToken(room.token, reason || "El host ha terminado la sesión.");
            return true;
        }
        return false;
    }

    public getClosedReason(token: string): string | null {
        return this.closedRoomReasons.get(token) ?? null;
    }

    public setServerEndpoint(localPort: number, publicBaseUrl: string | null) {
        this.localPort = localPort;
        this.publicBaseUrl = publicBaseUrl;
    }

    public getActiveRoom(): CinemaRoom | null {
        if (!this.activeRoomToken) return null;
        return this.rooms.get(this.activeRoomToken) ?? null;
    }

    public getRoom(token: string): CinemaRoom | null {
        return this.rooms.get(token) ?? null;
    }

    public createOrGetActiveRoom(hostName = "Host", streamMode: StreamShareMode = "tunnel"): CinemaRoom {
        const existing = this.getActiveRoom();
        if (existing) {
            if (existing.isMirror) {
                this.closeRoomByToken(existing.token, "El host ha iniciado una nueva sala.");
            } else {
                existing.streamMode = streamMode;
                return existing;
            }
        }

        const token = generateToken(10);
        const pipeline = new SharedHlsPipeline();
        pipeline.setLanguagePriorities(this.subtitlePriorityLangs[0], this.subtitlePriorityLangs[1]);
        const room: CinemaRoom = {
            token,
            roomCode: generateRoomCode(),
            hostSecret: generateToken(16),
            hostName,
            streamMode,
            isMirror: false,
            remoteHost: null,
            media: null,
            pipeline,
            paused: true,
            baseTimeSec: 0,
            playbackRate: 1,
            updatedAtMs: Date.now(),
            revision: 1,
            allowAllControl: false,
            p2pEnabled: this.defaultP2pSwarmEnabled,
            seekBarrierSeq: 0,
            seekBarrier: null,
            clients: new Map(),
            externalSubMap: new Map()
        };
        pipeline.setCursorProvider(() => ({
            cursorSec: this.computeExpectedTime(room),
            paused: room.paused
        }));
        pipeline.setStallHandler(resumeAtSec => {
            void this.recoverStalledHostPipeline(room, resumeAtSec);
        });
        this.rooms.set(token, room);
        this.activeRoomToken = token;
        return room;
    }

    private recoveringTokens = new Set<string>();

    private async recoverStalledHostPipeline(room: CinemaRoom, resumeAtSec: number) {
        if (this.getRoom(room.token) !== room || room.isMirror || room.paused || !room.media?.sourceUrl) return;
        if (room.seekBarrier || typeof room.pendingSeekResumePaused === "boolean") return;
        if (this.recoveringTokens.has(room.token)) return;
        this.recoveringTokens.add(room.token);
        const target = Math.max(0, resumeAtSec);
        try {
            let seekRes = null;
            try {
                seekRes = await room.pipeline.seek(target);
            } catch {
                // If local Stremio circular RAM buffer wedged (cacheSize=0), reset torrent selections and retry cleanly
                if (this.getRoom(room.token) !== room || room.paused || !room.media?.sourceUrl) return;
                const wasReset = await resetStremioTorrent(room.media.sourceUrl, room.media.trackers);
                if (!wasReset || this.getRoom(room.token) !== room || room.paused) return;
                await warmTorrentStream(room.media.sourceUrl, undefined, 256 * 1024, 10_000).catch(() => {});
                if (this.getRoom(room.token) !== room || room.paused) return;
                seekRes = await room.pipeline.seek(target);
            }
            if (!seekRes || this.getRoom(room.token) !== room || room.seekBarrier || typeof room.pendingSeekResumePaused === "boolean") {
                return;
            }
            room.baseTimeSec = seekRes.startOffsetSec;
            room.updatedAtMs = Date.now();
            room.revision += 1;
            this.broadcast(room, "state", this.getSnapshot(room));
        } catch {
            // Next governor tick will retry if pipeline remains stopped
        } finally {
            this.recoveringTokens.delete(room.token);
        }
    }

    public closeActiveRoom() {
        const room = this.getActiveRoom();
        if (!room) return;
        this.closeRoomByToken(room.token, "El host ha terminado la sesión.");
    }

    public closeAllRooms(reason = "El host ha terminado la sesión.") {
        for (const token of Array.from(this.rooms.keys())) {
            this.closeRoomByToken(token, reason);
        }
        this.activeRoomToken = null;
    }

    public closeViewerMirrorIfAny() {
        const room = this.getActiveRoom();
        if (room?.isMirror) {
            this.closeRoomByToken(room.token, "Saliste de la sala torrent.");
        }
    }

    public closeRoomByToken(token: string, reason = "El host ha terminado la sesión.") {
        const room = this.rooms.get(token);
        if (!room) return;
        if (room.seekBarrier?.timer) {
            clearTimeout(room.seekBarrier.timer);
        }
        room.seekBarrier = null;
        try { room.remoteHost?.abort.abort(); } catch { /* ignore */ }
        room.remoteHost = null;
        this.remoteMissStreak.delete(room.token);
        this.closedRoomReasons.set(room.token, reason);
        if (this.closedRoomReasons.size > 60) {
            const oldest = this.closedRoomReasons.keys().next().value;
            if (oldest) this.closedRoomReasons.delete(oldest);
        }

        const torrentHash =
            room.media?.infoHash ||
            extractHashFromMagnet(room.media?.magnetUri) ||
            room.media?.sourceUrl?.match(/\/([a-f0-9]{40})\/\d+/i)?.[1] ||
            "";
        if (torrentHash) {
            void destroyStremioTorrent(torrentHash);
        }

        this.broadcast(room, "closed", { closed: true, reason });
        const pendingClients = Array.from(room.clients.values());
        room.clients.clear();
        for (const client of pendingClients) {
            if (client.keepAlive) {
                clearInterval(client.keepAlive);
                client.keepAlive = undefined;
            }
        }
        setTimeout(() => {
            for (const client of pendingClients) {
                try { client.res.end(); } catch { /* ignore */ }
                try { client.res.destroy(); } catch { /* ignore */ }
            }
        }, 120);
        room.pipeline.stop();
        this.rooms.delete(room.token);
        if (this.activeRoomToken === room.token) {
            this.activeRoomToken = null;
        }
    }

    public computeExpectedTime(room: CinemaRoom, nowMs = Date.now()): number {
        if (room.paused) return Math.max(0, room.baseTimeSec);
        const elapsed = Math.max(0, (nowMs - room.updatedAtMs) / 1000);
        return Math.max(0, room.baseTimeSec + elapsed * room.playbackRate);
    }

    private getViewerList(room: CinemaRoom): ViewerProfile[] {
        if (room.isMirror && Array.isArray(room.viewerListOverride) && room.viewerListOverride.length > 0) {
            return room.viewerListOverride;
        }
        const list = Array.from(room.clients.values())
            .sort((a, b) => {
                if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
                return a.connectedAtMs - b.connectedAtMs;
            })
            .map(c => ({
                viewerId: c.viewerId,
                name: c.name,
                avatar: c.avatar,
                isHost: c.isHost
            }));
        return list;
    }

    public getSnapshot(room: CinemaRoom): CinemaRoomSnapshot {
        const nowMs = Date.now();
        const localUrl = `http://127.0.0.1:${this.localPort}/cinema/${room.token}`;
        const publicUrl = this.publicBaseUrl ? `${this.publicBaseUrl}/cinema/${room.token}` : null;
        const rawHls = room.pipeline.getSessionInfo();
        const hls = rawHls
            ? {
                ...rawHls,
                directMediaUrl: rawHls.mode === "direct-play"
                    ? `/media/${room.token}/${rawHls.epoch}/stream`
                    : null
            }
            : null;
        const viewerList = this.getViewerList(room);
        return {
            token: room.token,
            roomCode: room.roomCode,
            publicUrl: room.isMirror ? null : publicUrl,
            localUrl,
            hostName: room.hostName,
            streamMode: room.streamMode,
            isMirror: Boolean(room.isMirror),
            media: room.media,
            hls,
            paused: room.paused,
            baseTimeSec: Number(room.baseTimeSec.toFixed(3)),
            expectedTimeSec: Number(this.computeExpectedTime(room, nowMs).toFixed(3)),
            playbackRate: room.playbackRate,
            revision: room.revision,
            viewers: room.viewersOverride ?? Math.max(room.clients.size, viewerList.length),
            viewerList,
            allowAllControl: room.allowAllControl,
            p2pEnabled: room.p2pEnabled,
            syncBarrier: room.seekBarrier
                ? {
                    id: room.seekBarrier.id,
                    targetSec: Number(room.seekBarrier.targetSec.toFixed(3)),
                    epoch: room.seekBarrier.epoch,
                    readyCount: room.seekBarrier.readyIds.size,
                    totalCount: Math.max(1, room.seekBarrier.expectedIds.size),
                    resumePaused: room.seekBarrier.resumePaused
                }
                : null,
            serverNowMs: nowMs
        };
    }

    private canonicalSubLang(raw: string): string {
        const s = String(raw || "").trim();
        if (!s) return "Otros";
        const table: Array<[RegExp, string]> = [
            [/^(spa|spn|spl|es|es-|esp|castellano|español|spanish|latino|lat$)/i, "Español"],
            [/^(eng|en|en-|english|ingl[eé]s)/i, "English"],
            [/^(cat|ca|catal[aà])/i, "Català"],
            [/^(ara|ar|arabic|[aá]rabe)/i, "العربية"],
            [/^(por|pt|pob|pt-|portugu[eê]s|portuguese)/i, "Português"],
            [/^(fre|fra|fr|french|franc[eé]s)/i, "Français"],
            [/^(ger|deu|de|german|alem[aá]n)/i, "Deutsch"],
            [/^(ita|it|italian|italiano)/i, "Italiano"],
            [/^(jpn|ja|japanese|japon[eé]s)/i, "日本語"],
            [/^(kor|ko|korean|coreano)/i, "한국어"],
            [/^(chi|zho|zht|zh|chinese|chino)/i, "中文"],
            [/^(rus|ru|russian|ruso)/i, "Русский"],
            [/^(ces|cze|cs|czech)/i, "Čeština"],
            [/^(dan|da|danish)/i, "Dansk"],
            [/^(ell|gre|el|greek)/i, "Ελληνικά"],
            [/^(eus|baq|eu|basque)/i, "Euskara"],
            [/^(fin|fi|finnish)/i, "Suomi"],
            [/^(glg|gl|galician)/i, "Galego"],
            [/^(heb|he|hebrew)/i, "עברית"],
            [/^(hun|hu|hungarian)/i, "Magyar"],
            [/^(nld|dut|nl|dutch)/i, "Nederlands"],
            [/^(nor|nob|nno|no|nb|norwegian)/i, "Norsk"],
            [/^(pol|pl|polish)/i, "Polski"],
            [/^(ron|rum|ro|romanian)/i, "Română"],
            [/^(swe|sv|swedish)/i, "Svenska"],
            [/^(tur|tr|turkish)/i, "Türkçe"],
            [/^(ukr|uk|ukrainian)/i, "Українська"],
            [/^(ind|id|indonesian)/i, "Indonesia"],
            [/^(tha|th|thai)/i, "ไทย"],
            [/^(vie|vi|vietnamese)/i, "Tiếng Việt"]
        ];
        for (const [re, name] of table) {
            if (re.test(s)) return name;
        }
        return s;
    }

    private populateRoomExternalSubs(room: CinemaRoom, stremioSubs: StremioSubtitleItem[]) {
        if (!stremioSubs.length || this.getRoom(room.token) !== room) return;
        const [p1, p2] = this.subtitlePriorityLangs;
        const langRank = (lang: string) => {
            const canon = this.canonicalSubLang(lang);
            if (p1 !== "none" && canon === p1) return 0;
            if (p2 !== "none" && p2 !== p1 && canon === p2) return 1;
            if (/^(spa|spn|spl|es|esp|lat|es-|eng|en|en-|cat|ca|por|pt|pob|fre|fra|fr|ger|deu|de|ita|it)/i.test(lang)) return 2;
            return 3;
        };
        const ordered = [...stremioSubs].sort((a, b) => langRank(a.lang) - langRank(b.lang));
        const perLangCount = new Map<string, number>();
        const capped: StremioSubtitleItem[] = [];
        for (const s of ordered) {
            const k = (s.lang || "und").toLowerCase();
            const cnt = perLangCount.get(k) || 0;
            const maxPerLang = langRank(k) <= 1 ? 15 : 4;
            if (cnt >= maxPerLang) continue;
            perLangCount.set(k, cnt + 1);
            capped.push(s);
            if (capped.length >= 160) break;
        }
        const externalTracks: SubtitleTrackMeta[] = capped.map((s, idx) => {
            const subId = `ext_${idx}`;
            room.externalSubMap.set(subId, s.url);
            return {
                id: subId,
                label: s.label,
                language: s.lang,
                languageName: s.label.split(" · ")[0] || s.lang,
                origin: "stremio",
                addonName: s.addonName,
                directUrl: s.url,
                url: `/subs/${room.token}/ext/${subId}.vtt`
            };
        });
        room.pipeline.setExternalSubtitles(externalTracks);
    }

    private attachSubsAsync(room: CinemaRoom, media: { type: "movie" | "series"; id: string; }, sourceUrl: string) {
        return getSubtitlesForMedia(media.type, media.id, { sourceUrl })
            .then(res => {
                if (room.media && res.meta) {
                    if (res.meta.videoHash) room.media.videoHash = res.meta.videoHash;
                    if (res.meta.videoSize) room.media.videoSize = res.meta.videoSize;
                    if (res.meta.filename) room.media.filename = res.meta.filename;
                    if (res.meta.trackers?.length) {
                        const existing = room.media.trackers || [];
                        room.media.trackers = Array.from(new Set([...existing, ...res.meta.trackers]));
                    }
                    const hash = room.media.infoHash;
                    if (hash && (res.meta.filename || room.media.trackers?.length)) {
                        room.media.magnetUri = buildMagnetUri(
                            hash,
                            res.meta.filename || room.media.title,
                            room.media.trackers
                        );
                    }
                }
                return res.subtitles;
            })
            .catch(() => [] as StremioSubtitleItem[]);
    }

    public async startMedia(
        room: CinemaRoom,
        media: Omit<CinemaMediaInfo, "sourceUrl">,
        stream: StremioStreamItem,
        signal?: AbortSignal,
        onStage?: (stage: "warming" | "probing") => void
    ): Promise<CinemaRoomSnapshot> {
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
        const sourceUrl = await resolveStreamPlaybackUrl(stream);
        const hashFromUrl = sourceUrl.match(/\/([a-f0-9]{40})\/(\d+)(?:\/|$)/i);
        const infoHash = (stream.infoHash || hashFromUrl?.[1] || "").toLowerCase();
        const fileIdx = typeof stream.fileIdx === "number"
            ? stream.fileIdx
            : (hashFromUrl ? Number(hashFromUrl[2]) : undefined);
        const trackers = Array.isArray(stream.sources) ? stream.sources.filter(Boolean) : undefined;
        const magnetUri = infoHash
            ? buildMagnetUri(infoHash, media.filename || media.title, trackers)
            : undefined;
        room.media = {
            ...media,
            streamLabel: stream.title || stream.name || stream.addonName,
            sourceUrl,
            magnetUri,
            infoHash: infoHash || undefined,
            fileIdx,
            trackers
        };
        room.externalSubMap.clear();

        // Fetch Stremio subtitle addons in parallel using OpenSubtitles hash/size once piece 0 is warm
        onStage?.("warming");
        await warmTorrentStream(sourceUrl, signal);
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");

        const subsPromise = this.attachSubsAsync(room, media, sourceUrl);

        onStage?.("probing");
        const hlsInfo = await room.pipeline.start(sourceUrl, 0, undefined, signal);
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");

        const quickSubs = await Promise.race([
            subsPromise,
            new Promise<null>(resolve => setTimeout(() => resolve(null), 1500))
        ]);
        if (quickSubs) {
            this.populateRoomExternalSubs(room, quickSubs);
        } else {
            void subsPromise.then(subs => {
                if (!subs.length || this.getActiveRoom() !== room) return;
                this.populateRoomExternalSubs(room, subs);
                room.revision += 1;
                this.broadcast(room, "state", this.getSnapshot(room));
            });
        }

        room.paused = false;
        room.baseTimeSec = hlsInfo.startOffsetSec;
        room.updatedAtMs = Date.now();
        room.revision += 1;

        const snap = this.getSnapshot(room);
        this.broadcast(room, "state", snap);
        return snap;
    }

    private computeRemoteExpected(remote: RemoteHostSync, snapOverride?: CinemaRoomSnapshot): number {
        const s = snapOverride || remote.latestRemoteSnap;
        if (!s) return 0;
        if (s.paused) return Math.max(0, Number(s.baseTimeSec ?? s.expectedTimeSec) || 0);
        const remoteNowMs = Date.now() - remote.remoteClockOffsetMs;
        const elapsedSec = Math.max(0, (remoteNowMs - Number(s.serverNowMs || remoteNowMs)) / 1000);
        const base = Number(s.expectedTimeSec ?? s.baseTimeSec) || 0;
        return Math.max(0, base + elapsedSec * (Number(s.playbackRate) || 1));
    }

    public async startViewerMirror(
        viewerName: string,
        hostRoomUrl: string,
        signal?: AbortSignal
    ): Promise<CinemaRoomSnapshot> {
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
        const parsed = new URL(hostRoomUrl);
        const tokMatch = parsed.pathname.match(/^\/cinema\/([A-Za-z0-9_-]+)/);
        if (!tokMatch) throw new Error("Enlace de sala inválido.");
        const hostToken = tokMatch[1];
        const origin = parsed.origin;

        const stateUrl = `${origin}/api/room/${encodeURIComponent(hostToken)}/state`;
        let stateResp: Response | null = null;
        let lastFetchErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt++) {
            if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
            try {
                const resp = await fetch(stateUrl, {
                    cache: "no-store",
                    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(attempt === 0 ? 8000 : 12000)]) : AbortSignal.timeout(attempt === 0 ? 8000 : 12000)
                });
                if ((resp.status === 502 || resp.status === 503 || resp.status === 504) && attempt === 0) {
                    await new Promise(r => setTimeout(r, 900));
                    continue;
                }
                stateResp = resp;
                break;
            } catch (err) {
                if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
                lastFetchErr = err;
                if (attempt === 0) {
                    await new Promise(r => setTimeout(r, 800));
                    continue;
                }
            }
        }
        if (!stateResp) {
            throw new Error(describeNetworkError(lastFetchErr, stateUrl));
        }
        if (!stateResp.ok) {
            const errBody = await stateResp.json().catch(() => null) as { reason?: string; error?: string; } | null;
            if (stateResp.status === 404 || stateResp.status === 410) {
                throw new Error(errBody?.reason || "La sala remota ya no está disponible. Pide al host un enlace nuevo.");
            }
            throw new Error(`No se pudo consultar la sala remota (HTTP ${stateResp.status}).`);
        }
        const hostSnap = await stateResp.json() as CinemaRoomSnapshot & { closed?: boolean; reason?: string; };
        if (hostSnap.closed || !hostSnap.token || !hostSnap.media) {
            throw new Error(hostSnap.reason || "La sala ha terminado o ya no está disponible.");
        }

        const hash = (hostSnap.media.infoHash || extractHashFromMagnet(hostSnap.media.magnetUri) || "").toLowerCase();
        const trackers = (hostSnap.media.trackers && hostSnap.media.trackers.length > 0)
            ? hostSnap.media.trackers
            : extractTrackersFromMagnet(hostSnap.media.magnetUri);
        const fileIdx = typeof hostSnap.media.fileIdx === "number" ? hostSnap.media.fileIdx : 0;

        let localSourceUrl = "";
        if (hash) {
            localSourceUrl = await resolveStreamPlaybackUrl({
                addonName: "Stremio",
                infoHash: hash,
                fileIdx,
                sources: trackers
            });
            await warmTorrentStream(localSourceUrl, signal);
        } else if (
            hostSnap.media.sourceUrl &&
            /^https?:\/\//i.test(hostSnap.media.sourceUrl) &&
            !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(hostSnap.media.sourceUrl)
        ) {
            localSourceUrl = hostSnap.media.sourceUrl;
        } else {
            throw new Error("El host no compartió un torrent ni una fuente directa accesible.");
        }
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");

        this.closeActiveRoom();
        const localToken = generateToken(10);
        const pipeline = new SharedHlsPipeline();
        pipeline.setLanguagePriorities(this.subtitlePriorityLangs[0], this.subtitlePriorityLangs[1]);
        const remoteClockOffsetMs = Date.now() - Number(hostSnap.serverNowMs || Date.now());
        const remoteSync: RemoteHostSync = {
            origin,
            token: hostToken,
            viewerId: `v_plug_${generateToken(6)}`,
            viewerName: viewerName || "Espectador",
            abort: new AbortController(),
            latestRemoteSnap: hostSnap,
            remoteClockOffsetMs,
            seekInFlight: false,
            seekQueued: false
        };

        const room: CinemaRoom = {
            token: localToken,
            roomCode: hostSnap.roomCode || generateRoomCode(),
            hostSecret: generateToken(16),
            hostName: hostSnap.hostName || "Host",
            streamMode: "torrent-direct",
            isMirror: true,
            remoteHost: remoteSync,
            media: {
                ...hostSnap.media,
                sourceUrl: localSourceUrl,
                infoHash: hash || hostSnap.media.infoHash,
                fileIdx: hash ? fileIdx : hostSnap.media.fileIdx,
                trackers
            },
            pipeline,
            paused: Boolean(hostSnap.paused),
            baseTimeSec: this.computeRemoteExpected(remoteSync, hostSnap),
            playbackRate: Number(hostSnap.playbackRate || 1),
            updatedAtMs: Date.now(),
            revision: 1,
            allowAllControl: Boolean(hostSnap.allowAllControl),
            p2pEnabled: false,
            seekBarrierSeq: 0,
            seekBarrier: null,
            clients: new Map(),
            externalSubMap: new Map()
        };
        pipeline.setCursorProvider(() => ({
            cursorSec: this.computeExpectedTime(room),
            paused: room.paused
        }));
        this.rooms.set(localToken, room);
        this.activeRoomToken = localToken;

        const subsPromise = this.attachSubsAsync(
            room,
            { type: room.media!.type, id: room.media!.id },
            localSourceUrl
        );

        const initialTargetSec = this.computeRemoteExpected(remoteSync, hostSnap);
        const hlsInfo = await pipeline.start(localSourceUrl, initialTargetSec, undefined, signal);
        if (signal?.aborted) {
            this.closeRoomByToken(localToken, "Cancelado");
            throw new Error("__CINEMACORD_CANCELLED__");
        }

        const quickSubs = await Promise.race([
            subsPromise,
            new Promise<null>(resolve => setTimeout(() => resolve(null), 1500))
        ]);
        if (quickSubs) {
            this.populateRoomExternalSubs(room, quickSubs);
        } else {
            void subsPromise.then(subs => {
                if (!subs.length || this.getRoom(room.token) !== room) return;
                this.populateRoomExternalSubs(room, subs);
                room.revision += 1;
                this.broadcast(room, "state", this.getSnapshot(room));
            });
        }

        // Align mirror clock right after local FFmpeg finishes buffering
        room.paused = Boolean(remoteSync.latestRemoteSnap.paused);
        room.baseTimeSec = Math.max(hlsInfo.startOffsetSec, this.computeRemoteExpected(remoteSync));
        room.playbackRate = Number(remoteSync.latestRemoteSnap.playbackRate || 1);
        room.updatedAtMs = Date.now();
        room.revision += 1;

        this.startRemoteSseRelay(room);
        return this.getSnapshot(room);
    }

    private needsMirrorPipelineSeek(room: CinemaRoom, targetSec: number): boolean {
        const hls = room.pipeline.getSessionInfo();
        if (!hls) return true;
        if (hls.mode === "direct-play") return false;
        if (room.pipeline.isSuspendedIdlePaused()) return true;
        const avail = room.pipeline.getAvailableRangeSec();
        if (targetSec < avail.minSec - 0.5) return true;
        if (!avail.ended && targetSec > avail.maxSec + 2.5) return true;
        if (avail.ended && targetSec > avail.maxSec + 0.5) return true;
        return false;
    }

    private triggerMirrorSeek(room: CinemaRoom) {
        const remote = room.remoteHost;
        if (!remote || this.getRoom(room.token) !== room) return;
        if (remote.seekInFlight) {
            remote.seekQueued = true;
            return;
        }
        remote.seekInFlight = true;
        void (async () => {
            try {
                do {
                    remote.seekQueued = false;
                    const targetSec = this.computeRemoteExpected(remote);
                    this.broadcast(room, "seeking", { targetSec });
                    const res = await room.pipeline.seek(targetSec);
                    if (!res || this.getRoom(room.token) !== room || remote.abort.signal.aborted) break;
                    const latest = remote.latestRemoteSnap;
                    room.paused = Boolean(latest?.paused);
                    room.playbackRate = Number(latest?.playbackRate || 1);
                    room.allowAllControl = Boolean(latest?.allowAllControl);
                    room.baseTimeSec = Math.max(res.startOffsetSec, this.computeRemoteExpected(remote));
                    room.updatedAtMs = Date.now();
                    room.revision += 1;
                    this.broadcast(room, "state", this.getSnapshot(room));
                } while (remote.seekQueued && !remote.abort.signal.aborted);
            } catch {
                // Retry or resync on next heartbeat/tick
            } finally {
                remote.seekInFlight = false;
            }
        })();
    }

    private syncMirrorToRemoteState(room: CinemaRoom, remoteSnap: CinemaRoomSnapshot) {
        const remote = room.remoteHost;
        if (!remote || this.getRoom(room.token) !== room) return;
        remote.remoteClockOffsetMs = Math.round(remote.remoteClockOffsetMs * 0.5 + (Date.now() - Number(remoteSnap.serverNowMs || Date.now())) * 0.5);
        remote.latestRemoteSnap = remoteSnap;
        room.allowAllControl = Boolean(remoteSnap.allowAllControl);
        room.playbackRate = Number(remoteSnap.playbackRate || 1);
        room.viewersOverride = Math.max(1, Number(remoteSnap.viewers || 1));
        if (Array.isArray(remoteSnap.viewerList)) {
            room.viewerListOverride = remoteSnap.viewerList;
        }

        const targetExpected = this.computeRemoteExpected(remote, remoteSnap);
        if (this.needsMirrorPipelineSeek(room, targetExpected)) {
            room.paused = Boolean(remoteSnap.paused);
            room.baseTimeSec = targetExpected;
            room.updatedAtMs = Date.now();
            this.triggerMirrorSeek(room);
            return;
        }
        if (remote.seekInFlight) return;
        room.paused = Boolean(remoteSnap.paused);
        room.baseTimeSec = targetExpected;
        room.updatedAtMs = Date.now();
        room.revision += 1;
        this.broadcast(room, "state", this.getSnapshot(room));
    }

    private async fetchAndSyncRemoteState(room: CinemaRoom) {
        const remote = room.remoteHost;
        if (!remote || remote.abort.signal.aborted) return;
        try {
            const resp = await fetch(`${remote.origin}/api/room/${encodeURIComponent(remote.token)}/state`, {
                cache: "no-store",
                signal: AbortSignal.any([remote.abort.signal, AbortSignal.timeout(6000)])
            });
            if (resp.status === 404 || resp.status === 410) {
                const body = await resp.json().catch(() => null) as { reason?: string; } | null;
                this.noteRemoteMiss(room, body?.reason);
                return;
            }
            if (!resp.ok) return;
            this.remoteMissStreak.delete(room.token);
            const snap = await resp.json() as CinemaRoomSnapshot & { closed?: boolean; reason?: string; };
            if (snap?.closed) {
                this.closeRoomByToken(room.token, snap.reason || "El host ha terminado la sesión.");
                return;
            }
            if (snap?.token) {
                this.syncMirrorToRemoteState(room, snap);
            }
        } catch { /* ignore transient */ }
    }

    private startRemoteSseRelay(room: CinemaRoom) {
        const remote = room.remoteHost;
        if (!remote) return;
        void (async () => {
            const sseUrl = `${remote.origin}/api/room/${encodeURIComponent(remote.token)}/events?viewerId=${encodeURIComponent(remote.viewerId)}&name=${encodeURIComponent(remote.viewerName)}`;
            while (!remote.abort.signal.aborted && this.getRoom(room.token) === room) {
                try {
                    const resp = await fetch(sseUrl, {
                        headers: { Accept: "text/event-stream" },
                        signal: remote.abort.signal
                    });
                    if (!resp.ok || !resp.body) {
                        if (resp.status === 404 || resp.status === 410) {
                            if (this.noteRemoteMiss(room, "El host ha terminado la sesión.")) return;
                            throw new Error(`SSE HTTP ${resp.status}`);
                        }
                        throw new Error(`SSE HTTP ${resp.status}`);
                    }
                    this.remoteMissStreak.delete(room.token);
                    const decoder = new TextDecoder();
                    let buf = "";
                    for await (const chunk of resp.body as AsyncIterable<Uint8Array>) {
                        if (remote.abort.signal.aborted || this.getRoom(room.token) !== room) return;
                        buf += decoder.decode(chunk, { stream: true });
                        let sepIdx = buf.search(/\r?\n\r?\n/);
                        while (sepIdx >= 0) {
                            const block = buf.slice(0, sepIdx);
                            const match = buf.slice(sepIdx).match(/^\r?\n\r?\n/);
                            buf = buf.slice(sepIdx + (match ? match[0].length : 2));
                            sepIdx = buf.search(/\r?\n\r?\n/);

                            let evName = "message";
                            const dataLines: string[] = [];
                            for (const rawLine of block.split(/\r?\n/)) {
                                if (!rawLine || rawLine.startsWith(":")) continue;
                                if (rawLine.startsWith("event:")) evName = rawLine.slice(6).trim();
                                else if (rawLine.startsWith("data:")) dataLines.push(rawLine.slice(5).trimStart());
                            }
                            if (!dataLines.length) continue;
                            const rawData = dataLines.join("\n");
                            let parsed: any = null;
                            try { parsed = JSON.parse(rawData); } catch { continue; }

                            if (evName === "closed") {
                                this.closeRoomByToken(room.token, parsed?.reason || "El host ha terminado la sesión.");
                                return;
                            }
                            if (evName === "seeking") {
                                const sec = Number(parsed?.targetSec || 0);
                                room.paused = true;
                                this.broadcast(room, "seeking", { targetSec: sec });
                            } else if (evName === "state" && parsed?.token) {
                                this.syncMirrorToRemoteState(room, parsed as CinemaRoomSnapshot);
                            } else if (evName === "tick" && parsed) {
                                const exp = Math.max(0, Number(parsed.expectedTimeSec || 0));
                                remote.latestRemoteSnap = {
                                    ...remote.latestRemoteSnap,
                                    paused: Boolean(parsed.paused),
                                    baseTimeSec: exp,
                                    expectedTimeSec: exp,
                                    playbackRate: Number(parsed.playbackRate || 1),
                                    serverNowMs: Date.now()
                                };
                                remote.remoteClockOffsetMs = 0;
                                if (this.needsMirrorPipelineSeek(room, exp) && !remote.seekInFlight) {
                                    this.triggerMirrorSeek(room);
                                } else if (!remote.seekInFlight) {
                                    room.paused = Boolean(parsed.paused);
                                    room.baseTimeSec = exp;
                                    room.playbackRate = Number(parsed.playbackRate || 1);
                                    room.updatedAtMs = Date.now();
                                    const tickSnap = this.getSnapshot(room);
                                    this.broadcast(room, "tick", {
                                        epoch: room.pipeline.getSessionInfo()?.epoch || 0,
                                        expectedTimeSec: tickSnap.expectedTimeSec,
                                        paused: tickSnap.paused,
                                        playbackRate: tickSnap.playbackRate,
                                        serverNowMs: tickSnap.serverNowMs
                                    });
                                }
                            } else if (evName === "peer_join" || evName === "peer_leave") {
                                if (typeof parsed?.viewers === "number") {
                                    room.viewersOverride = Math.max(1, parsed.viewers);
                                    this.broadcast(room, evName, parsed);
                                }
                            } else if (evName === "hb" && typeof parsed?.rev === "number") {
                                if (parsed.rev !== remote.latestRemoteSnap.revision) {
                                    void this.fetchAndSyncRemoteState(room);
                                }
                            }
                        }
                    }
                } catch {
                    if (remote.abort.signal.aborted || this.getRoom(room.token) !== room) return;
                }
                if (remote.abort.signal.aborted || this.getRoom(room.token) !== room) return;
                await new Promise(r => setTimeout(r, 1500));
                await this.fetchAndSyncRemoteState(room);
            }
        })();
    }

    public async startDirectSource(
        room: CinemaRoom,
        title: string,
        sourceUrl: string
    ): Promise<CinemaRoomSnapshot> {
        room.media = {
            id: "direct",
            type: "movie",
            title,
            sourceUrl
        };
        room.externalSubMap.clear();
        const hlsInfo = await room.pipeline.start(sourceUrl, 0);
        room.paused = false;
        room.baseTimeSec = hlsInfo.startOffsetSec;
        room.updatedAtMs = Date.now();
        room.revision += 1;
        const snap = this.getSnapshot(room);
        this.broadcast(room, "state", snap);
        return snap;
    }

    private clearSeekBarrier(room: CinemaRoom) {
        if (room.seekBarrier?.timer) {
            clearTimeout(room.seekBarrier.timer);
        }
        room.seekBarrier = null;
    }

    private releaseSeekBarrier(room: CinemaRoom, barrierId: number) {
        const barrier = room.seekBarrier;
        if (!barrier || barrier.id !== barrierId) return;
        if (this.getRoom(room.token) !== room) return;
        this.clearSeekBarrier(room);
        room.pendingSeekResumePaused = null;
        room.paused = barrier.resumePaused;
        room.baseTimeSec = barrier.targetSec;
        room.updatedAtMs = Date.now();
        room.revision += 1;
        this.broadcast(room, "state", this.getSnapshot(room));
    }

    private checkSeekBarrierComplete(room: CinemaRoom) {
        const barrier = room.seekBarrier;
        if (!barrier) return;
        const allReady = Array.from(barrier.expectedIds).every(id => barrier.readyIds.has(id) || !room.clients.has(id));
        if (allReady) {
            this.releaseSeekBarrier(room, barrier.id);
        }
    }

    public async applyPlaybackAction(
        room: CinemaRoom,
        action: "play" | "pause" | "seek" | "seek_ready" | "set_profile" | "rate" | "toggle_control" | "toggle_p2p" | "compat_transcode" | "switch_audio" | "host_tick",
        payload: { timeSec?: number; rate?: number; allowAllControl?: boolean; p2pEnabled?: boolean; audioIndex?: number; paused?: boolean; epoch?: number; barrierId?: number; viewerId?: string; name?: string; avatar?: string; }
    ): Promise<CinemaRoomSnapshot> {
        if (action === "set_profile") {
            const vid = String(payload.viewerId || "").trim();
            const client = vid ? room.clients.get(vid) : undefined;
            if (client) {
                if (typeof payload.name === "string" && payload.name.trim()) {
                    client.name = sanitizeViewerName(payload.name, client.name);
                }
                if (typeof payload.avatar === "string") {
                    client.avatar = sanitizeViewerAvatar(payload.avatar);
                }
                const viewerList = this.getViewerList(room);
                this.broadcast(room, "viewers", { viewers: viewerList.length, viewerList });
            }
            return this.getSnapshot(room);
        }

        if (room.isMirror && room.remoteHost && (action === "play" || action === "pause" || action === "seek" || action === "rate")) {
            try {
                await fetch(`${room.remoteHost.origin}/api/room/${encodeURIComponent(room.remoteHost.token)}/action`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action, timeSec: payload.timeSec, rate: payload.rate }),
                    signal: AbortSignal.timeout(8000)
                });
            } catch { /* SSE resync will follow */ }
            return this.getSnapshot(room);
        }

        if (action === "seek_ready") {
            const barrier = room.seekBarrier;
            const reqId = Number(payload.barrierId || 0);
            const vid = String(payload.viewerId || "").trim();
            if (barrier && barrier.id === reqId && vid) {
                barrier.readyIds.add(vid);
                this.broadcast(room, "barrier", {
                    id: barrier.id,
                    readyCount: barrier.readyIds.size,
                    totalCount: Math.max(1, barrier.expectedIds.size)
                });
                this.checkSeekBarrierComplete(room);
            }
            return this.getSnapshot(room);
        }

        const nowMs = Date.now();
        const currentExpected = this.computeExpectedTime(room, nowMs);

        if (action === "host_tick") {
            if (room.seekBarrier || typeof room.pendingSeekResumePaused === "boolean") {
                return this.getSnapshot(room);
            }
            const hls = room.pipeline.getSessionInfo();
            if (typeof payload.epoch === "number" && hls && payload.epoch !== hls.epoch) {
                return this.getSnapshot(room);
            }
            // Never let host_tick flip room.paused (only explicit play/pause actions may toggle paused, so PiP mount/unmount never toggles pause!)
            if (!room.paused && typeof payload.timeSec === "number" && Number.isFinite(payload.timeSec)) {
                room.baseTimeSec = Math.max(0, payload.timeSec);
                room.updatedAtMs = nowMs;
            }
            const tickSnap = this.getSnapshot(room);
            // Broadcast lightweight tick only (no revision bump / no full UI reload)
            this.broadcast(room, "tick", {
                epoch: hls?.epoch || 0,
                expectedTimeSec: tickSnap.expectedTimeSec,
                paused: tickSnap.paused,
                playbackRate: tickSnap.playbackRate,
                serverNowMs: tickSnap.serverNowMs
            });
            return tickSnap;
        }

        if (action === "switch_audio") {
            const audioIdx = Math.max(0, Math.floor(Number(payload.audioIndex) || 0));
            if (room.media?.sourceUrl) {
                this.clearSeekBarrier(room);
                room.baseTimeSec = currentExpected;
                room.updatedAtMs = nowMs;
                this.broadcast(room, "seeking", { targetSec: currentExpected, clearCache: true });
                const res = await room.pipeline.switchAudio(audioIdx, currentExpected);
                if (!res) return this.getSnapshot(room);
                room.baseTimeSec = res.startOffsetSec;
                room.updatedAtMs = Date.now();
                room.revision += 1;
            } else {
                return this.getSnapshot(room);
            }
        } else if (action === "compat_transcode") {
            const hls = room.pipeline.getSessionInfo();
            if (!room.pipeline.isCompatForced() && hls && hls.mode !== "transcode-1080p" && room.media?.sourceUrl) {
                this.clearSeekBarrier(room);
                room.baseTimeSec = currentExpected;
                room.updatedAtMs = nowMs;
                this.broadcast(room, "seeking", { targetSec: currentExpected, clearCache: true });
                const compatRes = await room.pipeline.forceCompatMode(currentExpected);
                if (!compatRes) return this.getSnapshot(room);
                room.baseTimeSec = compatRes.startOffsetSec;
                room.updatedAtMs = Date.now();
                room.revision += 1;
            } else {
                return this.getSnapshot(room);
            }
        } else if (action === "play") {
            this.clearSeekBarrier(room);
            room.pendingSeekResumePaused = null;
            const playAt = typeof payload.timeSec === "number" && Number.isFinite(payload.timeSec)
                ? Math.max(0, payload.timeSec)
                : currentExpected;
            if (room.pipeline.isSuspendedIdlePaused() && room.media?.sourceUrl) {
                const avail = room.pipeline.getAvailableRangeSec();
                const hasAhead = avail.ended || (avail.maxSec - playAt >= 20);
                if (!hasAhead) {
                    const seekRes = await room.pipeline.seek(playAt);
                    if (!seekRes) return this.getSnapshot(room);
                }
            }
            room.baseTimeSec = playAt;
            room.paused = false;
            room.updatedAtMs = Date.now();
            room.revision += 1;
        } else if (action === "pause") {
            this.clearSeekBarrier(room);
            room.pendingSeekResumePaused = null;
            room.baseTimeSec = typeof payload.timeSec === "number" && Number.isFinite(payload.timeSec)
                ? Math.max(0, payload.timeSec)
                : currentExpected;
            room.paused = true;
            room.updatedAtMs = nowMs;
            room.revision += 1;
        } else if (action === "rate") {
            room.baseTimeSec = currentExpected;
            room.playbackRate = Math.min(2, Math.max(0.5, Number(payload.rate) || 1));
            room.updatedAtMs = nowMs;
            room.revision += 1;
        } else if (action === "toggle_control") {
            room.allowAllControl = Boolean(payload.allowAllControl);
            room.revision += 1;
        } else if (action === "toggle_p2p") {
            room.p2pEnabled = Boolean(payload.p2pEnabled);
            room.revision += 1;
        } else if (action === "seek") {
            const targetSec = Math.max(0, Number(payload.timeSec) || 0);
            const resumePaused = typeof room.pendingSeekResumePaused === "boolean"
                ? room.pendingSeekResumePaused
                : (room.seekBarrier ? room.seekBarrier.resumePaused : room.paused);
            room.pendingSeekResumePaused = resumePaused;
            this.clearSeekBarrier(room);
            const barrierId = ++room.seekBarrierSeq;

            // Immediately abort any prior in-flight keyframe probe / FFmpeg seek so rapid clicks never hammer Stremio
            room.pipeline.abortPendingSpawn();

            // Immediately pause room and notify ALL clients to lock controls & flush stale caches
            room.paused = true;
            room.baseTimeSec = targetSec;
            room.updatedAtMs = Date.now();
            this.broadcast(room, "seeking", { targetSec, barrierId, clearCache: true });

            // Brief server-side burst coalescing (140ms): if another seek arrives right away, skip launching FFmpeg for the superseded minute!
            await new Promise(r => setTimeout(r, 140));
            if (room.seekBarrierSeq !== barrierId || this.getRoom(room.token) !== room) {
                return this.getSnapshot(room);
            }

            const hls = room.pipeline.getSessionInfo();
            const avail = room.pipeline.getAvailableRangeSec();
            const isWithinGenerated =
                hls &&
                !room.pipeline.isSuspendedIdlePaused() &&
                targetSec >= avail.minSec + 0.5 &&
                (targetSec <= avail.maxSec - 1.5 || avail.ended);
            const needsPipelineSeek = hls?.mode !== "direct-play" && !isWithinGenerated;
            let finalTargetSec = targetSec;
            if (needsPipelineSeek && room.media?.sourceUrl) {
                let seekRes = null;
                try {
                    seekRes = await room.pipeline.seek(targetSec);
                } catch (seekErr) {
                    // If Stremio's circular RAM buffer (cacheSize=0) or stale selections wedged during seek, reset torrent and retry once!
                    if (room.seekBarrierSeq !== barrierId || this.getRoom(room.token) !== room) {
                        return this.getSnapshot(room);
                    }
                    const wasReset = await resetStremioTorrent(room.media.sourceUrl, room.media.trackers);
                    if (wasReset && room.seekBarrierSeq === barrierId && this.getRoom(room.token) === room) {
                        this.broadcast(room, "seeking", { targetSec, barrierId, clearCache: true });
                        await warmTorrentStream(room.media.sourceUrl, undefined, 256 * 1024, 10_000).catch(() => {});
                        if (room.seekBarrierSeq === barrierId && this.getRoom(room.token) === room) {
                            try {
                                seekRes = await room.pipeline.seek(targetSec);
                            } catch {
                                room.pendingSeekResumePaused = null;
                                room.paused = true;
                                room.revision += 1;
                                this.broadcast(room, "state", this.getSnapshot(room));
                                throw seekErr;
                            }
                        }
                    } else {
                        room.pendingSeekResumePaused = null;
                        room.paused = true;
                        room.revision += 1;
                        this.broadcast(room, "state", this.getSnapshot(room));
                        throw seekErr;
                    }
                }
                if (!seekRes || room.seekBarrierSeq !== barrierId) {
                    // Superseded by a newer seek request; keep latest state untouched
                    return this.getSnapshot(room);
                }
                finalTargetSec = seekRes.startOffsetSec;
            }
            if (room.seekBarrierSeq !== barrierId) {
                return this.getSnapshot(room);
            }

            const finalEpoch = room.pipeline.getSessionInfo()?.epoch || 0;
            room.baseTimeSec = finalTargetSec;
            room.updatedAtMs = Date.now();
            room.revision += 1;

            // Arm synchronized buffer barrier if any clients are connected
            const expectedIds = new Set(room.clients.keys());
            if (expectedIds.size > 0) {
                room.paused = true;
                room.seekBarrier = {
                    id: barrierId,
                    targetSec: finalTargetSec,
                    epoch: finalEpoch,
                    resumePaused,
                    expectedIds,
                    readyIds: new Set(),
                    timer: setTimeout(() => {
                        this.releaseSeekBarrier(room, barrierId);
                    }, 12_000)
                };
            } else {
                room.pendingSeekResumePaused = null;
                room.paused = resumePaused;
            }
        }

        const snap = this.getSnapshot(room);
        this.broadcast(room, "state", snap);
        return snap;
    }

    public attachSseClient(room: CinemaRoom, viewerId: string, name: string, isHost: boolean, res: http.ServerResponse, avatar?: string) {
        res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "Access-Control-Allow-Origin": "*",
            "X-Accel-Buffering": "no"
        });
        try {
            (res as any).flushHeaders?.();
            // 2 KB SSE padding prevents mobile/Cloudflare proxies from buffering initial/small state updates
            res.write(`: ${" ".repeat(2048)}\n\n`);
        } catch { /* ignore */ }

        const cleanName = sanitizeViewerName(name, isHost ? (room.hostName || "Host") : "Invitado");
        const cleanAvatar = sanitizeViewerAvatar(avatar);
        const client: SseClient = {
            viewerId,
            name: cleanName,
            avatar: cleanAvatar,
            isHost,
            res,
            connectedAtMs: Date.now(),
            lastSeenMs: Date.now()
        };
        const prevClient = room.clients.get(viewerId);
        if (prevClient) {
            if (prevClient.keepAlive) {
                clearInterval(prevClient.keepAlive);
                prevClient.keepAlive = undefined;
            }
            try { prevClient.res.end(); } catch { /* ignore */ }
            try { prevClient.res.destroy(); } catch { /* ignore */ }
        }
        room.clients.set(viewerId, client);

        // Send initial room snapshot + existing peers (marking hostPeerId for direct WebRTC segment delivery)
        this.sendEvent(res, "state", this.getSnapshot(room));
        const peerIds = Array.from(room.clients.keys()).filter(id => id !== viewerId);
        const hostPeerId = Array.from(room.clients.values()).find(c => c.isHost)?.viewerId || null;
        this.sendEvent(res, "peers", { peers: peerIds, hostPeerId });
        const joinViewerList = this.getViewerList(room);
        this.broadcast(room, "peer_join", { viewerId, isHost, viewers: joinViewerList.length, viewerList: joinViewerList }, viewerId);

        const cleanupDisconnectedClient = () => {
            if (room.clients.get(viewerId) === client) {
                room.clients.delete(viewerId);
                if (room.seekBarrier) {
                    room.seekBarrier.expectedIds.delete(viewerId);
                    this.checkSeekBarrierComplete(room);
                }
                const leaveViewerList = this.getViewerList(room);
                this.broadcast(room, "peer_leave", { viewerId, viewers: leaveViewerList.length, viewerList: leaveViewerList });
            }
        };

        const keepAlive = setInterval(() => {
            try {
                res.write(": ping\n\n");
                this.sendEvent(res, "hb", {
                    rev: room.revision,
                    epoch: room.pipeline.getSessionInfo()?.epoch || 0
                });
            } catch {
                clearInterval(keepAlive);
                cleanupDisconnectedClient();
            }
        }, 8_000);
        client.keepAlive = keepAlive;

        const onDisconnect = () => {
            clearInterval(keepAlive);
            client.keepAlive = undefined;
            cleanupDisconnectedClient();
        };
        res.on("close", onDisconnect);
        res.on("error", onDisconnect);
    }

    public relaySignal(room: CinemaRoom, fromId: string, toId: string, signal: unknown): boolean {
        const target = room.clients.get(toId);
        if (!target) return false;
        this.sendEvent(target.res, "signal", { from: fromId, signal });
        return true;
    }

    private sendEvent(res: http.ServerResponse, event: string, data: unknown) {
        try {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
            // client disconnected
        }
    }

    private broadcast(room: CinemaRoom, event: string, data: unknown, excludeViewerId?: string) {
        const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const [id, client] of room.clients) {
            if (excludeViewerId && id === excludeViewerId) continue;
            try {
                client.res.write(payload);
            } catch {
                if (client.keepAlive) {
                    clearInterval(client.keepAlive);
                    client.keepAlive = undefined;
                }
                room.clients.delete(id);
                try { client.res.destroy(); } catch { /* ignore */ }
            }
        }
    }
}

export function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage, maxBytes = MAX_SIGNAL_BODY): Promise<T | null> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        req.on("data", (c: Buffer) => {
            total += c.length;
            if (total > maxBytes) {
                reject(new Error("Payload too large"));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on("end", () => {
            if (!chunks.length) return resolve({} as T);
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
            } catch {
                resolve(null);
            }
        });
        req.on("error", reject);
    });
}
