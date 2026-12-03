import { ChildProcess, execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as os from "node:os";
import * as path from "node:path";

import { resolveLanguageName } from "./nativeUtils";
import type {
    AudioTrackMeta,
    HlsSessionInfo,
    PipelineMode,
    ProbedMediaMeta,
    SubtitleTrackMeta
} from "./types";

const REMUX_MAX_BITRATE_BPS = 22_000_000; // <= 22 Mbps -> 0% video CPU remux
const DIRECT_PLAY_MAX_BITRATE_BPS = 16_000_000; // <= 16 Mbps -> 0 FFmpeg Direct Play for MP4/WebM
const TARGET_TRANSCODE_KBPS = 7000;       // 1080p high-quality ~7 Mbps cap for heavy 4K / 40GB files
const HLS_SEGMENT_SECONDS = 2;            // 2s fMP4 segments for fast seeks and smooth MSE playback
const HLS_RING_BUFFER_SEGMENTS = 0;       // 0 + EVENT playlist: cursor-governed pruning keeps last 120s without breaking timestamps
const HLS_KEEP_BEHIND_SEC = 120;          // Always keep 2 minutes behind playback cursor for instant -10s/-30s/-60s rewinds
const HLS_MAX_DISK_BYTES = 350 * 1024 * 1024; // Hard 350 MB disk ceiling in %TEMP% (even on 40 GB / 3h files)
const HLS_AHEAD_HIGH_SEC = 95;            // Build up to 95s of segments ahead at full speed, then pace via loopback proxy
const HLS_AHEAD_LOW_SEC = 75;             // Resume full speed once ahead cushion dips below 75s (~20s cadence keeps HLS EVENT playlist fresh)
const HLS_AHEAD_DISK_HIGH_BYTES = 220 * 1024 * 1024; // Also pace early on ultra-high-bitrate streams to stay well below 350 MB
const HLS_AHEAD_DISK_LOW_BYTES = 175 * 1024 * 1024;
const PACED_KEEPALIVE_MS = 6_000;         // Drip 1 chunk every 6s while paced so FFmpeg's 45s rw_timeout never fires
const HLS_GOVERNOR_TICK_MS = 1_000;       // 1s buffer/pace tick; disk pruning runs every 3rd tick (3s)
const HLS_STALL_TIMEOUT_MS = 26_000;        // Auto-recover if FFmpeg stays stalled longer than HTTP timeout / torrent piece fetch
const IDLE_PAUSE_STOP_MS = 300_000;         // Auto-stop FFmpeg after 5 min continuous pause (resumes seamlessly on play)

const BROWSER_SAFE_VIDEO_CODECS = new Set(["h264", "avc1"]);
const HEVC_VIDEO_CODECS = new Set(["hevc", "h265"]);
const DIRECT_PLAY_VIDEO_CODECS = new Set(["h264", "avc1", "vp8", "vp9"]);
const DIRECT_PLAY_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "vorbis"]);
const TEXT_SUBTITLE_CODECS = new Set([
    "subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "text", "tx3g", "microdvd", "subviewer"
]);

let orphanCleanupDone = false;

export function cleanupOrphanHlsTempDirs(activeWorkDir?: string | null) {
    try {
        const tmp = os.tmpdir();
        const entries = fs.readdirSync(tmp, { withFileTypes: true });
        const now = Date.now();
        for (const ent of entries) {
            if (!ent.isDirectory() || !ent.name.startsWith("cinemacord-hls-")) continue;
            const full = path.join(tmp, ent.name);
            if (activeWorkDir && path.resolve(full) === path.resolve(activeWorkDir)) continue;
            try {
                const st = fs.statSync(full);
                // On initial boot clear all stale temp dirs (>5s old from previous sessions)
                if (now - st.mtimeMs > 5_000) {
                    fs.rmSync(full, { recursive: true, force: true });
                }
            } catch { /* ignore in-use dirs */ }
        }
    } catch { /* ignore */ }
}

function isStandard8BitYuv420(pixFmt?: string, profile?: string): boolean {
    const pf = (pixFmt || "").toLowerCase();
    const prof = (profile || "").toLowerCase();
    if (pf && /10|12|16|422|444|rgb|gbr|p010|p016/i.test(pf)) return false;
    if (prof && /high 10|hi10|4:2:2|4:4:4|main 10/i.test(prof)) return false;
    return true;
}

let allowHevcPassthroughGlobal = true;

export function setAllowHevcPassthrough(enabled: boolean) {
    allowHevcPassthroughGlobal = Boolean(enabled);
}

function selectPrioritizedAudioTracks(tracks: AudioTrackMeta[], maxCount = 3): AudioTrackMeta[] {
    if (tracks.length <= maxCount) return tracks;
    const score = (t: AudioTrackMeta) => {
        let s = 0;
        if (t.isDefault) s += 100;
        if (/^(spa|es|cas|lat|es-419)$/i.test(t.language)) s += 60;
        if (/^(eng|en)$/i.test(t.language)) s += 40;
        if (t.codec === "aac" && t.channels <= 2) s += 20;
        return s;
    };
    return [...tracks].sort((a, b) => score(b) - score(a)).slice(0, maxCount);
}

export type H264EncoderKind = "h264_nvenc" | "h264_qsv" | "h264_amf" | "libx264";

const binaryCache = new Map<string, string>();
let cachedBestEncoder: Promise<H264EncoderKind> | null = null;

function resolveRealPath(p: string): string {
    try { return fs.realpathSync(p); } catch { return p; }
}

export async function findMediaBinary(name: "ffmpeg" | "ffprobe"): Promise<string | null> {
    const cached = binaryCache.get(name);
    if (cached && fs.existsSync(cached)) return cached;
    binaryCache.delete(name);

    const exe = process.platform === "win32" ? `${name}.exe` : name;
    const candidates: string[] = [];

    if (process.platform === "win32") {
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
        candidates.push(
            path.join(localAppData, "Microsoft", "WinGet", "Links", exe),
            path.join(localAppData, "Programs", "ffmpeg", "bin", exe),
            path.join("C:\\", "ffmpeg", "bin", exe),
            path.join("C:\\", "Program Files", "ffmpeg", "bin", exe)
        );
    } else if (process.platform === "darwin") {
        candidates.push(`/opt/homebrew/bin/${exe}`, `/usr/local/bin/${exe}`);
    } else {
        candidates.push(`/usr/bin/${exe}`, `/usr/local/bin/${exe}`, path.join(os.homedir(), ".local", "bin", exe));
    }

    for (const c of candidates) {
        if (fs.existsSync(c)) {
            const real = resolveRealPath(c);
            binaryCache.set(name, real);
            return real;
        }
    }

    const whichCmd = process.platform === "win32" ? "where" : "which";
    const resolved = await new Promise<string | null>(resolve => {
        execFile(whichCmd, [name], { timeout: 3000, windowsHide: true }, (err, stdout) => {
            if (!err && stdout) {
                const first = stdout.trim().split(/\r?\n/)[0]?.trim();
                if (first && fs.existsSync(first)) {
                    resolve(resolveRealPath(first));
                    return;
                }
            }
            resolve(null);
        });
    });

    if (resolved) binaryCache.set(name, resolved);
    return resolved;
}

export async function probeBestH264Encoder(): Promise<H264EncoderKind> {
    if (cachedBestEncoder) return cachedBestEncoder;
    cachedBestEncoder = (async () => {
        const ffmpeg = await findMediaBinary("ffmpeg");
        if (!ffmpeg) return "libx264";

        const candidates: H264EncoderKind[] = ["h264_nvenc", "h264_qsv", "h264_amf"];
        for (const enc of candidates) {
            const ok = await new Promise<boolean>(resolve => {
                execFile(ffmpeg, [
                    "-hide_banner", "-loglevel", "error",
                    "-f", "lavfi", "-i", "color=c=black:s=256x144:d=0.1",
                    "-c:v", enc, "-frames:v", "1", "-f", "null", "-"
                ], { timeout: 4000, windowsHide: true }, err => resolve(!err));
            });
            if (ok) return enc;
        }
        return "libx264";
    })();
    return cachedBestEncoder;
}

function parseFrameRate(raw?: string): number {
    if (!raw) return 24;
    const parts = raw.split("/");
    if (parts.length === 2) {
        const num = Number(parts[0]);
        const den = Number(parts[1]);
        if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
            return Math.min(120, Math.max(12, num / den));
        }
    }
    const val = Number(raw);
    return Number.isFinite(val) && val > 0 ? val : 24;
}

/**
 * Probes the real preceding video keyframe timestamp (in seconds) before `targetSec`.
 * Needed for fast `-noaccurate_seek` remuxing + `-avoid_negative_ts make_zero` so
 * `startOffsetSec` (and synced subtitles) match the actual first decoded frame PTS.
 */
