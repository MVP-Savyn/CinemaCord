export type MediaType = "movie" | "series";

export interface StremioAddonManifest {
    id: string;
    name: string;
    version: string;
    description?: string;
    logo?: string;
    transportUrl: string;
    resources: Array<string | { name: string; types?: string[]; idPrefixes?: string[]; }>;
    types: string[];
    catalogs?: Array<{
        type: string;
        id: string;
        name?: string;
        extra?: Array<{ name: string; isRequired?: boolean; options?: string[]; }>;
    }>;
}

export interface StremioCatalogItem {
    id: string;
    type: MediaType;
    name: string;
    poster?: string;
    background?: string;
    logo?: string;
    releaseInfo?: string;
    imdbRating?: string;
    genres?: string[];
    description?: string;
}

export interface StremioVideoEpisode {
    id: string;
    title: string;
    season?: number;
    episode?: number;
    released?: string;
    thumbnail?: string;
    overview?: string;
}

export interface StremioMetaDetail extends StremioCatalogItem {
    runtime?: string;
    cast?: string[];
    director?: string[];
    videos?: StremioVideoEpisode[];
}

export interface StremioStreamItem {
    addonName: string;
    name?: string;
    title?: string;
    description?: string;
    url?: string;
    infoHash?: string;
    fileIdx?: number;
    /** Season number (for series episodes, added by Cinemeta) */
    season?: number;
    /** Episode number (for series episodes, added by Cinemeta) */
    episode?: number;
    sources?: string[];
    behaviorHints?: {
        bingeGroup?: string;
        filename?: string;
        videoSize?: number;
        notWebReady?: boolean;
        proxyHeaders?: {
            request?: Record<string, string>;
        };
    };
}

export interface StremioSubtitleItem {
    id: string;
    url: string;
    lang: string;
    label: string;
    addonName: string;
}

export interface StremioServerStatus {
    running: boolean;
    baseUrl: string;
    version?: string;
    addonsCount: number;
    loggedInEmail?: string | null;
}

export interface StremioPlaybackInfo {
    playing: boolean;
    title?: string;
    type?: "movie" | "series";
    imdbId?: string;
    tmdbId?: string;
    season?: number;
    episode?: number;
    fileIdx?: number;
    infoHash?: string;
    progress?: number; // 0-1
    speed?: number; // playback speed
    volume?: number;
    timestamp?: number; // current position in seconds
}

export interface AudioTrackMeta {
    index: number;
    streamIndex: number;
    label: string;
    language: string;
    languageName: string;
    codec: string;
    channels: number;
    isDefault: boolean;
}

export interface SubtitleTrackMeta {
    id: string;
    index?: number; // 0-based embedded subtitle index for ffmpeg 0:s:<index>
    label: string;
    language: string;
    languageName: string;
    origin: "embedded" | "stremio" | "external";
    addonName?: string;
    codec?: string;
    isDefault?: boolean;
    url?: string;
    directUrl?: string;
}

export interface ProbedMediaMeta {
    duration: number;
    width: number;
    height: number;
    bitrateBps: number;
    videoCodec: string;
    videoProfile?: string;
    videoPixFmt?: string;
    formatName?: string;
    fps: number;
    audioTracks: AudioTrackMeta[];
    subtitleTracks: SubtitleTrackMeta[];
}

export type PipelineMode = "direct-play" | "remux" | "transcode-1080p";
export type StreamShareMode = "tunnel" | "torrent-direct";

export interface HlsSessionInfo {
    epoch: number;
    mode: PipelineMode;
    encoder: string;
    activeAudioIndex?: number;
    videoCodec?: string;
    videoProfile?: string;
    videoPixFmt?: string;
    directMediaUrl?: string | null;
    startOffsetSec: number;
    durationSec: number;
    width: number;
    height: number;
    bitrateBps: number;
    audioTracks: AudioTrackMeta[];
    subtitleTracks: SubtitleTrackMeta[];
    ready: boolean;
    error?: string | null;
}

export interface CinemaMediaInfo {
    id: string;
    type: MediaType;
    title: string;
    subtitle?: string;
    poster?: string;
    background?: string;
    streamLabel?: string;
    sourceUrl: string;
    videoHash?: string;
    videoSize?: number;
    filename?: string;
    magnetUri?: string;
    infoHash?: string;
    fileIdx?: number;
    trackers?: string[];
}

export interface CinemaRoomSnapshot {
    token: string;
    roomCode: string;
    publicUrl: string | null;
    localUrl: string;
    hostName: string;
    streamMode: StreamShareMode;
    isMirror?: boolean;
    media: CinemaMediaInfo | null;
    hls: HlsSessionInfo | null;
    /** URL del proxy directo (para espejos torrent-direct sin FFmpeg).
     *  Si existe, el reproductor usará mux.js para transmuxear MPEG-TS → fMP4. */
    proxyUrl?: string | null;
    paused: boolean;
    baseTimeSec: number;
    expectedTimeSec: number;
    playbackRate: number;
    revision: number;
    viewers: number;
    allowAllControl: boolean;
    p2pEnabled: boolean;
    serverNowMs: number;
}

export interface TunnelState {
    running: boolean;
    publicUrl: string | null;
    status: "stopped" | "starting" | "running" | "error";
    error?: string | null;
    binaryInstalled: boolean;
    /** "quick" = trycloudflare.com URL without account, "named" = authenticated tunnel with your own hostname. */
    mode?: "quick" | "named";
}

export interface CloudflareAuthState {
    /** cloudflared binary available on this machine. */
    installed: boolean;
    /** cert.pem exists in ~/.cloudflared (cloudflared login completed). */
    loggedIn: boolean;
    certPath: string | null;
    /** A `cloudflared tunnel login` process is waiting for browser authorization. */
    pending: boolean;
    /** Authorization URL to open manually if the browser did not open. */
    loginUrl: string | null;
    error?: string | null;
}

export type LaunchPhase =
    | "idle"
    | "resolving-meta"
    | "torrent-connecting"
    | "probing-media"
    | "preparing-pipeline"
    | "starting-tunnel"
    | "ready"
    | "error"
    | "cancelled";

export interface LaunchTelemetry {
    active: boolean;
    seq: number;
    phase: LaunchPhase;
    phaseLabel: string;
    pct: number;
    title: string;
    subtitle?: string;
    logoUrl?: string;
    isTorrent: boolean;
    infoHash?: string;
    fileIdx?: number;
    torrentStatus: "none" | "searching" | "downloading" | "stalled" | "direct";
    torrentHealthLabel: string;
    downloadSpeedBps: number;
    uploadSpeedBps: number;
    downloadedBytes: number;
    totalBytes: number;
    peers: number;
    unchoked: number;
    queued: number;
    seeds: number;
    modeLabel: string;
    tunnelReady: boolean;
    error?: string;
}
