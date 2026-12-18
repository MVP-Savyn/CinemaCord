# CinemaCord YouTube Watch Together - Implementation Plan

## Overview
Add "YouTube Watch Together without ads and without Electron windows" feature to CinemaCord v0.3.0.

---

## Phase 1: UI Changes (Plugin)

### 1.1 i18n Strings (`plugin/i18n.ts`)
Add to `PLUGIN_STRINGS` for both ES and EN:
- `showtimeTitle`: "YouTube Watch Together" / "YouTube Watch Together"
- `sourceSection`: "Fuente" / "Source"
- `youtubeCardTitle`: "YouTube" / "YouTube"
- `youtubeCardBadge`: "Sin anuncios" / "Ad-free"
- `youtubeCardDesc`: "Buscar o pegar URL de YouTube" / "Search or paste YouTube URL"
- `youtubeSearchPlaceholder`: "Buscar en YouTube o pegar URL..." / "Search YouTube or paste URL..."
- `youtubeErrorLive`: "Los directos de YouTube no son compatibles." / "YouTube live streams are not supported."
- `youtubeErrorExtract`: "No se pudo obtener el vídeo. Intenta con otro enlace." / "Could not fetch video. Try another link."

### 1.2 YouTube Card in Mode Modal (`plugin/index.tsx` - `openStreamModeModal`)
- Add YouTube card between Stremio and Local File cards in `cc-mode-grid`
- Icon: YouTube SVG (red play button)
- Click opens new YouTube search/URL modal (not Electron)

### 1.3 YouTube Search/URL Modal (`plugin/index.tsx` - new function `openYouTubeModal`)
- **DOM-only modal** (no BrowserWindow/WebContentsView)
- Hybrid input: accepts search query OR YouTube URL (detect via regex)
- Results grid from daemon `/control/youtube/search` (ytsearch12 flat playlist)
- Click result → immediate transition to Stremio-style loading screen
- Reuse existing loading overlay pattern (`cc-activity-loading` with `--load-pct`)
- Error handling with i18n strings

### 1.4 Styles (`plugin/styles.css`)
- Reuse existing modal classes: `cc-url-modal`, `cc-mode-modal`, `cc-mode-grid`, `cc-mode-card`
- Add YouTube-specific styles if needed (icon, results grid)
- Loading overlay already exists (`cc-activity-loading`)

---

## Phase 2: NativeApi Extension (`plugin/native.ts`, `plugin/types.ts`)

### 2.1 Types (`plugin/types.ts`)
```typescript
export interface YouTubeSearchResult {
  id: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  isLive: boolean;
}

export interface YouTubeStartPayload {
  url: string;  // Direct MP4 URL from yt-dlp
  title: string;
}
```

### 2.2 NativeApi (`plugin/native.ts`)
- Add `startCinemaFromYouTube(payload: YouTubeStartPayload): Promise<LaunchResult>`
- OR extend `startCinemaFromUrl` to handle YouTube URLs
- Calls daemon `/control/youtube/start` (authenticated with token)

### 2.3 Daemon Client (`plugin/daemonClient.ts`)
- Add `youtubeSearch(query: string): Promise<YouTubeSearchResult[]>`
- Add `youtubeStart(url: string): Promise<LaunchResult>`

---

## Phase 3: Daemon Implementation (`daemon/src/youtube.rs`)

### 3.1 yt-dlp Auto-Install (following `tunnel.rs` cloudflared pattern)
- `ensure_ytdlp()` function: downloads static binary to daemon dir
- Version pinning, checksum verification
- Windows: `yt-dlp.exe` from GitHub releases
- Cache in `daemon_bin/` or similar

### 3.2 Search Endpoint: `POST /control/youtube/search`
- Input: `{ "query": string }`
- Runs: `yt-dlp -j "ytsearch12:<query>" --flat-playlist`
- Parses JSON lines → `YouTubeSearchResult[]`
- Filters out live streams (`is_live: true`)
- Returns: `{ results: YouTubeSearchResult[] }`

### 3.3 Start Endpoint: `POST /control/youtube/start`
- Input: `{ "video_id": string }` or `{ "url": string }`
- Runs: `yt-dlp -j -f "bestvideo[ext=mp4][vcodec^=avc1][height<=1080]+bestaudio[ext=m4a][acodec^=mp4a]/best[ext=mp4][vcodec^=avc1][height<=1080]" <url>`
- Validates: single video, not live, MP4 H.264+AAC ≤1080p
- Extracts direct MP4 URL
- Returns: `{ url: string, title: string }` for NativeApi

### 3.4 Caching
- In-memory cache for search results (TTL: 5 min)
- In-memory cache for resolved direct URLs (TTL: 30 min)

### 3.5 Error Handling
- Live stream → 400 with i18n error key
- Extraction failure → 500 with i18n error key
- yt-dlp not found → auto-install retry once

---

## Phase 4: Integration with CinemaRoomManager

### 4.1 MediaInputSource::HttpUrl
- YouTube direct MP4 URL injected as `MediaInputSource::HttpUrl { url, headers }`
- **Inherits all existing pipeline**: tunnel/P2P/sync/health/subtitles
- `SharedHlsPipeline::start()` handles HttpUrl via paced input URL
- DirectPlay/Remux priority for MP4 H.264+AAC ≤1080p (already in `choose_mode`)

### 4.2 Control Router (`daemon/src/server.rs`)
- Add `/control/youtube/search` and `/control/youtube/start` routes
- Auth middleware: `X-CinemaCord-Token` header validation
- Connect to youtube.rs handlers

---

## Phase 5: Verification & Deploy

### 5.1 Commands to Run
```bash
npm run typecheck           # TypeScript check
npm run build:watch         # Vite build (plugin)
npm run build:addon         # Vencord addon build
npm run test:daemon         # Cargo test (daemon)
npm run build:daemon        # Cargo build --release (daemon)
```

### 5.2 Deploy
- Copy built addon to `C:\Users\T0xic\AppData\Local\CinemaCord\addon-dist`
- Copy `cinemacord-daemon.exe` to same location

---

## File Change Summary

### New Files
- `daemon/src/youtube.rs` - Core YouTube logic

### Modified Files
- `plugin/i18n.ts` - i18n strings
- `plugin/index.tsx` - YouTube card, search modal, loading transition
- `plugin/styles.css` - Minor additions if needed
- `plugin/types.ts` - YouTube types
- `plugin/native.ts` - NativeApi extension
- `plugin/daemonClient.ts` - Daemon client methods
- `daemon/src/server.rs` - Control routes
- `daemon/Cargo.toml` - Add yt-dlp dependency if needed

---

## Acceptance Criteria
1. YouTube button appears between Stremio and Local File in voice call UI
2. Clicking opens DOM modal with search/URL input
3. Search returns grid of videos (no live streams)
4. Clicking video transitions to loading screen → playback
5. No Electron windows opened at any point
6. MP4 H.264+AAC ≤1080p selected for DirectPlay/Remux
7. Inherits tunnel/P2P/sync/health/CC/subtitles
8. Clear ES/EN errors for live streams/extraction failures
9. All verification commands pass
10. Deployed addon works in Discord