async function probePrecedingKeyframeSec(
    sourceUrl: string,
    targetSec: number,
    signal?: AbortSignal
): Promise<number | null> {
    if (signal?.aborted || targetSec <= 0.5) return null;
    const ffprobe = await findMediaBinary("ffprobe");
    if (!ffprobe || signal?.aborted) return null;

    const winStart = Math.max(0, targetSec - 16);
    const winEnd = targetSec + 0.25;
    const args = [
        "-v", "error",
        "-probesize", "800000",
        "-analyzeduration", "500000",
        "-read_intervals", `${winStart.toFixed(3)}%${winEnd.toFixed(3)}`,
        "-select_streams", "v:0",
        "-show_entries", "packet=pts_time,dts_time,flags",
        "-of", "csv=p=0",
        sourceUrl
    ];

    const stdout = await new Promise<string | null>(resolve => {
        const proc = spawn(ffprobe, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
        const chunks: Buffer[] = [];
        let settled = false;

        const finish = (out: string | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (signal) signal.removeEventListener("abort", onAbort);
            resolve(out);
        };
        const onAbort = () => {
            try { proc.kill("SIGKILL"); } catch {}
            finish(null);
        };
        if (signal) signal.addEventListener("abort", onAbort, { once: true });

        const timer = setTimeout(() => {
            try { proc.kill("SIGKILL"); } catch {}
            finish(null);
        }, 2200);

        proc.stdout?.on("data", (c: Buffer) => chunks.push(c));
        proc.on("error", () => finish(null));
        proc.on("close", code => {
            if (signal?.aborted || code !== 0 || chunks.length === 0) {
                finish(null);
            } else {
                finish(Buffer.concat(chunks).toString("utf8"));
            }
        });
    });

    if (!stdout) return null;
    const lowerBound = Math.max(0, targetSec - 20);
    const upperBound = targetSec + 0.05;
    let bestKf: number | null = null;
    for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const parts = line.split(",");
        const flags = parts[2] || "";
        if (!flags.includes("K")) continue;
        const pts = Number(parts[0]);
        const dts = Number(parts[1]);
        const t = Number.isFinite(pts) ? pts : (Number.isFinite(dts) ? dts : NaN);
        if (!Number.isFinite(t)) continue;
        if (t >= lowerBound && t <= upperBound) {
            if (bestKf === null || t > bestKf) {
                bestKf = t;
            }
        }
    }
    return bestKf;
}

export async function probeMediaSource(sourceUrl: string, signal?: AbortSignal): Promise<ProbedMediaMeta> {
    if (signal?.aborted) {
        throw new Error("__CINEMACORD_CANCELLED__");
    }
    const ffprobe = await findMediaBinary("ffprobe");
    if (!ffprobe) {
        throw new Error("ffprobe no encontrado. Instala FFmpeg para iniciar el Modo Cine.");
    }

    const args = [
        "-v", "quiet",
        "-probesize", "5000000",
        "-analyzeduration", "3000000",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        sourceUrl
    ];

    const stdout = await new Promise<string>((resolve, reject) => {
        const proc = spawn(ffprobe, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        const chunks: Buffer[] = [];
        let settled = false;

        const finish = (err?: Error, out?: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (signal) signal.removeEventListener("abort", onAbort);
            if (err) reject(err);
            else resolve(out || "");
        };

        const onAbort = () => {
            try { proc.kill("SIGKILL"); } catch {}
            finish(new Error("__CINEMACORD_CANCELLED__"));
        };
        if (signal) signal.addEventListener("abort", onAbort, { once: true });

        const timer = setTimeout(() => {
            try { proc.kill("SIGKILL"); } catch {}
            finish(new Error("ffprobe agotó el tiempo de espera (12s) analizando el stream."));
        }, 12_000);

        proc.stdout?.on("data", (c: Buffer) => chunks.push(c));
        proc.on("error", err => finish(new Error(`ffprobe falló: ${err.message}`)));
        proc.on("close", code => {
            if (signal?.aborted) {
                finish(new Error("__CINEMACORD_CANCELLED__"));
            } else if (code === 0 && chunks.length > 0) {
                finish(undefined, Buffer.concat(chunks).toString("utf8"));
            } else {
                finish(new Error(`ffprobe falló con código ${code ?? "null"}`));
            }
        });
    });

    const parsed = JSON.parse(stdout) as {
        format?: { duration?: string; bit_rate?: string; size?: string; format_name?: string; };
        streams?: Array<{
            index: number;
            codec_type?: string;
            codec_name?: string;
            profile?: string;
            pix_fmt?: string;
            width?: number;
            height?: number;
            bit_rate?: string;
            channels?: number;
            avg_frame_rate?: string;
            r_frame_rate?: string;
            disposition?: { default?: number; };
            tags?: Record<string, string>;
        }>;
    };

    const streams = parsed.streams || [];
    const videoStream = streams.find(s => s.codec_type === "video");
    const duration = Number(parsed.format?.duration || 0) || 0;
    const formatBitrate = Number(parsed.format?.bit_rate || 0) || 0;
    const sizeBytes = Number(parsed.format?.size || 0) || 0;
    const estimatedBitrate = formatBitrate || (duration > 0 && sizeBytes > 0 ? (sizeBytes * 8) / duration : 0);

    const audioTracks: AudioTrackMeta[] = [];
    const subtitleTracks: SubtitleTrackMeta[] = [];
    let audioIdx = 0;
    let subIdx = 0;

    for (const s of streams) {
        const lang = (s.tags?.language || s.tags?.LANGUAGE || "und").toLowerCase();
        const title = s.tags?.title || s.tags?.TITLE || "";
        const langName = resolveLanguageName(lang, title);

        if (s.codec_type === "audio") {
            const channels = s.channels || 2;
            const chLabel = channels >= 6 ? "5.1" : channels === 2 ? "2.0" : `${channels}ch`;
            const label = title ? `${langName} · ${title}` : `${langName} (${chLabel})`;
            audioTracks.push({
                index: audioIdx,
                streamIndex: s.index,
                label,
                language: lang,
                languageName: langName,
                codec: (s.codec_name || "aac").toLowerCase(),
                channels,
                isDefault: Boolean(s.disposition?.default) || audioIdx === 0
            });
            audioIdx++;
        } else if (s.codec_type === "subtitle") {
            const codec = (s.codec_name || "").toLowerCase();
            if (TEXT_SUBTITLE_CODECS.has(codec)) {
                subtitleTracks.push({
                    id: `emb_${subIdx}`,
                    index: subIdx,
                    label: title ? `${langName} · ${title}` : langName,
                    language: lang,
                    languageName: langName,
                    origin: "embedded",
                    codec,
                    isDefault: Boolean(s.disposition?.default)
                });
            }
            subIdx++;
        }
    }

    return {
        duration,
        width: videoStream?.width || 1920,
        height: videoStream?.height || 1080,
        bitrateBps: estimatedBitrate,
        videoCodec: (videoStream?.codec_name || "h264").toLowerCase(),
        videoProfile: (videoStream?.profile || "").toLowerCase() || undefined,
        videoPixFmt: (videoStream?.pix_fmt || "").toLowerCase() || undefined,
        formatName: (parsed.format?.format_name || "").toLowerCase(),
        fps: parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
        audioTracks,
        subtitleTracks
    };
}

/**
 * Single Shared HLS/fMP4 Multi-Audio Pipeline:
 * - Runs ONE FFmpeg process on the host for the entire room (20+ viewers).
 * - Video and each audio track are generated as separate fMP4 HLS playlists aligned to the exact same PTS/DTS.
 * - Clients download ONLY the audio track they select (0 wasted bandwidth for unused languages).
 * - Segments (4s) are stored in an ephemeral ring buffer directory and served directly from memory/disk cache.
 */
export function canonicalLanguageName(raw: string, fallbackTitle?: string): string {
    const candidates = [String(raw || "").trim(), String(fallbackTitle || "").trim()].filter(Boolean);
    const table: Array<[RegExp, string]> = [
        [/\b(spa|spn|spl|es|es-[a-z]{2,4}|esp|castellano|espa[nñ]ol|spanish|latino|lat)\b/i, "Español"],
        [/\b(eng|en|en-[a-z]{2,4}|english|ingl[eé]s)\b/i, "English"],
        [/\b(cat|ca|catal[aà]n?)\b/i, "Català"],
        [/\b(ara|ar|arabic|[aá]rabe)\b/i, "العربية"],
        [/\b(por|pt|pob|pt-br|pt-pt|portugu[eê]s|portuguese)\b/i, "Português"],
        [/\b(fre|fra|fr|french|franc[eé]s)\b/i, "Français"],
        [/\b(ger|deu|de|german|alem[aá]n)\b/i, "Deutsch"],
        [/\b(ita|it|italian|italiano)\b/i, "Italiano"],
        [/\b(jpn|ja|japanese|japon[eé]s)\b|日本語/i, "日本語"],
        [/\b(kor|ko|korean|coreano)\b|한국어/i, "한국어"],
        [/\b(chi|zho|zht|zh|chinese|chino)\b|中文/i, "中文"],
        [/\b(rus|ru|russian|ruso)\b|Русский/i, "Русский"],
        [/\b(ces|cze|cs|czech|checo)\b/i, "Čeština"],
        [/\b(dan|da|danish|dan[eé]s)\b/i, "Dansk"],
        [/\b(ell|gre|el|greek|griego)\b/i, "Ελληνικά"],
        [/\b(eus|baq|eu|basque|euskara|vasco)\b/i, "Euskara"],
        [/\b(fin|fi|finnish|fin[eé]s)\b/i, "Suomi"],
        [/\b(glg|gl|galician|galego|gallego)\b/i, "Galego"],
        [/\b(heb|he|hebrew|hebreo)\b/i, "עברית"],
        [/\b(hun|hu|hungarian|h[uú]ngaro)\b/i, "Magyar"],
        [/\b(nld|dut|nl|dutch|neerland[eé]s|holand[eé]s)\b/i, "Nederlands"],
        [/\b(nor|nob|nno|no|nb|norwegian|noruego)\b/i, "Norsk"],
        [/\b(pol|pl|polish|polaco)\b/i, "Polski"],
        [/\b(ron|rum|ro|romanian|rumano)\b/i, "Română"],
        [/\b(swe|sv|swedish|sueco)\b/i, "Svenska"],
        [/\b(tur|tr|turkish|turco)\b/i, "Türkçe"],
        [/\b(ukr|uk|ukrainian|ucraniano)\b/i, "Українська"],
        [/\b(ind|id|indonesian|indonesio)\b/i, "Indonesia"],
        [/\b(tha|th|thai|tailand[eé]s)\b/i, "ไทย"],
        [/\b(vie|vi|vietnamese|vietnamita)\b/i, "Tiếng Việt"]
    ];
    for (const s of candidates) {
        for (const [re, name] of table) {
            if (re.test(s)) return name;
        }
    }
    return candidates[0] || "Otros";
}

function pickPreferredAudioTrack(tracks: AudioTrackMeta[], priority1: string, priority2: string): AudioTrackMeta | undefined {
    if (!tracks.length) return undefined;
    const pickInLang = (targetCanon: string): AudioTrackMeta | undefined => {
        if (!targetCanon || targetCanon === "none") return undefined;
        const matches = tracks.filter(t => {
            const c1 = canonicalLanguageName(t.language, t.languageName);
            if (c1 === targetCanon) return true;
            const c2 = canonicalLanguageName(t.label);
            return c2 === targetCanon;
        });
        if (!matches.length) return undefined;
        return [...matches].sort((a, b) => {
            const aComm = /\b(commentary|comentarios|audio\s*description|descriptive|audiodescripci[oó]n)\b/i.test(a.label) ? 1 : 0;
            const bComm = /\b(commentary|comentarios|audio\s*description|descriptive|audiodescripci[oó]n)\b/i.test(b.label) ? 1 : 0;
            if (aComm !== bComm) return aComm - bComm;
            if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
            return a.index - b.index;
        })[0];
    };
    const hit1 = pickInLang(priority1);
    if (hit1) return hit1;
    if (priority2 !== priority1) {
        const hit2 = pickInLang(priority2);
        if (hit2) return hit2;
    }
    // Neither Priority 1 nor Priority 2 exists -> pick the first audio track of the file
    return tracks[0];
}

export class SharedHlsPipeline {
    private proc: ChildProcess | null = null;
    private activeSpawnAbort: AbortController | null = null;
    private activeSubProcs = new Set<ChildProcess>();
    private workDir: string | null = null;
    private sourceUrl: string | null = null;
    private meta: ProbedMediaMeta | null = null;
    private extraSubtitles: SubtitleTrackMeta[] = [];
    private subtitleVttCache = new Map<number, Buffer>();
    private epoch = 0;
    private sessionInfo: HlsSessionInfo | null = null;
    private stderrTail: string[] = [];
    private forceCompatH264 = false;
    private selectedAudioIdx = 0;
    private languagePriorities: [string, string] = ["Español", "English"];

    public setLanguagePriorities(priority1?: string, priority2?: string) {
        const p1 = String(priority1 || "").trim() || "Español";
        const p2 = String(priority2 || "").trim() || "English";
        this.languagePriorities = [p1, p2];
    }
    private cursorProvider: (() => { cursorSec: number; paused: boolean; }) | null = null;
    private stallHandler: ((resumeAtSec: number) => void) | null = null;
    private prunedMinSegIdx = 0;
    private minAvailableOffsetSec = 0;
    private suspendedIdlePaused = false;
    private pausedSinceMs = 0;
    private lastGenEndSec = 0;
    private lastGenProgressAtMs = 0;
    private stallRecoverTriggeredForEpoch = -1;
    private pruneTimer: ReturnType<typeof setInterval> | null = null;
    private paceProxyServer: http.Server | null = null;
    private paceProxyPort = 0;
    private paceThrottled = false;
    private lastDiskBytes = 0;
    private activeProxyCleanup = new Set<() => void>();
    private activeProxyControllers = new Set<{ updateThrottle: (throttled: boolean) => void; }>();

    public setCursorProvider(provider: () => { cursorSec: number; paused: boolean; }) {
        this.cursorProvider = provider;
    }

    public setStallHandler(handler: (resumeAtSec: number) => void) {
        this.stallHandler = handler;
    }

    public isCompatForced(): boolean {
        return this.forceCompatH264;
    }

    public isSuspendedIdlePaused(): boolean {
        return this.suspendedIdlePaused;
    }

    public getSessionInfo(): HlsSessionInfo | null {
        return this.sessionInfo ? { ...this.sessionInfo } : null;
    }

    public getAvailableRangeSec(): { minSec: number; maxSec: number; ended: boolean; } {
        const base = Number(this.sessionInfo?.startOffsetSec || 0);
        return {
            minSec: Math.max(base, this.minAvailableOffsetSec),
            maxSec: this.getGeneratedEndSec(),
            ended: this.hasPlaylistEnded()
        };
    }

    public async forceCompatMode(atSec: number): Promise<HlsSessionInfo | null> {
        this.forceCompatH264 = true;
        if (!this.sourceUrl || !this.meta) return null;
        const ffmpeg = await findMediaBinary("ffmpeg");
        if (!ffmpeg) throw new Error("ffmpeg no encontrado.");
        return this.spawnEpoch(ffmpeg, this.sourceUrl, this.meta, Math.max(0, atSec), true);
    }

    public async switchAudio(audioIndex: number, atSec: number): Promise<HlsSessionInfo | null> {
        const nextIdx = Math.max(0, Math.floor(Number(audioIndex) || 0));
        this.selectedAudioIdx = nextIdx;
        if (!this.sourceUrl || !this.meta) return null;
        const ffmpeg = await findMediaBinary("ffmpeg");
        if (!ffmpeg) throw new Error("ffmpeg no encontrado.");
        return this.spawnEpoch(ffmpeg, this.sourceUrl, this.meta, Math.max(0, atSec), true);
    }

    public getGeneratedEndSec(): number {
        const base = Number(this.sessionInfo?.startOffsetSec || 0);
        if (!this.workDir) return base;
        try {
            const videoPlaylist = path.join(this.workDir, "video", "index.m3u8");
            if (!fs.existsSync(videoPlaylist)) return base;
            const content = fs.readFileSync(videoPlaylist, "utf8");
            let total = 0;
            const re = /#EXTINF:([\d.]+)/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(content)) !== null) {
                const v = Number(m[1]);
                if (Number.isFinite(v)) total += v;
            }
            return base + total;
        } catch {
            return base;
        }
    }

    public hasPlaylistEnded(): boolean {
        if (!this.workDir) return false;
        try {
            const videoPlaylist = path.join(this.workDir, "video", "index.m3u8");
            if (!fs.existsSync(videoPlaylist)) return false;
            return fs.readFileSync(videoPlaylist, "utf8").includes("#EXT-X-ENDLIST");
        } catch {
            return false;
        }
    }

    public getSourceUrl(): string | null {
        return this.sourceUrl;
    }

    public setExternalSubtitles(subs: SubtitleTrackMeta[]) {
        this.extraSubtitles = subs;
        if (this.sessionInfo && this.meta) {
            this.sessionInfo.subtitleTracks = [...this.meta.subtitleTracks, ...this.extraSubtitles];
        }
    }

    public async start(
        sourceUrl: string,
        startOffsetSec = 0,
        preProbedMeta?: ProbedMediaMeta,
        signal?: AbortSignal
    ): Promise<HlsSessionInfo> {
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
        if (!orphanCleanupDone) {
            orphanCleanupDone = true;
            cleanupOrphanHlsTempDirs(this.workDir);
        }
        const ffmpeg = await findMediaBinary("ffmpeg");
        if (!ffmpeg) {
            throw new Error("ffmpeg no encontrado. Instala FFmpeg para iniciar el Modo Cine.");
        }

        const isNewSource = this.sourceUrl !== sourceUrl;
        if (isNewSource) {
            this.forceCompatH264 = false;
        }
        const meta = preProbedMeta || (!isNewSource && this.meta ? this.meta : await probeMediaSource(sourceUrl, signal));
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
        this.sourceUrl = sourceUrl;
        this.meta = meta;
        if (isNewSource) {
            const [p1, p2] = this.languagePriorities;
            const preferredAudio = pickPreferredAudioTrack(meta.audioTracks, p1, p2);
            this.selectedAudioIdx = preferredAudio ? preferredAudio.index : 0;
        }
        this.subtitleVttCache.clear();

        const info = await this.spawnEpoch(ffmpeg, sourceUrl, meta, Math.max(0, startOffsetSec), false, signal);
        if (!info) throw new Error("__CINEMACORD_CANCELLED__");
        return info;
    }

    public abortPendingSpawn() {
        if (!this.activeSpawnAbort) return;
        try { this.activeSpawnAbort.abort(); } catch { /* ignore */ }
        this.activeSpawnAbort = null;
        this.killProcessOnly();
    }

    public async seek(targetSec: number): Promise<HlsSessionInfo | null> {
        if (!this.sourceUrl || !this.meta) {
            throw new Error("No hay reproducción activa para hacer seek.");
        }
        const ffmpeg = await findMediaBinary("ffmpeg");
        if (!ffmpeg) {
            throw new Error("ffmpeg no encontrado.");
        }
        return this.spawnEpoch(ffmpeg, this.sourceUrl, this.meta, Math.max(0, targetSec), true);
    }

    private async spawnEpoch(
        ffmpeg: string,
        sourceUrl: string,
        meta: ProbedMediaMeta,
        startOffsetSec: number,
        isSeek: boolean,
        externalSignal?: AbortSignal
    ): Promise<HlsSessionInfo | null> {
        if (externalSignal?.aborted) return null;
        try { this.activeSpawnAbort?.abort(); } catch { /* ignore */ }
        const spawnController = new AbortController();
        this.activeSpawnAbort = spawnController;
        const onExternalAbort = () => { try { spawnController.abort(); } catch { /* ignore */ } };
        if (externalSignal) externalSignal.addEventListener("abort", onExternalAbort, { once: true });

        try {
            this.killProcessOnly();
            this.cleanupWorkDir();

            this.epoch += 1;
            const currentEpoch = this.epoch;
            this.stderrTail = [];
            this.prunedMinSegIdx = 0;
            this.minAvailableOffsetSec = Math.max(0, startOffsetSec);
            this.suspendedIdlePaused = false;
            this.pausedSinceMs = 0;

            const is8Bit420 = isStandard8BitYuv420(meta.videoPixFmt, meta.videoProfile);

            // Tier 1 (Option B): Zero-FFmpeg Direct Play strictly for MP4/MOV/WebM containers (never Matroska MKV / 10-bit)
            const isBrowserContainer = Boolean(
                meta.formatName && (/\b(mp4|mov)\b/i.test(meta.formatName) || (meta.formatName.includes("webm") && !meta.formatName.includes("matroska")))
            );
            const isDirectVideo = DIRECT_PLAY_VIDEO_CODECS.has(meta.videoCodec) && is8Bit420;
            const isSingleDirectAudio = meta.audioTracks.length <= 1 && (
                meta.audioTracks.length === 0 ||
                (DIRECT_PLAY_AUDIO_CODECS.has(meta.audioTracks[0].codec) && meta.audioTracks[0].channels <= 2)
            );
            const canDirectPlay =
                !this.forceCompatH264 &&
                isBrowserContainer &&
                isDirectVideo &&
                isSingleDirectAudio &&
                meta.height <= 1080 &&
                (meta.bitrateBps === 0 || meta.bitrateBps <= DIRECT_PLAY_MAX_BITRATE_BPS);

            if (canDirectPlay) {
                this.sessionInfo = {
                    epoch: currentEpoch,
                    mode: "direct-play",
                    encoder: "direct",
                    videoCodec: meta.videoCodec,
                    videoProfile: meta.videoProfile,
                    videoPixFmt: meta.videoPixFmt,
                    startOffsetSec: 0,
                    durationSec: meta.duration,
                    width: meta.width,
                    height: meta.height,
                    bitrateBps: meta.bitrateBps,
                    audioTracks: meta.audioTracks,
                    subtitleTracks: [...meta.subtitleTracks, ...this.extraSubtitles],
                    ready: true,
                    error: null
                };
                return this.getSessionInfo()!;
            }

            // Tier 2 (Option B): Passthrough Remux (8-bit H.264 + optional HEVC) with lean readrate throttle
            const isHevc = HEVC_VIDEO_CODECS.has(meta.videoCodec);
            const isSafeH264 = BROWSER_SAFE_VIDEO_CODECS.has(meta.videoCodec) && is8Bit420;
            const canRemuxCodec = isSafeH264 || (allowHevcPassthroughGlobal && isHevc);
            const shouldRemux =
                !this.forceCompatH264 &&
                canRemuxCodec &&
                meta.height <= 1080 &&
                (meta.bitrateBps === 0 || meta.bitrateBps <= REMUX_MAX_BITRATE_BPS);

            const mode: PipelineMode = shouldRemux ? "remux" : "transcode-1080p";
            const encoder = mode === "remux" ? "copy" : await probeBestH264Encoder();

            // Universal attempt chain: Remux OR HW CUDA -> HW SW-decode -> libx264 CPU
            const attempts: Array<{ enc: H264EncoderKind | "copy"; cudaHw: boolean; }> = [];
            if (mode === "remux") {
                attempts.push({ enc: "copy", cudaHw: false });
            } else if (encoder === "h264_nvenc") {
                attempts.push({ enc: "h264_nvenc", cudaHw: true }, { enc: "h264_nvenc", cudaHw: false }, { enc: "libx264", cudaHw: false });
            } else if (encoder === "h264_qsv" || encoder === "h264_amf") {
                attempts.push({ enc: encoder, cudaHw: false }, { enc: "libx264", cudaHw: false });
            } else {
                attempts.push({ enc: "libx264", cudaHw: false });
            }

            let lastErr: unknown = null;
            for (const attempt of attempts) {
                if (spawnController.signal.aborted || this.epoch !== currentEpoch) return null;
                try {
                    const res = await this.runHlsFfmpeg(
                        ffmpeg,
                        sourceUrl,
                        meta,
                        startOffsetSec,
                        currentEpoch,
                        mode,
                        attempt.enc,
                        attempt.cudaHw,
                        isSeek,
                        spawnController.signal
                    );
                    if (spawnController.signal.aborted || this.epoch !== currentEpoch) return null;
                    return res;
                } catch (err) {
                    if (spawnController.signal.aborted || this.epoch !== currentEpoch) return null;
                    lastErr = err;
                }
            }
            throw (lastErr instanceof Error ? lastErr : new Error(String(lastErr || "FFmpeg error")));
        } finally {
            if (this.activeSpawnAbort === spawnController) {
                this.activeSpawnAbort = null;
            }
            if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
        }
    }

    private async runHlsFfmpeg(
        ffmpeg: string,
        sourceUrl: string,
        meta: ProbedMediaMeta,
        startOffsetSec: number,
        currentEpoch: number,
        mode: PipelineMode,
        encoder: string,
        useCudaFullHw: boolean,
        isSeek: boolean,
        signal?: AbortSignal
    ): Promise<HlsSessionInfo> {
        if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
        this.killProcessOnly();
        this.cleanupWorkDir();

        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `cinemacord-hls-${currentEpoch}-`));
        this.workDir = workDir;
        this.stderrTail = [];

        // Always use 1 active audio track inside a single muxed fMP4 stream:
        // gives ~10x-25x faster seeks AND guarantees exact A/V lip-sync across all browsers/tablets.
        const chosenAudio = meta.audioTracks.find(t => t.index === this.selectedAudioIdx)
            || meta.audioTracks.find(t => t.isDefault)
            || meta.audioTracks[0]
            || null;
        if (chosenAudio) this.selectedAudioIdx = chosenAudio.index;
        const activeAudioTracks = chosenAudio ? [chosenAudio] : [];
        const useSingleMuxed = true;
        const args: string[] = [
            "-hide_banner",
            "-loglevel", "warning",
            "-fflags", "+discardcorrupt+fastseek",
            "-avoid_negative_ts", "make_zero"
        ];

        const proxyPort = await this.ensurePaceProxy();
        if (signal?.aborted || this.epoch !== currentEpoch) {
            throw new Error("__CINEMACORD_CANCELLED__");
        }
        const pacedInputUrl = `http://127.0.0.1:${proxyPort}/media/${currentEpoch}`;
        this.paceThrottled = false;

        // Always route FFmpeg through our demand-paced loopback proxy:
        // - Unthrottled full speed while building up to 100s ahead of cursor (avoids FFmpeg 8's -readrate bug that sleeps 5-20s on sparse embedded subtitle streams)
        // - Clean TCP backpressure pacing once >=100s buffered ahead so Stremio cacheSize=0 and %TEMP% disk usage stay lean
        args.push(
            "-seekable", "1",
            "-rw_timeout", "45000000",
            "-reconnect", "1",
            "-reconnect_streamed", "1",
            "-reconnect_on_network_error", "1",
            "-reconnect_on_http_error", "4xx,5xx",
            "-reconnect_delay_max", "2"
        );

        let effectiveStartSec = startOffsetSec;
        if (mode === "remux" && startOffsetSec > 0.5) {
            const kfSec = await probePrecedingKeyframeSec(sourceUrl, startOffsetSec, signal);
            if (signal?.aborted || this.epoch !== currentEpoch) {
                throw new Error("__CINEMACORD_CANCELLED__");
            }
            if (kfSec !== null && Number.isFinite(kfSec) && kfSec >= 0) {
                effectiveStartSec = kfSec;
            }
        }

        // Fast input seek BEFORE -i for instant seek responsiveness
        if (effectiveStartSec > 0.5) {
            if (mode === "remux") {
                args.push("-noaccurate_seek");
                // Offset +40ms past probed keyframe PTS so container timebase rounding never lands on the prior keyframe
                const seekTarget = effectiveStartSec < startOffsetSec ? effectiveStartSec + 0.04 : effectiveStartSec;
                args.push("-ss", seekTarget.toFixed(3));
            } else {
                args.push("-ss", effectiveStartSec.toFixed(3));
            }
        }

        // Media already probed via ffprobe: compact probe; pacing is handled cleanly by our loopback proxy (never -readrate)
        args.push(
            "-analyzeduration", isSeek ? "400000" : "800000",
            "-probesize", isSeek ? "500000" : "1000000"
        );

        if (mode === "transcode-1080p" && useCudaFullHw) {
            args.push("-hwaccel", "cuda", "-hwaccel_output_format", "cuda");
        }

        args.push("-i", pacedInputUrl);

        // Map 1 shared video stream + prioritized audio streams
        args.push("-map", "0:v:0");
        for (const a of activeAudioTracks) {
            args.push("-map", `0:a:${a.index}`);
        }

        // Video encoding / remux strategy
        if (mode === "remux") {
            args.push("-c:v", "copy");
            if (HEVC_VIDEO_CODECS.has(meta.videoCodec)) {
                // Chromium/Electron/Safari fMP4 MSE requires hvc1 box tag for HEVC passthrough
                args.push("-tag:v", "hvc1");
            }
        } else {
            const needsScale = meta.height > 1080;
            const safeFps = meta.fps > 5 && meta.fps <= 120 ? meta.fps : 24;
            const gop = Math.max(48, Math.min(120, Math.round(safeFps * HLS_SEGMENT_SECONDS)));
            if (useCudaFullHw) {
                args.push("-vf", needsScale ? "scale_cuda=-2:1080:format=nv12" : "scale_cuda=format=nv12");
            } else {
                // Enforce even dimensions and 8-bit yuv420p so 10-bit/HDR/4:2:2/odd resolutions never fail MSE
                args.push(
                    "-vf",
                    needsScale
                        ? "scale=-2:'min(1080,trunc(ih/2)*2)':flags=bilinear,format=yuv420p"
                        : "scale='trunc(iw/2)*2':'trunc(ih/2)*2':flags=bilinear,format=yuv420p",
                    "-pix_fmt", "yuv420p"
                );
            }
            args.push("-c:v", encoder);
            if (encoder === "h264_nvenc") {
                args.push("-preset", "p4", "-tune", "hq", "-profile:v", "high", "-rc", "vbr", "-cq", "21");
            } else if (encoder === "h264_qsv") {
                args.push("-preset", "veryfast", "-profile:v", "high", "-global_quality", "22");
            } else if (encoder === "h264_amf") {
                args.push("-quality", "balanced", "-profile:v", "high", "-rc", "vbr_latency");
            } else {
                args.push("-preset", "superfast", "-threads", "4", "-profile:v", "high", "-level:v", "4.1", "-crf", "22");
            }
            args.push(
                "-b:v", `${TARGET_TRANSCODE_KBPS}k`,
                "-maxrate", `${Math.round(TARGET_TRANSCODE_KBPS * 1.15)}k`,
                "-bufsize", `${TARGET_TRANSCODE_KBPS * 2}k`,
                "-g", String(gop),
                "-keyint_min", String(gop),
                "-sc_threshold", "0",
                "-max_muxing_queue_size", "1024"
            );
        }

        // Audio stream: keep exact relative PTS aligned to video (no first_pts=0 skip!)
        for (let i = 0; i < activeAudioTracks.length; i++) {
            const a = activeAudioTracks[i];
            if (a.codec === "aac" && a.channels <= 2) {
                args.push(`-c:a:${i}`, "copy");
            } else {
                args.push(`-c:a:${i}`, "aac", `-filter:a:${i}`, "aresample=async=1", `-ar:a:${i}`, "48000", `-ac:a:${i}`, "2", `-b:a:${i}`, "192k");
            }
        }

        // Use single muxed fMP4 stream when <=1 audio track (27x faster seeks, exact A/V sync, 50% fewer HTTP requests);
        // split agroup only when switching between multiple audio languages
        const streamMapParts: string[] = [];
        if (useSingleMuxed) {
            streamMapParts.push(activeAudioTracks.length === 1 ? "v:0,a:0,name:video" : "v:0,name:video");
        } else {
            streamMapParts.push("v:0,agroup:aud,name:video");
            for (let i = 0; i < activeAudioTracks.length; i++) {
                const a = activeAudioTracks[i];
                const safeLang = (a.language || "und").replace(/[^a-z0-9-]/gi, "") || "und";
                const defFlag = a.isDefault ? ",default:yes" : "";
                streamMapParts.push(`a:${i},agroup:aud,language:${safeLang},name:audio_${i}${defFlag}`);
            }
        }

        const masterPath = path.join(workDir, "master.m3u8");
        const posixWorkDir = workDir.replace(/\\/g, "/");
        const streamPlaylistPattern = `${posixWorkDir}/%v/index.m3u8`;
        const segmentPattern = `${posixWorkDir}/%v/seg_%05d.m4s`;

        // Pre-create variant subdirectories so FFmpeg never fails on Windows
        fs.mkdirSync(path.join(workDir, "video"), { recursive: true });
        if (!useSingleMuxed) {
            for (let i = 0; i < activeAudioTracks.length; i++) {
                fs.mkdirSync(path.join(workDir, `audio_${i}`), { recursive: true });
            }
        }

        args.push(
            "-flush_packets", "1",
            "-muxdelay", "0",
            "-muxpreload", "0",
            "-max_delay", "250000",
            "-max_interleave_delta", "500000",
            "-f", "hls",
            "-hls_playlist_type", "event",
            "-hls_time", String(HLS_SEGMENT_SECONDS),
            "-hls_list_size", String(HLS_RING_BUFFER_SEGMENTS),
            "-hls_flags", "independent_segments+temp_file",
            "-hls_segment_type", "fmp4",
            "-hls_fmp4_init_filename", "init.mp4",
            "-hls_segment_filename", segmentPattern,
            "-master_pl_name", "master.m3u8",
            "-var_stream_map", streamMapParts.join(" "),
            streamPlaylistPattern
        );

        // Live side-tap embedded text subtitles into workDir/sub_<idx>.vtt using the ALREADY open stream
        // (0 extra torrent/HTTP requests, 0 bandwidth overhead, instant embedded subs even on 4 GB MKV torrents!)
        const embeddedSubTracks = meta.subtitleTracks
            .filter(st => st.origin === "embedded" && typeof st.index === "number")
            .slice(0, 20);
        for (const st of embeddedSubTracks) {
            args.push(
                "-map", `0:s:${st.index}?`,
                "-vn", "-an",
                "-c:s", "webvtt",
                "-flush_packets", "1",
                "-f", "webvtt",
                path.join(workDir, `sub_${st.index}.vtt`)
            );
        }

        const proc = spawn(ffmpeg, args, {
            stdio: ["ignore", "ignore", "pipe"],
            windowsHide: true
        });
        this.proc = proc;

        proc.on("error", err => {
            if (this.proc === proc) {
                this.proc = null;
                if (this.sessionInfo && !this.sessionInfo.ready) {
                    this.sessionInfo.error = `No se pudo iniciar FFmpeg: ${err.message}`;
                }
            }
        });

        const onAbort = () => {
            this.killProcessOnly();
            this.cleanupWorkDir();
        };
        if (signal) signal.addEventListener("abort", onAbort, { once: true });

        proc.stderr?.on("data", (chunk: Buffer) => {
            const line = chunk.toString("utf8").trim();
            if (line) {
                this.stderrTail.push(line);
                if (this.stderrTail.length > 25) this.stderrTail.shift();
            }
        });

        this.sessionInfo = {
            epoch: currentEpoch,
            mode,
            encoder,
            activeAudioIndex: this.selectedAudioIdx,
            videoCodec: mode === "transcode-1080p" ? "h264" : meta.videoCodec,
            videoProfile: mode === "transcode-1080p" ? "high" : meta.videoProfile,
            videoPixFmt: mode === "transcode-1080p" ? "yuv420p" : meta.videoPixFmt,
            startOffsetSec: effectiveStartSec,
            durationSec: meta.duration,
            width: mode === "transcode-1080p" && meta.height > 1080 ? Math.round((meta.width / meta.height) * 1080) : meta.width,
            height: mode === "transcode-1080p" && meta.height > 1080 ? 1080 : meta.height,
            bitrateBps: mode === "transcode-1080p" ? TARGET_TRANSCODE_KBPS * 1000 : meta.bitrateBps,
            audioTracks: meta.audioTracks,
            subtitleTracks: [...meta.subtitleTracks, ...this.extraSubtitles],
            ready: false,
            error: null
        };

        this.startDiskGovernor(workDir, currentEpoch, effectiveStartSec);

        proc.on("exit", code => {
            if (this.proc === proc) {
                this.proc = null;
                if (code && code !== 0 && this.sessionInfo && !this.sessionInfo.ready) {
                    this.sessionInfo.error = this.stderrTail.slice(-3).join(" | ") || `FFmpeg exited with code ${code}`;
                }
            }
        });

        try {
            // On seek, require 3 completed segments (~6s) so playback starts with a solid buffer cushion while Stremio fetches pieces
            const minSegs = startOffsetSec > 0.5 ? 3 : 2;
            const waitTimeoutMs = startOffsetSec > 0.5 ? 24_000 : 20_000;
            await this.waitForFirstSegment(workDir, masterPath, currentEpoch, waitTimeoutMs, minSegs, signal);
            if (this.epoch === currentEpoch && this.sessionInfo && !signal?.aborted) {
                this.sessionInfo.ready = true;
            }
            return this.getSessionInfo()!;
        } catch (err) {
            // Crucial: never leave a timed-out FFmpeg alive holding TCP connections / Stremio selections open!
            if (this.epoch === currentEpoch) {
                this.killProcessOnly();
            }
            throw err;
        } finally {
            if (signal) signal.removeEventListener("abort", onAbort);
        }
    }

    private async waitForFirstSegment(workDir: string, masterPath: string, expectedEpoch: number, timeoutMs: number, minSegs: number, signal?: AbortSignal): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        const videoPlaylist = path.join(workDir, "video", "index.m3u8");
        while (Date.now() < deadline) {
            if (signal?.aborted) throw new Error("__CINEMACORD_CANCELLED__");
            if (this.epoch !== expectedEpoch) return;
            if (fs.existsSync(masterPath) && fs.existsSync(videoPlaylist)) {
                try {
                    const content = fs.readFileSync(videoPlaylist, "utf8");
                    const segCount = (content.match(/\.m4s\b/g) || []).length;
                    if (segCount >= minSegs || (segCount >= 1 && content.includes("#EXT-X-ENDLIST"))) return;
                } catch { /* retry */ }
            }
            if (!this.proc && this.sessionInfo?.error) {
                throw new Error(this.sessionInfo.error);
            }
            await new Promise(r => setTimeout(r, 60));
        }
        throw new Error("Tiempo de espera agotado generando el primer segmento HLS.");
    }

    public resolveHlsFile(reqEpoch: number, relPath: string): { filePath: string; contentType: string; cacheControl: string; } | null {
        if (reqEpoch !== this.epoch || !this.workDir) return null;
        const clean = relPath.replace(/^\/+/, "").replace(/\\/g, "/");
        if (!clean || clean.includes("..")) return null;
        const fullPath = path.resolve(this.workDir, clean);
        if (!fullPath.startsWith(path.resolve(this.workDir))) return null;
        if (!fs.existsSync(fullPath)) return null;

        const ext = path.extname(fullPath).toLowerCase();
        if (ext === ".m3u8") {
            return {
                filePath: fullPath,
                contentType: "application/vnd.apple.mpegurl; charset=utf-8",
                cacheControl: "no-cache, no-store"
            };
        }
        if (ext === ".m4s") {
            return {
                filePath: fullPath,
                contentType: "video/iso.segment",
                cacheControl: "public, max-age=3600, immutable"
            };
        }
        if (ext === ".mp4") {
            return {
                filePath: fullPath,
                contentType: "video/mp4",
                cacheControl: "public, max-age=3600, immutable"
            };
        }
        return null;
    }

    private shiftWebVttTimestamps(rawVtt: string, offsetSec: number): string {
        if (!Number.isFinite(offsetSec) || offsetSec <= 0.05) return rawVtt;
        const parseTs = (ts: string): number => {
            const m = ts.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
            if (!m) return NaN;
            const h = m[1] ? Number(m[1]) : 0;
            const min = Number(m[2]);
            const sec = Number(m[3]);
            const ms = Number(m[4].padEnd(3, "0"));
            return h * 3600 + min * 60 + sec + ms / 1000;
        };
        const fmtTs = (total: number): string => {
            const clamped = Math.max(0, total);
            const h = Math.floor(clamped / 3600);
            const m = Math.floor((clamped % 3600) / 60);
            const s = Math.floor(clamped % 60);
            const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
            const carryS = ms >= 1000 ? 1 : 0;
            const finalMs = ms % 1000;
            const totalS = Math.floor(clamped) + carryS;
            const fh = Math.floor(totalS / 3600);
            const fm = Math.floor((totalS % 3600) / 60);
            const fs = totalS % 60;
            return `${String(fh).padStart(2, "0")}:${String(fm).padStart(2, "0")}:${String(fs).padStart(2, "0")}.${String(finalMs).padStart(3, "0")}`;
        };
        return rawVtt.replace(
            /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})(\s*-->\s*)((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/g,
            (full, startStr, arrow, endStr) => {
                const s = parseTs(startStr);
                const e = parseTs(endStr);
                if (!Number.isFinite(s) || !Number.isFinite(e)) return full;
                return `${fmtTs(s + offsetSec)}${arrow}${fmtTs(e + offsetSec)}`;
            }
        );
    }

    public async extractEmbeddedSubtitleVtt(subIndex: number): Promise<Buffer> {
        const cached = this.subtitleVttCache.get(subIndex);
        if (cached) return cached;
        if (!this.sourceUrl) throw new Error("No hay fuente activa.");

        const isRemoteHttp = /^https?:\/\//i.test(this.sourceUrl);
        // Prefer live side-tapped VTT generated by our active HLS FFmpeg process (0 extra torrent bandwidth, instant!)
        if (this.workDir) {
            const liveSubPath = path.join(this.workDir, `sub_${subIndex}.vtt`);
            if (isRemoteHttp) {
                for (let wait = 0; wait < 12; wait++) {
                    if (fs.existsSync(liveSubPath)) {
                        try {
                            const raw = fs.readFileSync(liveSubPath, "utf8");
                            if (raw.includes("WEBVTT")) {
                                const offset = Number(this.sessionInfo?.startOffsetSec || 0);
                                const shifted = this.shiftWebVttTimestamps(raw, offset);
                                return Buffer.from(shifted, "utf8");
                            }
                        } catch { /* retry */ }
                    }
                    await new Promise(r => setTimeout(r, 120));
                }
                // Even if no dialogue cue has appeared yet in the first few seconds, return valid empty VTT
                // so the player keeps polling live cues without spawning a bandwidth-stealing second torrent reader!
                return Buffer.from("WEBVTT\n\n", "utf8");
            }
        }

        const ffmpeg = await findMediaBinary("ffmpeg");
        if (!ffmpeg) throw new Error("ffmpeg no encontrado.");

        // Cancel any previous in-flight embedded subtitle extraction
        for (const prev of this.activeSubProcs) {
            try { prev.kill("SIGKILL"); } catch { /* ignore */ }
        }
        this.activeSubProcs.clear();

        const buf = await new Promise<Buffer>((resolve, reject) => {
            const args = [
                "-hide_banner", "-loglevel", "error",
                "-i", this.sourceUrl!,
                "-vn", "-an",
                "-map", `0:s:${subIndex}`,
                "-f", "webvtt",
                "pipe:1"
            ];
            const proc = spawn(ffmpeg, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
            this.activeSubProcs.add(proc);

            let settled = false;
            const cleanup = () => {
                clearTimeout(timer);
                this.activeSubProcs.delete(proc);
            };
            const chunks: Buffer[] = [];
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                cleanup();
                try { proc.kill("SIGKILL"); } catch { /* ignore */ }
                // Return partial extracted cues instead of failing completely on long streams
                if (chunks.length > 0) {
                    resolve(Buffer.concat(chunks));
                } else {
                    reject(new Error(`Timeout extrayendo subtítulo embebido #${subIndex}`));
                }
            }, 25_000);

            proc.stdout.on("data", (c: Buffer) => chunks.push(c));
            proc.on("error", err => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(err);
            });
            proc.on("close", code => {
                if (settled) return;
                settled = true;
                cleanup();
                if ((code === 0 || chunks.length > 0) && chunks.length > 0) {
                    resolve(Buffer.concat(chunks));
                } else {
                    reject(new Error(`No se pudo extraer el subtítulo #${subIndex}`));
                }
            });
        });

        if (!isRemoteHttp) {
            this.subtitleVttCache.set(subIndex, buf);
        }
        return buf;
    }

    private async ensurePaceProxy(): Promise<number> {
        if (this.paceProxyServer && this.paceProxyPort > 0) {
            return this.paceProxyPort;
        }
        return new Promise<number>((resolve, reject) => {
            const server = http.createServer((req, res) => {
                this.handlePaceProxyRequest(req, res);
            });
            server.on("error", err => {
                if (this.paceProxyServer === server) {
                    this.paceProxyServer = null;
                    this.paceProxyPort = 0;
                }
                reject(err);
            });
            server.listen(0, "127.0.0.1", () => {
                const addr = server.address();
                if (!addr || typeof addr === "string") {
                    try { server.close(); } catch { /* ignore */ }
                    reject(new Error("No se pudo iniciar el proxy local de media."));
                    return;
                }
                this.paceProxyServer = server;
                this.paceProxyPort = addr.port;
                resolve(addr.port);
            });
        });
    }

    private closePaceProxy() {
        this.abortActiveProxyStreams();
        if (this.paceProxyServer) {
            try { this.paceProxyServer.close(); } catch { /* ignore */ }
            this.paceProxyServer = null;
            this.paceProxyPort = 0;
        }
    }

    private abortActiveProxyStreams() {
        this.paceThrottled = false;
        this.activeProxyControllers.clear();
        const cleanups = Array.from(this.activeProxyCleanup);
        this.activeProxyCleanup.clear();
        for (const fn of cleanups) {
            try { fn(); } catch { /* ignore */ }
        }
    }

    private setPaceThrottled(nextThrottled: boolean) {
        if (this.paceThrottled === nextThrottled) return;
        this.paceThrottled = nextThrottled;
        for (const ctrl of this.activeProxyControllers) {
            try { ctrl.updateThrottle(nextThrottled); } catch { /* ignore */ }
        }
    }

    private isSmallProbeRangeHeader(rangeHeader?: string): boolean {
        if (!rangeHeader) return false;
        const m = rangeHeader.match(/bytes=(\d+)-(\d+)/i);
        if (!m) return false;
        const start = Number(m[1]);
        const end = Number(m[2]);
        return Number.isFinite(start) && Number.isFinite(end) && end >= start && (end - start + 1) <= 4 * 1024 * 1024;
    }

    private handlePaceProxyRequest(req: http.IncomingMessage, res: http.ServerResponse) {
        const reqPath = (req.url || "").split("?")[0];
        const expectedPath = `/media/${this.epoch}`;
        const src = this.sourceUrl;
        if (reqPath !== expectedPath || !src) {
            res.statusCode = 404;
            res.end();
            return;
        }
        const method = (req.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
            res.statusCode = 405;
            res.end();
            return;
        }
        const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
        const isSmallProbe = this.isSmallProbeRangeHeader(rangeHeader);

        if (/^https?:\/\//i.test(src)) {
            this.forwardHttpToPaceProxy(src, method, rangeHeader, isSmallProbe, req, res, 0);
        } else {
            this.serveLocalFileToPaceProxy(src, method, rangeHeader, isSmallProbe, req, res);
        }
    }

    private pipeWithPacing(
        srcStream: NodeJS.ReadableStream & { pause?: () => void; resume?: () => void; destroy?: () => void; },
        req: http.IncomingMessage,
        res: http.ServerResponse,
        isSmallProbe: boolean,
        extraCleanup?: () => void
    ) {
        let finished = false;
        let pausedByBackpressure = false;
        let pausedByThrottle = false;
        let allowOneKeepaliveChunk = false;
        let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

        const syncPause = () => {
            if (finished) return;
            const shouldPause = pausedByBackpressure || (pausedByThrottle && !allowOneKeepaliveChunk);
            try {
                if (shouldPause) srcStream.pause?.();
                else srcStream.resume?.();
            } catch { /* ignore */ }
        };

        const controller = {
            updateThrottle: (throttled: boolean) => {
                if (finished) return;
                const effective = Boolean(throttled && !isSmallProbe && this.sessionInfo?.ready);
                pausedByThrottle = effective;
                if (effective) {
                    if (!keepaliveTimer) {
                        keepaliveTimer = setInterval(() => {
                            if (finished || !pausedByThrottle) return;
                            allowOneKeepaliveChunk = true;
                            syncPause();
                        }, PACED_KEEPALIVE_MS);
                    }
                } else {
                    if (keepaliveTimer) {
                        clearInterval(keepaliveTimer);
                        keepaliveTimer = null;
                    }
                    allowOneKeepaliveChunk = false;
                }
                syncPause();
            }
        };

        const cleanup = () => {
            if (finished) return;
            finished = true;
            if (keepaliveTimer) {
                clearInterval(keepaliveTimer);
                keepaliveTimer = null;
            }
            this.activeProxyControllers.delete(controller);
            this.activeProxyCleanup.delete(cleanup);
            try { srcStream.destroy?.(); } catch { /* ignore */ }
            try { extraCleanup?.(); } catch { /* ignore */ }
            if (!res.writableEnded) {
                try { res.destroy(); } catch { /* ignore */ }
            }
        };

        this.activeProxyControllers.add(controller);
        this.activeProxyCleanup.add(cleanup);

        res.on("drain", () => {
            if (finished) return;
            pausedByBackpressure = false;
            syncPause();
        });
        res.on("close", cleanup);
        res.on("error", cleanup);
        req.on("aborted", cleanup);

        srcStream.on("data", (chunk: Buffer) => {
            if (finished) return;
            if (allowOneKeepaliveChunk) {
                allowOneKeepaliveChunk = false;
            }
            let ok = true;
            try {
                ok = res.write(chunk);
            } catch {
                cleanup();
                return;
            }
            if (!ok) {
                pausedByBackpressure = true;
            }
            if (pausedByBackpressure || pausedByThrottle) {
                syncPause();
            }
        });
        srcStream.on("end", () => {
            if (finished) return;
            finished = true;
            if (keepaliveTimer) {
                clearInterval(keepaliveTimer);
                keepaliveTimer = null;
            }
            this.activeProxyControllers.delete(controller);
            this.activeProxyCleanup.delete(cleanup);
            try { res.end(); } catch { /* ignore */ }
        });
        srcStream.on("error", cleanup);

        controller.updateThrottle(this.paceThrottled);
    }

    private forwardHttpToPaceProxy(
        targetUrl: string,
        method: string,
        rangeHeader: string | undefined,
        isSmallProbe: boolean,
        req: http.IncomingMessage,
        res: http.ServerResponse,
        redirects: number
    ) {
        let parsed: URL;
        try {
            parsed = new URL(targetUrl);
        } catch {
            res.statusCode = 400;
            res.end();
            return;
        }
        const transport = parsed.protocol === "https:" ? https : http;
        const headers: Record<string, string> = {
            "user-agent": "CinemaCord/1.0",
            connection: "close"
        };
        if (rangeHeader) headers.range = rangeHeader;

        let settled = false;
        const upstreamReq = transport.request(parsed, { method, headers }, upstreamRes => {
            if (settled) {
                try { upstreamRes.destroy(); } catch { /* ignore */ }
                return;
            }
            const status = upstreamRes.statusCode || 502;
            const loc = upstreamRes.headers.location;
            if (loc && status >= 300 && status < 400 && redirects < 5) {
                settled = true;
                this.activeProxyCleanup.delete(abortPreResponse);
                try { upstreamRes.destroy(); } catch { /* ignore */ }
                try {
                    const nextUrl = new URL(loc, targetUrl).toString();
                    this.forwardHttpToPaceProxy(nextUrl, method, rangeHeader, isSmallProbe, req, res, redirects + 1);
                } catch {
                    res.statusCode = 502;
                    res.end();
                }
                return;
            }

            settled = true;
            this.activeProxyCleanup.delete(abortPreResponse);
            try { upstreamReq.setTimeout(0); } catch { /* ignore */ }

            const copyHeaders = ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"];
            res.statusCode = status;
            for (const h of copyHeaders) {
                const v = upstreamRes.headers[h];
                if (v !== undefined) res.setHeader(h, v);
            }
            if (!res.hasHeader("accept-ranges")) {
                res.setHeader("accept-ranges", "bytes");
            }
            if (method === "HEAD") {
                try { upstreamRes.destroy(); } catch { /* ignore */ }
                res.end();
                return;
            }
            this.pipeWithPacing(upstreamRes, req, res, isSmallProbe, () => {
                try { upstreamReq.destroy(); } catch { /* ignore */ }
            });
        });

        const abortPreResponse = () => {
            if (settled) return;
            settled = true;
            this.activeProxyCleanup.delete(abortPreResponse);
            try { upstreamReq.setTimeout(0); } catch { /* ignore */ }
            try { upstreamReq.destroy(); } catch { /* ignore */ }
            if (!res.writableEnded) {
                try { res.destroy(); } catch { /* ignore */ }
            }
        };

        this.activeProxyCleanup.add(abortPreResponse);
        res.on("close", abortPreResponse);
        res.on("error", abortPreResponse);
        req.on("aborted", abortPreResponse);
        upstreamReq.setTimeout(30_000, () => {
            if (!settled) {
                abortPreResponse();
            }
        });
        upstreamReq.on("error", () => {
            if (settled) return;
            settled = true;
            this.activeProxyCleanup.delete(abortPreResponse);
            try { upstreamReq.setTimeout(0); } catch { /* ignore */ }
            if (!res.headersSent) {
                res.statusCode = 502;
                res.end();
            } else if (!res.writableEnded) {
                try { res.destroy(); } catch { /* ignore */ }
            }
        });
        upstreamReq.end();
    }

    private serveLocalFileToPaceProxy(
        filePath: string,
        method: string,
        rangeHeader: string | undefined,
        isSmallProbe: boolean,
        req: http.IncomingMessage,
        res: http.ServerResponse
    ) {
        let fileSize = 0;
        try {
            const st = fs.statSync(filePath);
            if (!st.isFile()) {
                res.statusCode = 404;
                res.end();
                return;
            }
            fileSize = st.size;
        } catch {
            res.statusCode = 404;
            res.end();
            return;
        }

        let start = 0;
        let end = Math.max(0, fileSize - 1);
        let statusCode = 200;

        if (rangeHeader && fileSize > 0) {
            const m = rangeHeader.match(/bytes=(\d*)-(\d*)/i);
            if (m) {
                const rawStart = m[1];
                const rawEnd = m[2];
                if (rawStart === "" && rawEnd !== "") {
                    const suffix = Number(rawEnd);
                    start = Math.max(0, fileSize - suffix);
                    end = fileSize - 1;
                } else {
                    start = Number(rawStart);
                    end = rawEnd !== "" ? Math.min(fileSize - 1, Number(rawEnd)) : fileSize - 1;
                }
                if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
                    res.statusCode = 416;
                    res.setHeader("Content-Range", `bytes */${fileSize}`);
                    res.end();
                    return;
                }
                statusCode = 206;
            }
        }

        const chunkLen = fileSize === 0 ? 0 : (end - start + 1);
        res.statusCode = statusCode;
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Length", String(chunkLen));
        if (statusCode === 206) {
            res.setHeader("Content-Range", `bytes ${start}-${end}/${fileSize}`);
        }
        if (method === "HEAD" || chunkLen === 0) {
            res.end();
            return;
        }
        const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });
        this.pipeWithPacing(stream, req, res, isSmallProbe);
    }

    private stopDiskGovernor() {
        if (this.pruneTimer) {
            clearInterval(this.pruneTimer);
            this.pruneTimer = null;
        }
    }

    private startDiskGovernor(workDir: string, expectedEpoch: number, startOffsetSec: number) {
        this.stopDiskGovernor();
        this.lastGenEndSec = startOffsetSec;
        this.lastGenProgressAtMs = Date.now();
        this.lastDiskBytes = 0;
        let tickCount = 0;
        this.pruneTimer = setInterval(() => {
            if (this.epoch !== expectedEpoch || this.workDir !== workDir) {
                this.stopDiskGovernor();
                return;
            }
            tickCount += 1;
            const state = this.cursorProvider ? this.cursorProvider() : { cursorSec: startOffsetSec, paused: false };
            const cursorSec = Math.max(startOffsetSec, state.cursorSec);
            const genEnd = this.getGeneratedEndSec();
            const ended = this.hasPlaylistEnded();
            const aheadSec = genEnd - cursorSec;

            if (genEnd > this.lastGenEndSec + 0.5) {
                this.lastGenEndSec = genEnd;
                this.lastGenProgressAtMs = Date.now();
            } else if (aheadSec >= 35) {
                // While intentionally buffered/paced well ahead of cursor, never let stall clock age falsely
                this.lastGenProgressAtMs = Date.now();
            }

            // Adaptive loopback pacing with hysteresis (replaces FFmpeg's broken -readrate with embedded subtitles):
            // 100% unthrottled until >=100s ahead (or >=220 MB temp disk), then pace until <75s ahead (<175 MB disk)
            if (!this.sessionInfo?.ready || ended) {
                this.setPaceThrottled(false);
            } else if (this.paceThrottled) {
                const belowTimeLow = aheadSec < HLS_AHEAD_LOW_SEC;
                const belowDiskLow = this.lastDiskBytes < HLS_AHEAD_DISK_LOW_BYTES || aheadSec < 25;
                if (belowTimeLow && belowDiskLow) {
                    this.setPaceThrottled(false);
                }
            } else {
                const aboveTimeHigh = aheadSec >= HLS_AHEAD_HIGH_SEC;
                const aboveDiskHigh = this.lastDiskBytes >= HLS_AHEAD_DISK_HIGH_BYTES && aheadSec >= 35;
                if (aboveTimeHigh || aboveDiskHigh) {
                    this.setPaceThrottled(true);
                }
            }

            // Auto-suspend FFmpeg on long AFK pauses (>5 min) once >=20s ahead is buffered -> 0 CPU / 0 disk churn
            if (state.paused) {
                if (!this.pausedSinceMs) this.pausedSinceMs = Date.now();
                if (this.proc && Date.now() - this.pausedSinceMs >= IDLE_PAUSE_STOP_MS) {
                    if (genEnd >= cursorSec + 20) {
                        this.suspendedIdlePaused = true;
                        this.killProcessOnly();
                    }
                }
            } else {
                this.pausedSinceMs = 0;

                // Self-healing FFmpeg stall detector: if Stremio's HTTP socket hung or FFmpeg exited early before EOF
                // and playback is running out of buffered segments, automatically re-anchor FFmpeg at current cursor!
                const stalledMs = Date.now() - this.lastGenProgressAtMs;
                const dur = Number(this.meta?.duration || 0);
                const nearMovieEnd = dur > 0 && genEnd >= dur - 6;
                const isHungOrDiedEarly = (!this.proc && aheadSec < 22) || (stalledMs >= HLS_STALL_TIMEOUT_MS && aheadSec < 12);
                const canRecoverStall = Boolean(
                    (this.sessionInfo?.ready || (!this.proc && stalledMs >= 10_000)) &&
                    !ended &&
                    !nearMovieEnd &&
                    !this.suspendedIdlePaused &&
                    isHungOrDiedEarly &&
                    this.stallRecoverTriggeredForEpoch !== expectedEpoch &&
                    this.stallHandler
                );
                if (canRecoverStall && this.stallHandler) {
                    this.stallRecoverTriggeredForEpoch = expectedEpoch;
                    const resumeAt = Math.max(startOffsetSec, Math.min(cursorSec, genEnd) - 1);
                    this.stallHandler(resumeAt);
                    return;
                }
            }

            if (tickCount % 3 === 0) {
                this.pruneOldSegments(workDir, startOffsetSec, cursorSec, genEnd);
            }
        }, HLS_GOVERNOR_TICK_MS);
    }

    private pruneOldSegments(workDir: string, startOffsetSec: number, cursorSec: number, genEndSec: number) {
        try {
            const videoDir = path.join(workDir, "video");
            const playlistPath = path.join(videoDir, "index.m3u8");
            if (!fs.existsSync(playlistPath)) return;

            // Compute total temp bytes across video & audio variant subdirs (also feeds loopback pace governor)
            const subDirs = fs.readdirSync(workDir, { withFileTypes: true })
                .filter(d => d.isDirectory())
                .map(d => path.join(workDir, d.name));
            const fileSizes = new Map<string, number>();
            let totalBytes = 0;
            for (const sd of subDirs) {
                for (const fn of fs.readdirSync(sd)) {
                    if (!fn.endsWith(".m4s")) continue;
                    const fp = path.join(sd, fn);
                    try {
                        const sz = fs.statSync(fp).size;
                        totalBytes += sz;
                        fileSizes.set(`${sd}::${fn}`, sz);
                    } catch { /* ignore */ }
                }
            }
            this.lastDiskBytes = totalBytes;

            // Never prune while playback has caught up to generated segments OR while total temp disk is comfortably under budget
            // (avoids 404s on EVENT playlist seg_00000..seg_000N during rewinds/reloads while still enforcing the 350 MB ceiling on 4K/40GB movies)
            if (genEndSec <= cursorSec + 12 || totalBytes < Math.round(HLS_MAX_DISK_BYTES * 0.72)) return;

            const playlistTxt = fs.readFileSync(playlistPath, "utf8");
            const entries: Array<{ idx: number; file: string; startSec: number; endSec: number; }> = [];
            let cumSec = 0;
            let pendingDur = HLS_SEGMENT_SECONDS;
            for (const rawLine of playlistTxt.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (line.startsWith("#EXTINF:")) {
                    const dur = Number(line.slice(8).split(",")[0]);
                    if (Number.isFinite(dur) && dur > 0) pendingDur = dur;
                } else if (line && !line.startsWith("#")) {
                    const m = line.match(/seg_(\d+)\.m4s/i);
                    const start = startOffsetSec + cumSec;
                    cumSec += pendingDur;
                    if (m) {
                        entries.push({
                            idx: Number(m[1]),
                            file: m[0],
                            startSec: start,
                            endSec: startOffsetSec + cumSec
                        });
                    }
                    pendingDur = HLS_SEGMENT_SECONDS;
                }
            }
            if (entries.length < 18) return;

            const keepBehindCutoff = cursorSec - HLS_KEEP_BEHIND_SEC;
            const emergencyCutoff = Math.max(startOffsetSec, cursorSec - 16);
            const targetCapBytes = Math.round(HLS_MAX_DISK_BYTES * 0.85);
            // Always preserve at least the latest 14 generated segments on disk
            const safePrunableCount = Math.max(0, entries.length - 14);

            for (let ei = 0; ei < safePrunableCount; ei++) {
                const ent = entries[ei];
                if (ent.idx < this.prunedMinSegIdx) continue;
                const behindWindow = ent.endSec < keepBehindCutoff;
                const overDiskBudget = totalBytes > HLS_MAX_DISK_BYTES && ent.endSec < emergencyCutoff;
                if (!behindWindow && !overDiskBudget) {
                    if (totalBytes <= targetCapBytes) break;
                    if (ent.endSec >= emergencyCutoff) break;
                }
                let deletedAny = false;
                for (const sd of subDirs) {
                    const fp = path.join(sd, ent.file);
                    const sz = fileSizes.get(`${sd}::${ent.file}`) || 0;
                    if (sz > 0 || fs.existsSync(fp)) {
                        try {
                            fs.unlinkSync(fp);
                            totalBytes = Math.max(0, totalBytes - sz);
                            deletedAny = true;
                        } catch { /* ignore */ }
                    }
                }
                if (deletedAny) {
                    this.prunedMinSegIdx = Math.max(this.prunedMinSegIdx, ent.idx + 1);
                    this.minAvailableOffsetSec = Math.max(this.minAvailableOffsetSec, ent.endSec);
                }
            }
            this.lastDiskBytes = totalBytes;
        } catch { /* ignore transient playlist races */ }
    }

    private killProcessOnly() {
        this.stopDiskGovernor();
        this.abortActiveProxyStreams();
        if (this.proc) {
            try { this.proc.kill("SIGKILL"); } catch { /* ignore */ }
            this.proc = null;
        }
        for (const subProc of this.activeSubProcs) {
            try { subProc.kill("SIGKILL"); } catch { /* ignore */ }
        }
        this.activeSubProcs.clear();
    }

    private retiredWorkDirs = new Set<string>();

    private removeWorkDirWithRetry(dir: string) {
        this.retiredWorkDirs.add(dir);
        fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }, err => {
            if (!err || !fs.existsSync(dir)) {
                this.retiredWorkDirs.delete(dir);
                return;
            }
            // Final delayed retry after Windows releases any lingering FFmpeg/HTTP file handles
            setTimeout(() => {
                fs.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 }, () => {
                    if (!fs.existsSync(dir)) {
                        this.retiredWorkDirs.delete(dir);
                    }
                });
            }, 1500);
        });
    }

    private cleanupWorkDir() {
        if (this.workDir) {
            const dir = this.workDir;
            this.workDir = null;
            this.removeWorkDirWithRetry(dir);
        }
    }

    public stop() {
        this.killProcessOnly();
        this.closePaceProxy();
        this.cleanupWorkDir();
        for (const dir of Array.from(this.retiredWorkDirs)) {
            this.removeWorkDirWithRetry(dir);
        }
        this.sessionInfo = null;
        this.sourceUrl = null;
        this.meta = null;
        this.forceCompatH264 = false;
        this.prunedMinSegIdx = 0;
        this.minAvailableOffsetSec = 0;
        this.lastDiskBytes = 0;
        this.suspendedIdlePaused = false;
        this.pausedSinceMs = 0;
        this.subtitleVttCache.clear();
    }
}
