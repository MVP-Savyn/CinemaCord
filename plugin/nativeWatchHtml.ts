import type { CinemaRoomSnapshot } from "./types";

export function renderCinemaPlayerHtml(params: {
    snapshot: CinemaRoomSnapshot;
    embed: boolean;
    isHost: boolean;
    hostSecret?: string;
}): string {
    const safeBoot = JSON.stringify({
        embed: params.embed,
        isHost: params.isHost,
        hostSecret: params.hostSecret || "",
        snapshot: params.snapshot
    }).replace(/</g, "\\u003c");

    const title = params.snapshot.media?.title || "CinemaCord";
    const subTitle = params.snapshot.media?.subtitle || "";
    const fullTitle = subTitle ? `${title} - ${subTitle}` : title;
    const escapedTitle = fullTitle.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" />
<meta name="theme-color" content="#040308" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='%236e4cf0'/%3E%3Cstop offset='100%25' stop-color='%23a78bfa'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect x='4' y='10' width='56' height='44' rx='12' fill='%230d0a1a' stroke='url(%23g)' stroke-width='4'/%3E%3Cpolygon points='26,21 44,32 26,43' fill='url(%23g)'/%3E%3C/svg%3E" />
<title>${escapedTitle} · CinemaCord</title>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js"></script>
<style>
  * { box-sizing: border-box; }
  button:focus { outline: none; }
  button:focus-visible {
    outline: 1.5px solid rgba(157, 130, 255, 0.78);
    outline-offset: 2px;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    min-height: 100dvh;
    background: #040308;
    color: #f4f4f8;
    font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
    overflow: hidden;
    user-select: none;
  }
  .stage:fullscreen,
  .stage:-webkit-full-screen {
    position: fixed !important;
    inset: 0 !important;
    width: 100vw !important;
    height: 100dvh !important;
    min-height: 100dvh !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #040308 !important;
  }
  .stage {
    /* Monitor-based scale (set via JS from screen resolution so controls never shrink in Discord tiles) */
    --ui-unit: 16px;
    --ui-icon: calc(var(--ui-unit) * 1.38);
    --ui-icon-lg: calc(var(--ui-unit) * 1.65);
    position: relative;
    width: 100%;
    height: 100%;
    background: #040308;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .stage.idle { cursor: none; }
  video {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #000;
    outline: none;
    transition: transform 180ms ease;
  }

  /* Subtitles Custom Binary-Search Overlay */
  .sub-overlay {
    position: absolute;
    left: 6%;
    right: 6%;
    bottom: calc(var(--ui-unit) * 6.2 + var(--sub-pos, 0px));
    text-align: center;
    font-size: calc(clamp(16px, 2.35vw, 34px) * var(--sub-scale, 1));
    font-weight: 600;
    line-height: 1.36;
    color: #ffffff;
    pointer-events: none;
    z-index: 4;
    display: none;
    transition: bottom 200ms ease;
    text-shadow:
      0 2px 6px rgba(0, 0, 0, 0.96),
      -1.5px -1.5px 0 #000,
      1.5px -1.5px 0 #000,
      -1.5px 1.5px 0 #000,
      1.5px 1.5px 0 #000,
      0 0 12px rgba(0, 0, 0, 0.85);
  }
  .stage.idle .sub-overlay,
  .stage.sync-mode .sub-overlay {
    bottom: calc(var(--ui-unit) * 2.1 + var(--sub-pos, 0px));
  }
  .stage.sync-mode .osc,
  .stage.sync-mode .top-bar,
  .stage.sync-mode .osd,
  .stage.sync-mode .popover,
  .stage.sync-mode .center-play {
    opacity: 0 !important;
    pointer-events: none !important;
  }

  /* Live Subtitle Sync Bar (DiscordP2P logic + Stremio purple aesthetic) */
  .sync-bar {
    position: absolute;
    top: 22px;
    left: 50%;
    transform: translateX(-50%);
    display: none;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(16, 13, 34, 0.88);
    border: 1px solid rgba(157, 130, 255, 0.22);
    backdrop-filter: blur(14px);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
    z-index: 12;
  }
  .stage.sync-mode .sync-bar { display: flex; }
  .sync-play, .sync-done {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    border: none;
    background: transparent;
    color: rgba(255, 255, 255, 0.9);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform 120ms ease, color 120ms ease;
  }
  .sync-play:hover, .sync-done:hover { color: #a78bfa; transform: scale(1.08); }
  .sync-step {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    border: none;
    background: rgba(255, 255, 255, 0.09);
    color: #fff;
    font-size: 18px;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 120ms ease, transform 100ms ease;
  }
  .sync-step:hover { background: rgba(123, 91, 245, 0.85); }
  .sync-step:active { transform: scale(0.94); }
  .sync-val {
    min-width: 64px;
    padding: 4px 6px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #c4b5fd;
    font-size: 15px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    font-family: inherit;
    text-align: center;
  }
  .sync-val:hover { color: #fff; }

  /* OSD status toast */
  .osd {
    position: absolute;
    top: calc(var(--ui-unit) * 3.4);
    left: calc(var(--ui-unit) * 1.4);
    font-size: calc(var(--ui-unit) * 0.94);
    font-weight: 600;
    color: #fff;
    text-shadow: 0 2px 10px rgba(0, 0, 0, 0.92);
    opacity: 0;
    transition: opacity 160ms ease;
    pointer-events: none;
    z-index: 9;
  }
  .osd.visible { opacity: 1; }

  /* Top Bar (Stremio clean gradient header) */
  .top-bar {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    padding: calc(var(--ui-unit) * 0.95) calc(var(--ui-unit) * 1.4) calc(var(--ui-unit) * 2.1);
    background: linear-gradient(to bottom, rgba(7, 5, 16, 0.84) 0%, rgba(7, 5, 16, 0.42) 55%, rgba(7, 5, 16, 0) 100%);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--ui-unit) * 0.8);
    opacity: 1;
    transition: opacity 220ms ease;
    z-index: 6;
    pointer-events: none;
  }
  .stage.idle .top-bar {
    opacity: 0;
    pointer-events: none;
  }
  .top-left, .top-right {
    display: flex;
    align-items: center;
    gap: calc(var(--ui-unit) * 0.45);
    min-width: 0;
    pointer-events: auto;
  }
  .viewer-pill {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--ui-unit) * 0.36);
    padding: calc(var(--ui-unit) * 0.26) calc(var(--ui-unit) * 0.56);
    border-radius: 999px;
    border: 1px solid rgba(157, 130, 255, 0.28);
    background: rgba(16, 13, 34, 0.68);
    backdrop-filter: blur(8px);
    color: #f4f4f8;
    font-size: calc(var(--ui-unit) * 0.78);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    font-family: inherit;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 120ms ease, border-color 120ms ease, transform 120ms ease;
  }
  .viewer-pill:hover {
    background: rgba(123, 91, 245, 0.85);
    border-color: transparent;
    transform: scale(1.05);
  }
  .viewer-pill svg {
    width: calc(var(--ui-unit) * 1.05);
    height: calc(var(--ui-unit) * 1.05);
  }
  .movie-title {
    font-size: calc(var(--ui-unit) * 0.88);
    font-weight: 600;
    color: rgba(255, 255, 255, 0.94);
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.9);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    letter-spacing: 0.01em;
  }

  /* Center Play / Waiting / Rebuffer Overlay */
  .waiting-card {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: none;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    z-index: 7;
    pointer-events: none;
    text-align: center;
  }
  .spinner {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 3px solid rgba(157, 130, 255, 0.22);
    border-top-color: #9d82ff;
    animation: ccSpin 0.85s linear infinite;
  }
  .waiting-text {
    font-size: 13px;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.82);
    text-shadow: 0 2px 8px rgba(0, 0, 0, 0.95);
  }
  @keyframes ccSpin { to { transform: rotate(360deg); } }

  .center-play {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: calc(var(--ui-unit) * 4.3);
    height: calc(var(--ui-unit) * 4.3);
    border-radius: 999px;
    border: 1.5px solid rgba(255, 255, 255, 0.34);
    background: rgba(16, 13, 34, 0.72);
    backdrop-filter: blur(10px);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    z-index: 7;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.65);
    transition: transform 150ms ease, background 150ms ease, border-color 150ms ease, opacity 180ms ease;
  }
  .center-play svg {
    width: calc(var(--ui-unit) * 1.9);
    height: calc(var(--ui-unit) * 1.9);
  }
  .center-play:hover {
    transform: translate(-50%, -50%) scale(1.07);
    background: rgba(123, 91, 245, 0.92);
    border-color: transparent;
  }
  .center-play.hidden {
    opacity: 0;
    pointer-events: none;
    transform: translate(-50%, -50%) scale(0.92);
  }

  /* Bottom Stremio OSC Deck */
  .osc {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: calc(var(--ui-unit) * 2.8) calc(var(--ui-unit) * 1.4) calc(var(--ui-unit) * 0.92);
    background: linear-gradient(to top, rgba(6, 4, 14, 0.92) 0%, rgba(6, 4, 14, 0.56) 56%, rgba(6, 4, 14, 0) 100%);
    display: flex;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.48);
    opacity: 1;
    transition: opacity 220ms ease;
    z-index: 6;
  }
  .stage.idle .osc {
    opacity: 0;
    pointer-events: none;
  }
  .time-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: calc(var(--ui-unit) * 0.74);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: rgba(255, 255, 255, 0.9);
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
    line-height: 1;
  }
  .seek-wrap {
    position: relative;
    width: 100%;
    height: calc(var(--ui-unit) * 1.15);
    display: flex;
    align-items: center;
    cursor: pointer;
    touch-action: none;
  }
  .seek-wrap.locked { cursor: not-allowed; }
  .seek-track {
    position: relative;
    width: 100%;
    height: calc(var(--ui-unit) * 0.22);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.22);
    transition: height 120ms ease;
  }
  .seek-wrap:not(.locked):hover .seek-track { height: calc(var(--ui-unit) * 0.34); }
  .seek-buf {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 0%;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
  }
  .seek-fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 0%;
    border-radius: 999px;
    background: linear-gradient(90deg, #6d4aff, #9d82ff);
  }
  .seek-thumb {
    position: absolute;
    top: 50%;
    left: 0%;
    width: calc(var(--ui-unit) * 0.78);
    height: calc(var(--ui-unit) * 0.78);
    border-radius: 999px;
    background: #c4b5fd;
    transform: translate(-50%, -50%) scale(0.9);
    box-shadow: 0 0 10px rgba(139, 92, 246, 0.95), 0 0 0 3px rgba(157, 130, 255, 0.25);
    transition: transform 120ms ease;
  }
  .seek-wrap:not(.locked):hover .seek-thumb {
    transform: translate(-50%, -50%) scale(1.15);
    background: #ffffff;
  }
  .hover-time {
    position: absolute;
    bottom: calc(var(--ui-unit) * 1.25);
    transform: translateX(-50%);
    padding: calc(var(--ui-unit) * 0.2) calc(var(--ui-unit) * 0.45);
    border-radius: 6px;
    background: rgba(16, 13, 34, 0.92);
    border: 1px solid rgba(157, 130, 255, 0.22);
    font-size: calc(var(--ui-unit) * 0.72);
    font-variant-numeric: tabular-nums;
    color: #fff;
    display: none;
    pointer-events: none;
    white-space: nowrap;
  }

  .osc-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--ui-unit) * 0.65);
    min-height: calc(var(--ui-unit) * 1.85);
  }
  .osc-group {
    display: flex;
    align-items: center;
    gap: calc(var(--ui-unit) * 0.42);
    min-width: 0;
  }
  .osc-group.right { gap: calc(var(--ui-unit) * 0.5); }

  /* Crisp unboxed white Stremio icons (uniform monitor-based scale across all window sizes!) */
  .icon-btn {
    background: transparent;
    border: none;
    padding: calc(var(--ui-unit) * 0.2);
    margin: 0;
    color: rgba(255, 255, 255, 0.88);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-decoration: none;
    flex-shrink: 0;
    transition: color 120ms ease, transform 120ms ease, opacity 120ms ease;
  }
  .icon-btn svg {
    width: var(--ui-icon);
    height: var(--ui-icon);
    display: block;
  }
  #playBtn svg {
    width: var(--ui-icon-lg);
    height: var(--ui-icon-lg);
  }
  #topBackBtn {
    padding: calc(var(--ui-unit) * 0.25);
  }
  #topBackBtn svg {
    width: calc(var(--ui-unit) * 2.15);
    height: calc(var(--ui-unit) * 2.15);
  }
  .icon-btn:hover { color: #ffffff; transform: scale(1.1); }
  .icon-btn.accent { color: #a78bfa; }
  .icon-btn.locked-ctrl { opacity: 0.34; cursor: not-allowed; }
  .icon-btn.locked-ctrl:hover { transform: none; color: rgba(255, 255, 255, 0.5); }

  .vol-box {
    display: inline-flex;
    align-items: center;
    gap: calc(var(--ui-unit) * 0.5);
  }
  .vol-slider {
    width: calc(var(--ui-unit) * 5.4);
    height: calc(var(--ui-unit) * 0.22);
    appearance: none;
    -webkit-appearance: none;
    background: linear-gradient(to right, #ffffff var(--vol-pct, 80%), rgba(255, 255, 255, 0.26) var(--vol-pct, 80%));
    border-radius: 999px;
    outline: none;
    cursor: pointer;
  }
  .vol-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: calc(var(--ui-unit) * 0.7);
    height: calc(var(--ui-unit) * 0.7);
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 1px 6px rgba(0, 0, 0, 0.7);
    cursor: pointer;
  }
  .vol-slider::-moz-range-thumb {
    width: calc(var(--ui-unit) * 0.7);
    height: calc(var(--ui-unit) * 0.7);
    border: none;
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 1px 6px rgba(0, 0, 0, 0.7);
    cursor: pointer;
  }

  /* Stremio Floating Dark-Purple Popover Card */
  .popover {
    position: absolute;
    bottom: calc(var(--ui-unit) * 4.4);
    right: calc(var(--ui-unit) * 1.4);
    min-width: calc(var(--ui-unit) * 14.2);
    max-width: min(calc(var(--ui-unit) * 22), calc(100vw - 24px));
    max-height: min(64vh, calc(100vh - 108px));
    overflow-y: auto;
    padding: calc(var(--ui-unit) * 0.74);
    border-radius: calc(var(--ui-unit) * 0.92);
    background: rgba(16, 13, 34, 0.94);
    border: 1px solid rgba(157, 130, 255, 0.16);
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.78);
    backdrop-filter: blur(18px);
    display: none;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.25);
    z-index: 10;
  }
  .popover.open { display: flex; }
  .popover.wide { max-width: min(calc(var(--ui-unit) * 38), calc(100vw - 24px)); width: max-content; }

  /* Magnet External-Source Warning Modal */
  .warn-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(4, 3, 10, 0.72);
    backdrop-filter: blur(8px);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 25;
  }
  .warn-backdrop.open { display: flex; }
  .warn-card {
    width: min(calc(var(--ui-unit) * 26), calc(100vw - 28px));
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    padding: calc(var(--ui-unit) * 1.1) calc(var(--ui-unit) * 1.2);
    border-radius: calc(var(--ui-unit) * 0.92);
    background: rgba(16, 13, 34, 0.97);
    border: 1px solid rgba(251, 191, 36, 0.36);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.88);
    display: flex;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.65);
    color: #f4f4f8;
  }
  .warn-title {
    display: flex;
    align-items: center;
    gap: calc(var(--ui-unit) * 0.5);
    font-size: calc(var(--ui-unit) * 0.9);
    font-weight: 700;
    color: #fde68a;
  }
  .warn-body {
    font-size: calc(var(--ui-unit) * 0.74);
    line-height: 1.48;
    color: rgba(244, 244, 248, 0.84);
  }
  .warn-body strong { color: #ffffff; }
  .warn-actions {
    display: flex;
    justify-content: flex-end;
    gap: calc(var(--ui-unit) * 0.55);
    margin-top: calc(var(--ui-unit) * 0.2);
  }
  .warn-btn {
    border: none;
    border-radius: calc(var(--ui-unit) * 0.52);
    padding: calc(var(--ui-unit) * 0.48) calc(var(--ui-unit) * 0.88);
    font-size: calc(var(--ui-unit) * 0.74);
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    transition: filter 120ms ease, background 120ms ease;
  }
  .warn-btn.cancel {
    background: rgba(255, 255, 255, 0.1);
    color: #e5e7eb;
  }
  .warn-btn.cancel:hover { background: rgba(255, 255, 255, 0.18); }
  .warn-btn.confirm {
    background: #6d4aff;
    color: #ffffff;
  }
  .warn-btn.confirm:hover { filter: brightness(1.12); }
  .warn-btn.guide {
    background: rgba(157, 130, 255, 0.16);
    color: #ddd6fe;
    margin-right: auto;
  }
  .warn-btn.guide:hover { background: rgba(157, 130, 255, 0.28); color: #fff; }
  .warn-guide {
    display: none;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.48);
    padding: calc(var(--ui-unit) * 0.68);
    border-radius: calc(var(--ui-unit) * 0.62);
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(157, 130, 255, 0.22);
    font-size: calc(var(--ui-unit) * 0.68);
    line-height: 1.44;
    color: rgba(244, 244, 248, 0.88);
  }
  .warn-guide.open { display: flex; }
  .warn-guide-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(var(--ui-unit) * 0.42);
  }
  .warn-chip-btn {
    border: 1px solid rgba(157, 130, 255, 0.34);
    background: rgba(109, 74, 255, 0.2);
    color: #e9d5ff;
    border-radius: calc(var(--ui-unit) * 0.42);
    padding: calc(var(--ui-unit) * 0.28) calc(var(--ui-unit) * 0.56);
    font-size: calc(var(--ui-unit) * 0.65);
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .warn-chip-btn:hover { background: rgba(123, 91, 245, 0.72); color: #fff; border-color: transparent; }
  .popover::-webkit-scrollbar,
  .pop-sub-list::-webkit-scrollbar,
  .pop-sub-variants::-webkit-scrollbar { width: 5px; height: 5px; }
  .popover::-webkit-scrollbar-thumb,
  .pop-sub-list::-webkit-scrollbar-thumb,
  .pop-sub-variants::-webkit-scrollbar-thumb {
    background: rgba(167, 139, 250, 0.25);
    border-radius: 999px;
  }

  /* 3-Column Subtitles Card (scales proportionally with viewport!) */
  .pop-sub-grid {
    display: flex;
    align-items: stretch;
    gap: calc(var(--ui-unit) * 0.8);
    min-width: calc(var(--ui-unit) * 31);
    max-width: 100%;
  }
  .pop-sub-col-title {
    padding: calc(var(--ui-unit) * 0.25) calc(var(--ui-unit) * 0.6) calc(var(--ui-unit) * 0.5);
    font-size: calc(var(--ui-unit) * 0.74);
    font-weight: 700;
    color: rgba(255, 255, 255, 0.92);
    letter-spacing: 0.01em;
    white-space: nowrap;
  }
  .pop-sub-list {
    width: calc(var(--ui-unit) * 10);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.18);
    max-height: 44vh;
    overflow-y: auto;
  }
  .pop-sub-variants {
    width: calc(var(--ui-unit) * 12);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.18);
    max-height: 44vh;
    overflow-y: auto;
    padding-left: calc(var(--ui-unit) * 0.75);
    border-left: 1px solid rgba(255, 255, 255, 0.07);
  }
  .pop-sub-controls {
    width: calc(var(--ui-unit) * 10.2);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.6);
    padding-left: calc(var(--ui-unit) * 0.75);
    border-left: 1px solid rgba(255, 255, 255, 0.07);
  }

  .pop-head {
    padding: calc(var(--ui-unit) * 0.25) calc(var(--ui-unit) * 0.6) calc(var(--ui-unit) * 0.38);
    font-size: calc(var(--ui-unit) * 0.68);
    font-weight: 700;
    color: rgba(255, 255, 255, 0.56);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .pop-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--ui-unit) * 0.55);
    width: 100%;
    padding: calc(var(--ui-unit) * 0.48) calc(var(--ui-unit) * 0.68);
    border: none;
    border-radius: calc(var(--ui-unit) * 0.58);
    background: transparent;
    color: rgba(255, 255, 255, 0.84);
    font-size: calc(var(--ui-unit) * 0.76);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    font-family: inherit;
    transition: background 110ms ease, color 110ms ease;
  }
  .pop-item:hover { background: rgba(255, 255, 255, 0.07); color: #fff; }
  .pop-item.active, .pop-item.expanded {
    background: rgba(255, 255, 255, 0.09);
    color: #ffffff;
    font-weight: 600;
  }
  .pop-item-stack {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: 2px;
    flex: 1;
  }
  .pop-item-main {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pop-item-sub {
    font-size: calc(var(--ui-unit) * 0.66);
    color: rgba(255, 255, 255, 0.48);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pop-dot {
    width: calc(var(--ui-unit) * 0.38);
    height: calc(var(--ui-unit) * 0.38);
    min-width: 6px;
    min-height: 6px;
    border-radius: 999px;
    background: #22c55e;
    box-shadow: 0 0 8px rgba(34, 197, 94, 0.75);
    flex-shrink: 0;
  }
  .pop-badge {
    font-size: calc(var(--ui-unit) * 0.66);
    color: rgba(255, 255, 255, 0.55);
    flex-shrink: 0;
  }
  .pop-item-add {
    color: #a78bfa;
    font-size: calc(var(--ui-unit) * 0.72);
    margin-top: 4px;
  }
  .pop-sub-empty {
    padding: 12px 10px;
    font-size: calc(var(--ui-unit) * 0.72);
    color: rgba(255, 255, 255, 0.48);
    line-height: 1.4;
  }

  /* Subtitles Settings Steppers (matches Stremio dark pill steppers) */
  .sub-ctrl-group {
    display: flex;
    flex-direction: column;
    gap: calc(var(--ui-unit) * 0.36);
    padding: 0 2px;
  }
  .sub-ctrl-label {
    font-size: calc(var(--ui-unit) * 0.68);
    font-weight: 500;
    color: rgba(255, 255, 255, 0.62);
  }
  .sub-ctrl-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: calc(var(--ui-unit) * 0.2);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.04);
  }
  .sub-ctrl-btn {
    width: calc(var(--ui-unit) * 2.05);
    height: calc(var(--ui-unit) * 1.85);
    border: none;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
    font-size: calc(var(--ui-unit) * 0.96);
    font-weight: 500;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-family: inherit;
    transition: background 110ms ease;
  }
  .sub-ctrl-btn:hover { background: rgba(123, 91, 245, 0.85); }
  .sub-ctrl-val {
    font-size: calc(var(--ui-unit) * 0.72);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: #f4f4f8;
    min-width: calc(var(--ui-unit) * 2.7);
    text-align: center;
  }
  .sub-sync-launch {
    margin-top: 2px;
    padding: calc(var(--ui-unit) * 0.48) calc(var(--ui-unit) * 0.62);
    border: none;
    border-radius: calc(var(--ui-unit) * 0.58);
    background: rgba(123, 91, 245, 0.18);
    color: #c4b5fd;
    font-size: calc(var(--ui-unit) * 0.72);
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition: background 120ms ease, color 120ms ease;
  }
  .sub-sync-launch:hover { background: rgba(123, 91, 245, 0.9); color: #fff; }

  /* Stats Popover Card */
  .stats-card { padding: calc(var(--ui-unit) * 0.28) calc(var(--ui-unit) * 0.38); min-width: calc(var(--ui-unit) * 17.5); }
  .stats-title {
    font-size: calc(var(--ui-unit) * 0.84);
    font-weight: 700;
    color: #fff;
    margin-bottom: calc(var(--ui-unit) * 0.72);
  }
  .stats-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: calc(var(--ui-unit) * 0.72) calc(var(--ui-unit) * 0.62);
  }
  .stats-cell { display: flex; flex-direction: column; gap: 3px; }
  .stats-label { font-size: calc(var(--ui-unit) * 0.68); color: rgba(255, 255, 255, 0.52); }
  .stats-val {
    font-size: calc(var(--ui-unit) * 0.82);
    font-weight: 700;
    color: #fff;
    font-variant-numeric: tabular-nums;
  }
  .stats-actions {
    display: flex;
    gap: calc(var(--ui-unit) * 0.4);
    margin-top: calc(var(--ui-unit) * 0.72);
    padding-top: calc(var(--ui-unit) * 0.62);
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }
  .stats-action-btn {
    flex: 1;
    padding: calc(var(--ui-unit) * 0.45) calc(var(--ui-unit) * 0.56);
    border-radius: calc(var(--ui-unit) * 0.5);
    border: none;
    background: rgba(255, 255, 255, 0.08);
    color: #e5e7eb;
    font-size: calc(var(--ui-unit) * 0.72);
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
  }
  .stats-action-btn:hover { background: rgba(123, 91, 245, 0.85); color: #fff; }

  /* Embed visibility & narrow Discord tile responsiveness */
  body:not(.embed-mode) #maxBtn { display: none !important; }
  @media (max-width: 720px) {
    .pop-sub-grid { min-width: 0; flex-wrap: wrap; gap: 10px; }
    .pop-sub-list, .pop-sub-variants, .pop-sub-controls {
      width: auto;
      min-width: 150px;
      flex: 1 1 150px;
      max-height: 28vh;
    }
    .pop-sub-variants, .pop-sub-controls {
      padding-left: 0;
      border-left: none;
      padding-top: 8px;
      border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
  }
  @media (max-width: 680px) {
    #statsBtn, #speedBtn, #aspectBtn { display: none; }
    .popover { right: 10px; bottom: calc(var(--ui-unit) * 4.2); padding: 10px; }
    .popover.wide { width: calc(100vw - 20px); max-width: calc(100vw - 20px); }
  }
  @media (max-width: 500px) {
    #rwBtn, #fwBtn, .vol-slider { display: none; }
    .top-bar { padding: calc(var(--ui-unit) * 0.55) calc(var(--ui-unit) * 0.75) calc(var(--ui-unit) * 1.1); gap: calc(var(--ui-unit) * 0.4); }
    .osc { padding: calc(var(--ui-unit) * 1.4) calc(var(--ui-unit) * 0.75) calc(var(--ui-unit) * 0.55); gap: calc(var(--ui-unit) * 0.35); }
    .osc-row { gap: calc(var(--ui-unit) * 0.3); }
    .osc-group, .osc-group.right { gap: calc(var(--ui-unit) * 0.25); }
  }
  @media (max-height: 300px) {
    .top-bar { padding-top: calc(var(--ui-unit) * 0.45); padding-bottom: calc(var(--ui-unit) * 0.8); }
    .osc { padding-top: calc(var(--ui-unit) * 1.1); padding-bottom: calc(var(--ui-unit) * 0.45); }
    .popover { bottom: calc(var(--ui-unit) * 3.5); max-height: calc(100vh - 54px); }
  }
  body.pip-active .stage { cursor: grab; }
  body.pip-active .osc, body.pip-active .top-bar { cursor: default; }
  .stage.os-pip-active .top-bar,
  .stage.os-pip-active .osc,
  .stage.os-pip-active .center-play,
  .stage.os-pip-active .sub-overlay,
  .stage.os-pip-active .osd {
    opacity: 0 !important;
    pointer-events: none !important;
  }
  .stage.os-pip-active video { opacity: 0.08; transition: opacity .2s ease; }
  .os-pip-notice {
    position: absolute; inset: 0; z-index: 42; display: none;
    align-items: center; justify-content: center; padding: 20px;
    background: radial-gradient(circle at center, rgba(16, 12, 29, 0.88), rgba(4, 3, 8, 0.96));
    backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  }
  .stage.os-pip-active .os-pip-notice { display: flex; }
  .os-pip-card {
    max-width: 390px; width: 100%; border-radius: 16px; padding: 18px 20px;
    background: rgba(20, 16, 36, 0.94); border: 1px solid rgba(167, 139, 250, 0.34);
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.65); text-align: center;
    display: flex; flex-direction: column; gap: 10px; align-items: center;
  }
  .os-pip-title {
    font-size: 15px; font-weight: 700; color: #f4f2ff; letter-spacing: 0.01em;
  }
  .os-pip-text {
    font-size: 13px; line-height: 1.45; color: rgba(236, 232, 255, 0.86); margin: 0;
  }
  .os-pip-hint {
    font-size: 11.5px; line-height: 1.4; color: rgba(203, 194, 240, 0.68); margin: 0;
  }
  .os-pip-btn {
    margin-top: 4px; padding: 8px 16px; border-radius: 999px; border: 1px solid rgba(167, 139, 250, 0.45);
    background: linear-gradient(135deg, rgba(124, 58, 237, 0.88), rgba(109, 40, 217, 0.92));
    color: #ffffff; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  .os-pip-btn:active { transform: scale(0.97); }
  .ended-overlay {
    position: absolute; inset: 0; z-index: 48; display: none;
    align-items: center; justify-content: center; padding: 24px;
    background: radial-gradient(circle at center, rgba(18, 13, 34, 0.94), rgba(4, 3, 8, 0.98));
    backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  }
  .ended-overlay.open { display: flex; }
  .ended-card {
    max-width: 400px; width: 100%; border-radius: 16px; padding: 22px 24px;
    background: rgba(20, 16, 36, 0.96); border: 1px solid rgba(167, 139, 250, 0.36);
    box-shadow: 0 22px 54px rgba(0, 0, 0, 0.72); text-align: center;
    display: flex; flex-direction: column; gap: 10px; align-items: center;
  }
  .ended-title { font-size: 17px; font-weight: 700; color: #f5f3ff; }
  .ended-text { font-size: 14px; line-height: 1.48; color: rgba(236, 232, 255, 0.88); margin: 0; }
  @media (pointer: coarse) {
    .seek-wrap { height: calc(var(--ui-unit) * 1.35); }
    .seek-track { height: calc(var(--ui-unit) * 0.28); }
    .seek-thumb { width: calc(var(--ui-unit) * 0.92); height: calc(var(--ui-unit) * 0.92); }
    .sub-overlay { font-size: calc(clamp(19px, 3vw, 36px) * var(--sub-scale, 1)); }
    .waiting-text, .ended-text { font-size: 16px; }
    .stage:not(.idle):not(.sync-mode) .center-play {
      opacity: 1 !important;
      pointer-events: auto !important;
      transform: translate(-50%, -50%) scale(1) !important;
    }
  }
  @media (max-width: 480px) {
    #rwBtn, #fwBtn, .vol-slider { display: none; }
    .osc-group, .osc-group.right { gap: calc(var(--ui-unit) * 0.48); }
  }
</style>
</head>
<body>
  <div class="stage" id="stage">
    <input id="subFileInput" type="file" accept=".srt,.vtt,.ass,.ssa" style="display:none" />
    <video id="videoEl" playsinline autoplay preload="auto"></video>
    <div class="sub-overlay" id="subOverlay"></div>

    <div class="osd" id="osdPill"></div>

    <div class="os-pip-notice" id="osPipNotice" aria-live="polite">
      <div class="os-pip-card">
        <div class="os-pip-title">Picture-in-Picture activo</div>
        <p class="os-pip-text">Minimiza el navegador o cambia a Discord (sin cerrar esta pesta&#241;a) para ver los controles de la llamada debajo.</p>
        <p class="os-pip-hint">Si abriste esto dentro de Discord, toca &#8942; &rarr; Abrir en navegador para moverte libremente a la llamada.</p>
        <button class="os-pip-btn" id="osPipExitBtn" type="button">Volver al reproductor</button>
      </div>
    </div>

    <div class="ended-overlay" id="sessionEndedOverlay" role="alertdialog" aria-live="assertive">
      <div class="ended-card">
        <div class="ended-title">CinemaCord</div>
        <p class="ended-text" id="sessionEndedText">El host ha terminado la sesi&#243;n.</p>
      </div>
    </div>

    <div class="ended-overlay" id="torrentDirectOverlay" role="dialog" aria-modal="true">
      <div class="ended-card">
        <div class="ended-title">&#129522; Stream en modo Torrent Directo</div>
        <p class="ended-text" id="torrentDirectText">Esta sala comparte solo la informaci&#243;n del torrent (no pasa por t&#250;nel de v&#237;deo). Para verlo sincronizado y con OpenSubtitles necesitas unirte desde Discord en PC con el plugin CinemaCord.</p>
        <button class="os-pip-btn" id="torrentDirectCopyBtn" type="button" style="display:none">Copiar enlace Magnet</button>
      </div>
    </div>

    <div class="sync-bar" id="syncBar">
      <button class="sync-play" id="syncPlayBtn" type="button" title="Reproducir / Pausar (Espacio)">
        <svg id="syncIconPlay" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" style="display:none"><path d="M8 5v14l11-7-11-7Z"/></svg>
        <svg id="syncIconPause" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6V5Zm8 0h4v14h-4V5Z"/></svg>
      </button>
      <button class="sync-step" id="syncMinus" type="button" title="Retrasar subtítulos (mantener para acelerar)">−</button>
      <button class="sync-val" id="syncVal" type="button" title="Restablecer a 0.0s">0.0s</button>
      <button class="sync-step" id="syncPlus" type="button" title="Adelantar subtítulos (mantener para acelerar)">+</button>
      <button class="sync-done" id="syncDone" type="button" title="Cerrar modo sincronía (Esc)" aria-label="Cerrar">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>

    <div class="waiting-card" id="waitingCard">
      <div class="spinner"></div>
      <div class="waiting-text" id="waitingText">Cargando transmisión...</div>
    </div>

    <button class="center-play hidden" id="centerPlay" type="button" aria-label="Reproducir / Pausar">
      <svg id="centerIconPlay" width="32" height="32" viewBox="0 0 24 24" fill="currentColor" style="margin-left:3px"><path d="M8 5v14l11-7-11-7Z"/></svg>
      <svg id="centerIconPause" width="32" height="32" viewBox="0 0 24 24" fill="currentColor" style="display:none"><path d="M6 5h4v14H6V5Zm8 0h4v14h-4V5Z"/></svg>
    </button>

    <div class="top-bar" id="topBar">
      <div class="top-left">
        <button class="icon-btn" id="topBackBtn" type="button" title="Salir del reproductor">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <div class="movie-title" id="movieTitle">${escapedTitle}</div>
      </div>
      <div class="top-right">
        <button class="viewer-pill" id="viewerCountBtn" type="button" title="Espectadores en la sala">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          <span id="viewerCountText">1</span>
        </button>
        <button class="icon-btn" id="lockCtrlBtn" type="button" style="display:none" title="Permitir / bloquear controles de invitados"></button>
        <button class="icon-btn" id="maxBtn" type="button" title="Maximizar / Restaurar en Discord">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
        </button>
        <button class="icon-btn" id="closeRoomBtn" type="button" style="display:none" title="Cerrar sala">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
    </div>

    <div class="popover" id="popover"></div>

    <div class="warn-backdrop" id="dlWarnModal" role="dialog" aria-modal="true" aria-labelledby="dlWarnTitle">
      <div class="warn-card">
        <div class="warn-title" id="dlWarnTitle">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          <span>Aviso antes de descargar</span>
        </div>
        <div class="warn-body">
          La descarga se hace directamente desde tu dispositivo por <strong>red P2P (Magnet)</strong> para no afectar ni cortar el vídeo de la sala.<br><br>
          • <strong>Fuente externa:</strong> el archivo puede venir de servidores de terceros o webs no verificadas.<br>
          • <strong>Privacidad y operadora (ISP):</strong> sin protección, tu conexión puede ver que descargas este enlace y algunos operadores bloquean ciertos servidores.<br>
          • <strong>Consejo fácil:</strong> activa una <strong>VPN gratuita como Cloudflare WARP (1.1.1.1)</strong> o <strong>ProtonVPN</strong> antes de descargar, o configura el <strong>DNS privado de AdGuard</strong> en tu móvil/PC.
        </div>
        <div class="warn-guide" id="dlDnsGuide">
          <div><strong>1. Opción más fácil (VPN gratis que cifra DNS + descarga):</strong><br>Instala <strong>1.1.1.1 (Cloudflare WARP)</strong> o <strong>ProtonVPN</strong> y actívala con un toque antes de abrir el torrent.</div>
          <div class="warn-guide-row">
            <a class="warn-chip-btn" href="https://one.one.one.one/" target="_blank" rel="noopener noreferrer">Abrir Cloudflare WARP (1.1.1.1)</a>
            <a class="warn-chip-btn" href="https://adguard-dns.io/es/public-dns.html" target="_blank" rel="noopener noreferrer">Guía oficial AdGuard DNS</a>
          </div>
          <div><strong>2. Cambiar DNS en Android (sin apps):</strong><br>Ajustes → <em>Redes e Internet / Conexiones</em> → <em>DNS privado</em> → <em>Nombre de host del proveedor</em> → pega:</div>
          <div class="warn-guide-row">
            <button class="warn-chip-btn" id="copyDnsHostBtn" type="button">Copiar: dns.adguard-dns.com</button>
          </div>
          <div><strong>3. DNS IPv4 (Windows / Router / Wi-Fi manual):</strong><br>Primario: <code>94.140.14.14</code> · Secundario: <code>94.140.15.15</code></div>
          <div class="warn-guide-row">
            <button class="warn-chip-btn" id="copyDnsIpv4Btn" type="button">Copiar: 94.140.14.14 / 94.140.15.15</button>
          </div>
          <div style="opacity:0.7;font-size:0.9em">Nota: ningún navegador permite cambiar el DNS del sistema automáticamente por seguridad; puedes copiarlo aquí en 1 toque.</div>
        </div>
        <div class="warn-actions">
          <button class="warn-btn guide" id="dlWarnGuideBtn" type="button">Guía VPN y DNS</button>
          <button class="warn-btn cancel" id="dlWarnCancel" type="button">Cancelar</button>
          <button class="warn-btn confirm" id="dlWarnConfirm" type="button">Entiendo, descargar</button>
        </div>
      </div>
    </div>

    <div class="osc" id="osc">
      <div class="time-row">
        <span id="curTime">00:00:00</span>
        <span id="totalTime">00:00:00</span>
      </div>

      <div class="seek-wrap" id="seekWrap">
        <div class="hover-time" id="hoverTime">00:00:00</div>
        <div class="seek-track">
          <div class="seek-buf" id="seekBuf"></div>
          <div class="seek-fill" id="seekFill"></div>
          <div class="seek-thumb" id="seekThumb"></div>
        </div>
      </div>

      <div class="osc-row">
        <div class="osc-group left">
          <button class="icon-btn" id="playBtn" type="button" title="Reproducir / Pausar (Espacio)">
            <svg id="iconPlay" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" style="display:none"><path d="M8 5v14l11-7-11-7Z"/></svg>
            <svg id="iconPause" width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6V5Zm8 0h4v14h-4V5Z"/></svg>
          </button>
          <button class="icon-btn" id="rwBtn" type="button" title="Retroceder 10s (J / ←)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><text x="12" y="15.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="7" font-weight="700" font-family="system-ui">10</text></svg>
          </button>
          <button class="icon-btn" id="fwBtn" type="button" title="Adelantar 10s (L / →)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><text x="12" y="15.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="7" font-weight="700" font-family="system-ui">10</text></svg>
          </button>
          <div class="vol-box">
            <button class="icon-btn" id="muteBtn" type="button" title="Silenciar (M)"></button>
            <input class="vol-slider" id="volSlider" type="range" min="0" max="1" step="0.02" value="0.7" title="Volumen" />
          </div>
        </div>

        <div class="osc-group right">
          <button class="icon-btn" id="statsBtn" type="button" title="Estadísticas de red y sala P2P">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a14 14 0 0 0 0 18M12 3a14 14 0 0 1 0 18"/></svg>
          </button>
          <button class="icon-btn" id="speedBtn" type="button" title="Velocidad de reproducción">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>
          </button>
          <button class="icon-btn" id="aspectBtn" type="button" title="Modo de pantalla (Original / Recortar / Estirar / Zoom)">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 10h2v4H8M16 14h-2v-4h2"/></svg>
          </button>
          <button class="icon-btn" id="subBtn" type="button" title="Subtítulos y sincronía (C / Z / X)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 14H4V6h16v12ZM6 10h2v2H6v-2Zm0 4h8v2H6v-2Zm10 0h2v2h-2v-2Zm-6-4h8v2h-8v-2Z"/></svg>
          </button>
          <button class="icon-btn" id="audioBtn" type="button" title="Pista de audio">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>
          </button>
          <button class="icon-btn" id="pipBtn" type="button" title="Picture-in-Picture (clic izq. mover · clic der. redimensionar)">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor" stroke="none"/></svg>
          </button>
          <button class="icon-btn" id="fsBtn" type="button" title="Pantalla completa (F)">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M7 14H5v5h5v-2H7v-3Zm-2-4h2V7h3V5H5v5Zm12 7h-3v2h5v-5h-2v3ZM14 5v2h3v3h2V5h-5Z"/></svg>
          </button>
          <button class="icon-btn" id="moreBtn" type="button" title="Opciones de sala y reproductor">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
          </button>
        </div>
      </div>
    </div>
  </div>

<script>
(() => {
  const BOOT = ${safeBoot};
  const stage = document.getElementById("stage");
  const video = document.getElementById("videoEl");
  const subOverlay = document.getElementById("subOverlay");
  const subFileInput = document.getElementById("subFileInput");
  const osdPill = document.getElementById("osdPill");
  const waitingCard = document.getElementById("waitingCard");
  const waitingText = document.getElementById("waitingText");
  const centerPlay = document.getElementById("centerPlay");
  const centerIconPlay = document.getElementById("centerIconPlay");
  const centerIconPause = document.getElementById("centerIconPause");
  const topBar = document.getElementById("topBar");
  const movieTitle = document.getElementById("movieTitle");
  const topBackBtn = document.getElementById("topBackBtn");
  const viewerCountBtn = document.getElementById("viewerCountBtn");
  const viewerCountText = document.getElementById("viewerCountText");
  const lockCtrlBtn = document.getElementById("lockCtrlBtn");
  const maxBtn = document.getElementById("maxBtn");
  const closeRoomBtn = document.getElementById("closeRoomBtn");
  const osc = document.getElementById("osc");
  const popover = document.getElementById("popover");
  const dlWarnModal = document.getElementById("dlWarnModal");
  const dlDnsGuide = document.getElementById("dlDnsGuide");
  const dlWarnGuideBtn = document.getElementById("dlWarnGuideBtn");
  const copyDnsHostBtn = document.getElementById("copyDnsHostBtn");
  const copyDnsIpv4Btn = document.getElementById("copyDnsIpv4Btn");
  const dlWarnCancel = document.getElementById("dlWarnCancel");
  const dlWarnConfirm = document.getElementById("dlWarnConfirm");
  const curTimeEl = document.getElementById("curTime");
  const totalTimeEl = document.getElementById("totalTime");
  const seekWrap = document.getElementById("seekWrap");
  const hoverTime = document.getElementById("hoverTime");
  const seekBuf = document.getElementById("seekBuf");
  const seekFill = document.getElementById("seekFill");
  const seekThumb = document.getElementById("seekThumb");
  const playBtn = document.getElementById("playBtn");
  const iconPlay = document.getElementById("iconPlay");
  const iconPause = document.getElementById("iconPause");
  const rwBtn = document.getElementById("rwBtn");
  const fwBtn = document.getElementById("fwBtn");
  const muteBtn = document.getElementById("muteBtn");
  const volSlider = document.getElementById("volSlider");
  const statsBtn = document.getElementById("statsBtn");
  const speedBtn = document.getElementById("speedBtn");
  const aspectBtn = document.getElementById("aspectBtn");
  const subBtn = document.getElementById("subBtn");
  const audioBtn = document.getElementById("audioBtn");
  const pipBtn = document.getElementById("pipBtn");
  const fsBtn = document.getElementById("fsBtn");
  const moreBtn = document.getElementById("moreBtn");
  const syncBar = document.getElementById("syncBar");
  const syncPlayBtn = document.getElementById("syncPlayBtn");
  const syncIconPlay = document.getElementById("syncIconPlay");
  const syncIconPause = document.getElementById("syncIconPause");
  const syncMinus = document.getElementById("syncMinus");
  const syncPlus = document.getElementById("syncPlus");
  const syncVal = document.getElementById("syncVal");
  const syncDone = document.getElementById("syncDone");

  if (BOOT.embed) document.body.classList.add("embed-mode");

  const viewerId = "v_" + Math.random().toString(36).slice(2, 10);
  const state = {
    snapshot: BOOT.snapshot,
    isHost: Boolean(BOOT.isHost),
    hostSecret: BOOT.hostSecret || "",
    viewerId,
    hls: null,
    epochLoaded: -1,
    directPlayUrl: null,
    activeHlsAudioIdx: 0,
    openSubsCache: [],
    openSubsLoadedFor: "",
    localSubCounter: 0,
    localSubs: [],
    activeSubId: "off",
    selectedSubLang: null,
    subCues: [],
    lastCueHtml: "",
    subOffsetSec: 0,
    subSizePct: 100,
    subPosPct: 0,
    syncModeActive: false,
    displayModeIdx: 0,
    seeking: false,
    inPip: false,
    suppressNextVideoClick: false,
    pendingSeekTarget: null,
    pendingHlsJump: null,
    serverSeeking: false,
    sessionEnded: false,
    seekDebounceTimer: null,
    seekRequestSeq: 0,
    activeMenu: null,
    menuAnchor: null,
    hostSuppressSyncUntil: 0,
    lastSnapReceivedAtMs: performance.now(),
    lastSseEventAtMs: Date.now(),
    epochLoadedAtMs: 0,
    lastHlsReloadAtMs: 0,
    lastHostTickSentAtMs: 0,
    lastHostTickEpoch: -1,
    lastTouchAt: 0,
    wasIdleBeforeTap: false,
    firstClickVolDone: false,
    autoFsArmed: false,
    exitedFsToPip: false,
    lastAllowedAllCtrl: Boolean(BOOT.snapshot && BOOT.snapshot.allowAllControl),
    compatRequestedForEpoch: -1,
    p2pPeers: new Map(),
    p2pSegCache: new Map(),
    p2pCacheBytes: 0,
    p2pPendingReq: new Map(),
    p2pSavedBytes: 0,
    p2pHttpBytes: 0,
    p2pLastSampleAt: Date.now(),
    p2pLastSampleBytes: 0,
    p2pSpeedBps: 0
  };

  const SVG_NS = "http://www.w3.org/2000/svg";
  const DISPLAY_MODES = [
    { name: "Original", fit: "contain", scale: 1 },
    { name: "Recortar (Llenar)", fit: "cover", scale: 1 },
    { name: "Estirar", fit: "fill", scale: 1 },
    { name: "Zoom 125%", fit: "contain", scale: 1.25 },
    { name: "Cine 21:9", fit: "contain", scale: 1.33 }
  ];

  // Restore user preferences (first click activates unmuted 70% sound cleanly)
  let desiredVolume = 0.7;
  try {
    const savedVol = Number(localStorage.getItem("cc_vol"));
    if (localStorage.getItem("cc_vol") !== null && Number.isFinite(savedVol) && savedVol > 0.05 && savedVol <= 1) {
      desiredVolume = savedVol;
    }
    const savedSize = Number(localStorage.getItem("cc_sub_size"));
    if (Number.isFinite(savedSize) && savedSize >= 60 && savedSize <= 220) state.subSizePct = savedSize;
    const savedPos = Number(localStorage.getItem("cc_sub_pos"));
    if (Number.isFinite(savedPos) && savedPos >= -20 && savedPos <= 80) state.subPosPct = savedPos;
  } catch {}
  video.volume = desiredVolume;

  function applyMonitorUiScale() {
    try {
      const sw = Math.max(320, Number((window.screen && window.screen.width) || window.innerWidth || 1280));
      const sh = Math.max(320, Number((window.screen && window.screen.height) || window.innerHeight || 720));
      const isCoarseTouch = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
      if (isCoarseTouch) {
        const shortSide = Math.min(sw, sh);
        const touchUnit = Math.max(18.5, Math.min(22.5, Math.round(shortSide * 0.048 * 10) / 10));
        stage.style.setProperty("--ui-unit", touchUnit + "px");
        return;
      }
      const diag = Math.min(sw * 0.0086, sh * 0.0155);
      const unit = Math.max(14, Math.min(19.5, Math.round(diag * 10) / 10));
      stage.style.setProperty("--ui-unit", unit + "px");
    } catch {
      stage.style.setProperty("--ui-unit", "16px");
    }
  }
  applyMonitorUiScale();
  window.addEventListener("resize", applyMonitorUiScale);

  function applySubAppearance() {
    stage.style.setProperty("--sub-scale", String(state.subSizePct / 100));
    stage.style.setProperty("--sub-pos", Math.round(state.subPosPct * 2.4) + "px");
  }
  applySubAppearance();

  function canControl() {
    return state.isHost || Boolean(state.snapshot && state.snapshot.allowAllControl);
  }

  let osdTimer = null;
  function showOsd(msg, ms) {
    osdPill.textContent = msg;
    osdPill.classList.add("visible");
    if (osdTimer) clearTimeout(osdTimer);
    osdTimer = setTimeout(() => { osdPill.classList.remove("visible"); }, ms || 1400);
  }

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = n => String(n).padStart(2, "0");
    return pad(h) + ":" + pad(m) + ":" + pad(r);
  }

  function createSvgEl(paths, size) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", String(size || 16));
    svg.setAttribute("height", String(size || 16));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "currentColor");
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    }
    return svg;
  }

  function getStartOffset() {
    return (state.snapshot && state.snapshot.hls && Number(state.snapshot.hls.startOffsetSec)) || 0;
  }

  function currentAbsTime() {
    return getStartOffset() + (video.currentTime || 0);
  }

  function getTotalDuration() {
    const snapDur = (state.snapshot && state.snapshot.hls && Number(state.snapshot.hls.durationSec)) || 0;
    const vidDur = Number.isFinite(video.duration) && video.duration > 0 ? getStartOffset() + video.duration : 0;
    return Math.max(snapDur, vidDur);
  }

  function liveExpectedTime(snap) {
    if (!snap) return 0;
    const base = Number(snap.expectedTimeSec || 0);
    if (snap.paused) return base;
    const elapsed = Math.max(0, (performance.now() - state.lastSnapReceivedAtMs) / 1000);
    return base + elapsed * (Number(snap.playbackRate) || 1);
  }

  // Idle auto-hide OSC
  let idleTimer = null;
  function revealOsc() {
    stage.classList.remove("idle");
    if (idleTimer) clearTimeout(idleTimer);
    if (!video.paused && !state.activeMenu && !state.seeking && !state.syncModeActive) {
      idleTimer = setTimeout(() => {
        if (!video.paused && !state.activeMenu && !state.seeking && !state.syncModeActive) {
          stage.classList.add("idle");
        }
      }, 3200);
    }
  }
  stage.addEventListener("mousemove", revealOsc);
  stage.addEventListener("mousedown", revealOsc);
  stage.addEventListener("touchstart", () => {
    state.lastTouchAt = Date.now();
    if (stage.classList.contains("idle")) state.wasIdleBeforeTap = true;
    revealOsc();
  }, { passive: true });
  stage.addEventListener("mouseleave", () => {
    if (!video.paused && !state.activeMenu && !state.seeking) stage.classList.add("idle");
  });

  // Top & Embed Controls
  const sessionEndedOverlay = document.getElementById("sessionEndedOverlay");
  const sessionEndedText = document.getElementById("sessionEndedText");
  let roomEs = null;

  function isSeekInProgress() {
    if (state.pendingSeekTarget !== null || state.serverSeeking) return true;
    return waitingCard.style.display === "flex" && /saltando/i.test(waitingText.textContent || "");
  }

  function showSessionEndedScreen(reason) {
    if (state.isHost || state.sessionEnded) return;
    state.sessionEnded = true;
    state.serverSeeking = false;
    state.pendingSeekTarget = null;
    try { if (roomEs) roomEs.close(); } catch {}
    roomEs = null;
    if (state.hls) {
      try { state.hls.destroy(); } catch {}
      state.hls = null;
    }
    try {
      if (document.pictureInPictureElement && document.exitPictureInPicture) {
        void document.exitPictureInPicture().catch(() => {});
      }
    } catch {}
    try { video.pause(); } catch {}
    try { video.removeAttribute("src"); video.load(); } catch {}
    waitingCard.style.display = "none";
    centerPlay.classList.add("hidden");
    osPipStage?.classList.remove("os-pip-active");
    if (sessionEndedText) {
      sessionEndedText.textContent = reason || "El host ha terminado la sesión.";
    }
    if (sessionEndedOverlay) {
      sessionEndedOverlay.classList.add("open");
    }
    if (BOOT.embed && !state.isHost) {
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "ended" }, "*"); } catch {}
    }
  }

  function closeOrExitPlayer() {
    if (state.isHost && !BOOT.embed) {
      const tok = state.snapshot && state.snapshot.token;
      if (tok) {
        const headers = { "Content-Type": "application/json" };
        if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
        void fetch("/api/room/" + encodeURIComponent(tok) + "/action", {
          method: "POST",
          headers,
          keepalive: true,
          body: JSON.stringify({ action: "close_room", hostSecret: state.hostSecret })
        }).catch(() => {});
      }
    }
    if (BOOT.embed) {
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "close" }, "*"); } catch {}
    } else if (history.length > 1) {
      history.back();
    } else {
      window.close();
    }
  }
  topBackBtn.onclick = e => {
    e.stopPropagation();
    closeOrExitPlayer();
  };
  if (viewerCountBtn) {
    viewerCountBtn.onclick = e => {
      e.stopPropagation();
      openStatsCard(viewerCountBtn);
    };
  }
  if (BOOT.embed && maxBtn) {
    maxBtn.onclick = e => {
      e.stopPropagation();
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "toggleMaximize" }, "*"); } catch {}
    };
  }
  if (BOOT.embed || state.isHost) {
    closeRoomBtn.style.display = "inline-flex";
    closeRoomBtn.onclick = e => {
      e.stopPropagation();
      closeOrExitPlayer();
    };
  }
  if (state.isHost) {
    lockCtrlBtn.style.display = "inline-flex";
    lockCtrlBtn.onclick = async e => {
      e.stopPropagation();
      const next = !(state.snapshot && state.snapshot.allowAllControl);
      await sendRoomAction("toggle_control", { allowAllControl: next });
      showOsd(next ? "Todos pueden controlar" : "Solo tú controlas", 1500);
    };
  }

  function updateHostLockUI(notifyGuest) {
    const allowedAll = Boolean(state.snapshot && state.snapshot.allowAllControl);
    const ctrlOk = canControl();
    const jumping = isSeekInProgress();
    seekWrap.classList.toggle("locked", !ctrlOk);
    playBtn.classList.toggle("locked-ctrl", !ctrlOk || jumping);
    syncPlayBtn.classList.toggle("locked-ctrl", !ctrlOk || jumping);
    rwBtn.classList.toggle("locked-ctrl", !ctrlOk);
    fwBtn.classList.toggle("locked-ctrl", !ctrlOk);
    if (viewerCountText) {
      viewerCountText.textContent = String(Math.max(1, Number((state.snapshot && state.snapshot.viewers) || 1)));
    }
    if (notifyGuest && !state.isHost && allowedAll !== state.lastAllowedAllCtrl) {
      showOsd(allowedAll ? "El host ha desbloqueado los controles" : "Controles bloqueados por el host", 2000);
    }
    state.lastAllowedAllCtrl = allowedAll;

    if (state.isHost) {
      lockCtrlBtn.innerHTML = allowedAll
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
      lockCtrlBtn.title = allowedAll ? "Todos controlan (clic para bloquear)" : "Solo tú controlas (clic para permitir a todos)";
    }
  }

  // Volume UI
  function syncVolumeUI() {
    const muted = video.muted || video.volume <= 0.001;
    const pct = muted ? 0 : Math.round(video.volume * 100);
    volSlider.value = String(muted ? 0 : video.volume);
    volSlider.style.setProperty("--vol-pct", pct + "%");
    if (muted) {
      muteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63Zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71ZM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3ZM12 4 9.91 6.09 12 8.18V4Z"/></svg>';
    } else if (pct < 48) {
      muteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M7 9v6h4l5 5V4l-5 5H7Zm9.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02Z"/></svg>';
    } else {
      muteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3Zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02ZM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77Z"/></svg>';
    }
  }
  syncVolumeUI();

  function activateFirstClickVolume70() {
    if (state.firstClickVolDone) return false;
    state.firstClickVolDone = true;
    if (!video.muted && video.volume > 0.05) return false;
    desiredVolume = 0.7;
    video.volume = 0.7;
    video.muted = false;
    try { localStorage.setItem("cc_vol", "0.7"); } catch {}
    syncVolumeUI();
    showOsd("Volumen: 70%", 1000);
    return true;
  }

  stage.addEventListener("pointerdown", e => {
    if (state.firstClickVolDone) return;
    const t = e.target;
    if (t && t.closest && t.closest(".vol-slider, #muteBtn, #topBackBtn, #closeRoomBtn, #viewerCountBtn, #lockCtrlBtn, #maxBtn, #pipBtn, #fsBtn")) {
      return;
    }
    if (video.muted) {
      activateFirstClickVolume70();
    }
  }, true);

  muteBtn.onclick = e => {
    e.stopPropagation();
    if (!state.firstClickVolDone && video.muted) {
      activateFirstClickVolume70();
      return;
    }
    state.firstClickVolDone = true;
    video.muted = !video.muted;
    if (!video.muted && video.volume <= 0.01) {
      desiredVolume = 0.7;
      video.volume = desiredVolume;
    }
    syncVolumeUI();
    showOsd(video.muted ? "Silenciado" : ("Volumen: " + Math.round(video.volume * 100) + "%"), 900);
  };

  volSlider.oninput = () => {
    state.firstClickVolDone = true;
    const v = Number(volSlider.value);
    desiredVolume = v;
    video.muted = v <= 0.001;
    video.volume = v;
    try { localStorage.setItem("cc_vol", String(v)); } catch {}
    syncVolumeUI();
  };

  // Playback State UI
  function syncPlayStateUI() {
    const paused = video.paused;
    const jumping = isSeekInProgress();
    iconPlay.style.display = paused ? "block" : "none";
    iconPause.style.display = paused ? "none" : "block";
    syncIconPlay.style.display = paused ? "block" : "none";
    syncIconPause.style.display = paused ? "none" : "block";
    if (centerIconPlay) centerIconPlay.style.display = paused ? "block" : "none";
    if (centerIconPause) centerIconPause.style.display = paused ? "none" : "block";
    centerPlay.classList.toggle("hidden", !paused || jumping || waitingCard.style.display === "flex" || state.sessionEnded);
    playBtn.classList.toggle("locked-ctrl", !canControl() || jumping);
    syncPlayBtn.classList.toggle("locked-ctrl", !canControl() || jumping);
    if (paused) stage.classList.remove("idle");
  }

  function updateProgressUI(overrideTime) {
    const dur = getTotalDuration();
    const abs = overrideTime !== undefined ? overrideTime : currentAbsTime();
    const pct = dur > 0 ? Math.max(0, Math.min(100, (abs / dur) * 100)) : 0;
    seekFill.style.width = pct.toFixed(3) + "%";
    seekThumb.style.left = pct.toFixed(3) + "%";
    curTimeEl.textContent = fmtTime(abs);
    totalTimeEl.textContent = fmtTime(dur);

    let maxBufEnd = 0;
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        const end = getStartOffset() + video.buffered.end(i);
        if (end > maxBufEnd) maxBufEnd = end;
      }
    } catch {}
    const bufPct = dur > 0 ? Math.max(pct, Math.min(100, (maxBufEnd / dur) * 100)) : 0;
    seekBuf.style.width = bufPct.toFixed(3) + "%";
  }

  // Room Control Actions
  async function sendRoomAction(action, payload, opts) {
    const token = state.snapshot && state.snapshot.token;
    if (!token) return null;
    const seekSeq = opts && typeof opts.seekSeq === "number" ? opts.seekSeq : null;
    try {
      const headers = { "Content-Type": "application/json" };
      if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
      if (action === "play" || action === "pause" || action === "seek" || action === "rate") {
        state.hostSuppressSyncUntil = Date.now() + 2600;
      }
      const resp = await fetch("/api/room/" + encodeURIComponent(token) + "/action", {
        method: "POST",
        headers,
        body: JSON.stringify(Object.assign({ action }, payload || {}))
      });
      if (!resp.ok) return null;
      const data = await resp.json().catch(() => null);
      // Ignore superseded seek responses so old slow seeks never override newer ones
      if (seekSeq !== null && seekSeq !== state.seekRequestSeq) return data;
      const nextSnap = (data && data.token) ? data : (data && data.snapshot ? data.snapshot : null);
      if (nextSnap) {
        const nextEpoch = Number((nextSnap.hls && nextSnap.hls.epoch) || 0);
        state.snapshot = nextSnap;
        state.lastSnapReceivedAtMs = performance.now();
        updateHostLockUI(true);
        if (nextSnap.hls && nextSnap.hls.ready && state.epochLoaded !== nextEpoch) {
          loadHlsForSnapshot(nextSnap);
        } else if (action === "seek") {
          syncVideoToSnapshot(true);
        }
      }
      return data;
    } catch {
      return null;
    }
  }

  async function togglePlayAction() {
    if (state.sessionEnded) return;
    if (isSeekInProgress()) {
      showOsd("Saltando de minuto, espera...", 1000);
      return;
    }
    if (!canControl()) {
      showOsd("Controlado por el anfitrión", 1400);
      return;
    }
    if (video.paused) {
      await video.play().catch(() => {});
      void sendRoomAction("play", { timeSec: currentAbsTime() });
      showOsd("Reproduciendo", 800);
    } else {
      video.pause();
      void sendRoomAction("pause", { timeSec: currentAbsTime() });
      showOsd("Pausa", 800);
    }
    syncPlayStateUI();
  }

  function getMaxBufferedAbs() {
    let maxBuf = getStartOffset();
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        maxBuf = Math.max(maxBuf, getStartOffset() + video.buffered.end(i));
      }
    } catch {}
    if (Number.isFinite(video.duration) && video.duration > 0) {
      maxBuf = Math.max(maxBuf, getStartOffset() + video.duration);
    }
    return maxBuf;
  }

  function seekToAbs(targetSec, immediate) {
    if (!canControl()) {
      showOsd("Controlado por el anfitrión", 1400);
      return;
    }
    const dur = getTotalDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur - 0.5, targetSec) : targetSec);
    state.pendingSeekTarget = clamped;
    state.hostSuppressSyncUntil = Date.now() + 12000;
    updateProgressUI(clamped);
    renderCurrentSubtitle();

    const startOff = getStartOffset();
    const localTime = clamped - startOff;
    const isDirect = Boolean(state.directPlayUrl);
    const maxAvailAbs = getMaxBufferedAbs();
    const withinSafeWindow = localTime >= 0 && (
      isDirect ||
      (Number.isFinite(video.duration) && video.duration > 0 && localTime <= Math.min(video.duration, maxAvailAbs - startOff) - 0.5)
    );

    if (withinSafeWindow) {
      try { video.currentTime = localTime; } catch {}
    } else if (!isDirect) {
      // Stop stale playback immediately and lock play controls until new epoch / target segment loads
      state.serverSeeking = true;
      try { video.pause(); } catch {}
      waitingCard.style.display = "flex";
      waitingText.textContent = "Saltando a " + fmtTime(clamped) + "...";
      syncPlayStateUI();
    }

    if (state.seekDebounceTimer) {
      clearTimeout(state.seekDebounceTimer);
      state.seekDebounceTimer = null;
    }

    const dispatchSeek = async () => {
      const seq = ++state.seekRequestSeq;
      const sendTarget = state.pendingSeekTarget !== null ? state.pendingSeekTarget : clamped;
      state.hostSuppressSyncUntil = Date.now() + 15000;
      const res = await sendRoomAction("seek", { timeSec: sendTarget }, { seekSeq: seq });
      if (seq !== state.seekRequestSeq) return;
      state.pendingSeekTarget = null;
      state.serverSeeking = false;
      state.hostSuppressSyncUntil = Date.now() + 1800;
      if (!res) {
        waitingCard.style.display = "none";
      }
      syncPlayStateUI();
    };

    if (immediate) {
      void dispatchSeek();
    } else {
      state.seekDebounceTimer = setTimeout(() => {
        state.seekDebounceTimer = null;
        void dispatchSeek();
      }, 150);
    }
  }

  playBtn.onclick = e => { e.stopPropagation(); void togglePlayAction(); };
  centerPlay.onclick = e => {
    e.stopPropagation();
    if (state.sessionEnded) return;
    if (isSeekInProgress()) {
      showOsd("Saltando de minuto, espera...", 1000);
      return;
    }
    if (video.muted) {
      activateFirstClickVolume70();
    }
    if (canControl()) {
      void togglePlayAction();
    } else {
      void video.play().catch(() => {});
    }
  };
  video.onclick = e => {
    if (state.suppressNextVideoClick) {
      state.suppressNextVideoClick = false;
      return;
    }
    if (state.activeMenu) {
      closePopover();
      return;
    }
    if (state.syncModeActive || state.sessionEnded) return;

    const isTouchTap = (e.pointerType === "touch") || (Date.now() - state.lastTouchAt < 750);
    if (video.muted && !state.firstClickVolDone) {
      activateFirstClickVolume70();
      if (!video.paused || isSeekInProgress()) return;
    } else if (!state.firstClickVolDone) {
      state.firstClickVolDone = true;
    }
    if (isSeekInProgress()) {
      showOsd("Saltando de minuto, espera...", 1000);
      return;
    }
    if (isTouchTap) {
      if (state.wasIdleBeforeTap) {
        state.wasIdleBeforeTap = false;
        revealOsc();
        return;
      }
      // On touch/Android: tapping video background while UI is open hides UI without pausing playback
      if (idleTimer) clearTimeout(idleTimer);
      stage.classList.add("idle");
      return;
    }

    if (canControl()) {
      void togglePlayAction();
    } else if (video.paused) {
      void video.play().catch(() => {});
    }
  };
  video.ondblclick = e => {
    e.stopPropagation();
    fsBtn.click();
  };
  rwBtn.onclick = e => {
    e.stopPropagation();
    if (!canControl()) { showOsd("Controlado por el anfitrión", 1400); return; }
    const base = state.pendingSeekTarget !== null ? state.pendingSeekTarget : currentAbsTime();
    seekToAbs(base - 10, false);
    showOsd("-10s", 800);
  };
  fwBtn.onclick = e => {
    e.stopPropagation();
    if (!canControl()) { showOsd("Controlado por el anfitrión", 1400); return; }
    const base = state.pendingSeekTarget !== null ? state.pendingSeekTarget : currentAbsTime();
    seekToAbs(base + 10, false);
    showOsd("+10s", 800);
  };

  // Seek bar interaction + hover tooltip
  const calcSeekTime = clientX => {
    const rect = seekWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const dur = getTotalDuration();
    return { ratio, absTime: ratio * dur };
  };
  seekWrap.onmousemove = e => {
    if (!canControl()) return;
    const dur = getTotalDuration();
    if (dur <= 0) return;
    const { ratio, absTime } = calcSeekTime(e.clientX);
    hoverTime.style.display = "block";
    hoverTime.style.left = (ratio * 100).toFixed(2) + "%";
    hoverTime.textContent = fmtTime(absTime);
    if (state.seeking) updateProgressUI(absTime);
  };
  seekWrap.onmouseleave = () => {
    if (!state.seeking) hoverTime.style.display = "none";
  };
  seekWrap.onpointerdown = e => {
    e.stopPropagation();
    if (!canControl()) { showOsd("Controlado por el anfitrión", 1400); return; }
    if (getTotalDuration() <= 0) return;
    state.seeking = true;
    const onMove = ev => {
      const { ratio, absTime } = calcSeekTime(ev.clientX);
      hoverTime.style.display = "block";
      hoverTime.style.left = (ratio * 100).toFixed(2) + "%";
      hoverTime.textContent = fmtTime(absTime);
      updateProgressUI(absTime);
    };
    const onUp = ev => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      state.seeking = false;
      hoverTime.style.display = "none";
      const { absTime } = calcSeekTime(ev.clientX);
      seekToAbs(absTime, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // =========================================================================
  // Shared Popover Engine (DiscordP2P logic + Stremio dark-purple aesthetic)
  // =========================================================================
  let statsTimer = null;
  function closePopover() {
    popover.classList.remove("open", "wide");
    popover.innerHTML = "";
    state.activeMenu = null;
    state.menuAnchor = null;
    if (statsTimer) { clearInterval(statsTimer); statsTimer = null; }
    revealOsc();
  }

  function openPopover(name, anchorEl, items, toggle) {
    const shouldToggle = toggle !== false;
    if (shouldToggle && state.activeMenu === name) {
      closePopover();
      return;
    }
    if (statsTimer) { clearInterval(statsTimer); statsTimer = null; }
    state.activeMenu = name;
    state.menuAnchor = anchorEl;
    popover.innerHTML = "";
    popover.classList.toggle("wide", name === "sub");

    for (const item of items) {
      if (item.customEl) {
        popover.appendChild(item.customEl);
        continue;
      }
      if (item.header) {
        const h = document.createElement("div");
        h.className = "pop-head";
        h.textContent = item.header;
        popover.appendChild(h);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pop-item" + (item.active ? " active" : "");
      const left = document.createElement("span");
      left.className = "pop-item-stack";
      const main = document.createElement("span");
      main.className = "pop-item-main";
      main.textContent = item.label || "";
      left.appendChild(main);
      if (item.sub) {
        const sub = document.createElement("span");
        sub.className = "pop-item-sub";
        sub.textContent = item.sub;
        left.appendChild(sub);
      }
      btn.appendChild(left);
      if (item.active) {
        const dot = document.createElement("span");
        dot.className = "pop-dot";
        btn.appendChild(dot);
      } else if (item.badge) {
        const b = document.createElement("span");
        b.className = "pop-badge";
        b.textContent = item.badge;
        btn.appendChild(b);
      }
      btn.onclick = e => {
        e.stopPropagation();
        if (!item.keepOpen) closePopover();
        if (item.onClick) item.onClick();
      };
      popover.appendChild(btn);
    }

    popover.classList.add("open");
    // Position smartly aligned near anchor right edge inside stage bounds
    if (anchorEl && anchorEl.getBoundingClientRect) {
      const stageRect = stage.getBoundingClientRect();
      const aRect = anchorEl.getBoundingClientRect();
      const rightOffset = Math.max(12, Math.round(stageRect.right - aRect.right));
      popover.style.right = (name === "sub" ? Math.min(rightOffset, Math.max(12, Math.round(stageRect.width * 0.08))) : rightOffset) + "px";
      popover.style.left = "auto";
    }
    revealOsc();
  }

  document.addEventListener("mousedown", e => {
    if (state.activeMenu && !popover.contains(e.target) && !osc.contains(e.target) && !topBar.contains(e.target)) {
      closePopover();
    }
  });

  // =========================================================================
  // Binary-Search Custom Subtitles + VTT / SRT / ASS / SSA Converter
  // =========================================================================
  function parseTimestampSec(str) {
    const m = String(str || "").trim().match(/^(?:(\\d+):)?(\\d{1,2}):(\\d{2})(?:[.,](\\d{1,3}))?$/);
    if (!m) return NaN;
    const h = m[1] ? Number(m[1]) : 0;
    const min = Number(m[2]);
    const sec = Number(m[3]);
    const ms = m[4] ? Number(m[4].padEnd(3, "0")) : 0;
    return h * 3600 + min * 60 + sec + ms / 1000;
  }

  function formatAssTimeToVtt(ts) {
    const m = String(ts || "").trim().match(/^(\\d+):(\\d{1,2}):(\\d{2})(?:\\.(\\d{1,3}))?$/);
    if (!m) return null;
    const hh = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const ss = m[3].padStart(2, "0");
    const cs = (m[4] || "0").padEnd(2, "0").slice(0, 2);
    return hh + ":" + mm + ":" + ss + "." + cs + "0";
  }

  function convertAssToVtt(text) {
    const lines = String(text || "").replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n").split("\\n");
    let out = "WEBVTT\\n\\n";
    let formatCols = ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
    let inEvents = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (/^\\[events\\]/i.test(line)) { inEvents = true; continue; }
      if (/^\\[.+\\]/.test(line)) { inEvents = false; continue; }
      if (inEvents && /^Format:/i.test(line)) {
        formatCols = line.slice(7).split(",").map(s => s.trim());
        continue;
      }
      if (/^Dialogue:/i.test(line)) {
        const body = line.slice(9).trim();
        const parts = [];
        let cursor = 0;
        for (let i = 0; i < formatCols.length - 1; i++) {
          const comma = body.indexOf(",", cursor);
          if (comma < 0) break;
          parts.push(body.slice(cursor, comma).trim());
          cursor = comma + 1;
        }
        parts.push(body.slice(cursor).trim());
        const startIdx = formatCols.findIndex(c => c.toLowerCase() === "start");
        const endIdx = formatCols.findIndex(c => c.toLowerCase() === "end");
        const textIdx = formatCols.findIndex(c => c.toLowerCase() === "text");
        const sVtt = formatAssTimeToVtt(parts[startIdx >= 0 ? startIdx : 1]);
        const eVtt = formatAssTimeToVtt(parts[endIdx >= 0 ? endIdx : 2]);
        let txt = parts[textIdx >= 0 ? textIdx : parts.length - 1] || "";
        txt = txt
          .replace(/\\{[^}]*\\}/g, "")
          .replace(/\\\\N/gi, "\\n")
          .replace(/\\\\n/g, "\\n")
          .replace(/\\\\h/gi, " ")
          .trim();
        if (sVtt && eVtt && txt) {
          out += sVtt + " --> " + eVtt + "\\n" + txt + "\\n\\n";
        }
      }
    }
    return out;
  }

  function convertRawSubToVtt(raw) {
    const clean = String(raw || "").replace(/^\\uFEFF/, "");
    if (/^\\s*WEBVTT/i.test(clean)) {
      return clean.replace(/\\r\\n/g, "\\n");
    }
    if (/\\[Script Info\\]|^Dialogue:/im.test(clean)) {
      return convertAssToVtt(clean);
    }
    // SRT -> WebVTT
    const blocks = clean.replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n").split(/\\n{2,}/);
    const out = ["WEBVTT", ""];
    for (const block of blocks) {
      const lines = block.split("\\n");
      const timingIdx = lines.findIndex(l => l.includes("-->"));
      if (timingIdx < 0) continue;
      const timing = lines[timingIdx].replace(/,(\\d{3})/g, ".$1").trim();
      const text = lines.slice(timingIdx + 1).join("\\n").trim();
      if (timing && text) out.push(timing, text, "");
    }
    return out.join("\\n");
  }

  function sanitizeCueLine(raw) {
    return String(raw || "")
      .replace(/<\\/?c[^>]*>/gi, "")
      .replace(/\\{\\\\[^}]*\\}/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/&lt;(\\/?(?:b|i|u))&gt;/gi, "<$1>");
  }

  function parseVttCues(vttText) {
    const blocks = String(vttText || "").replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n").split(/\\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split("\\n").filter(Boolean);
      const ti = lines.findIndex(l => l.includes("-->"));
      if (ti < 0) continue;
      const arrow = lines[ti].indexOf("-->");
      const start = parseTimestampSec(lines[ti].slice(0, arrow).trim());
      const endPart = lines[ti].slice(arrow + 3).trim().split(/\\s+/)[0];
      const end = parseTimestampSec(endPart);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const body = lines.slice(ti + 1).map(sanitizeCueLine).join("<br>");
      if (body.trim()) cues.push({ start, end, html: body });
    }
    cues.sort((a, b) => a.start - b.start);
    return cues;
  }

  function renderCurrentSubtitle() {
    if (!state.subCues.length || state.activeSubId === "off") {
      if (subOverlay.style.display !== "none") {
        subOverlay.style.display = "none";
        subOverlay.innerHTML = "";
        state.lastCueHtml = "";
      }
      return;
    }
    // Important: embedded and external cues start at 00:00:00 of the movie timeline (absTime!)
    const t = currentAbsTime() - state.subOffsetSec;
    const cues = state.subCues;
    let lo = 0, hi = cues.length - 1, pos = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) {
        pos = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const active = [];
    for (let i = Math.max(0, pos - 6); i <= Math.min(cues.length - 1, pos + 1); i++) {
      if (cues[i].start <= t && cues[i].end >= t) active.push(cues[i].html);
    }
    if (!active.length) {
      if (subOverlay.style.display !== "none") {
        subOverlay.style.display = "none";
        subOverlay.innerHTML = "";
        state.lastCueHtml = "";
      }
      return;
    }
    const html = active.join("<br>");
    if (html !== state.lastCueHtml) {
      subOverlay.innerHTML = html;
      state.lastCueHtml = html;
    }
    if (subOverlay.style.display !== "block") subOverlay.style.display = "block";
  }

  function fmtOffset(sec) {
    const r = Math.round(sec * 10) / 10;
    if (Math.abs(r) < 0.05) return "--";
    return (r > 0 ? "+" : "") + r.toFixed(1) + "s";
  }

  function adjustSubOffset(deltaSec, showOsdToast) {
    state.subOffsetSec = Math.round((state.subOffsetSec + deltaSec) * 10) / 10;
    syncVal.textContent = (state.subOffsetSec > 0 ? "+" : "") + state.subOffsetSec.toFixed(1) + "s";
    renderCurrentSubtitle();
    if (showOsdToast !== false) {
      showOsd("Desfase subtítulos: " + (state.subOffsetSec >= 0 ? "+" : "") + state.subOffsetSec.toFixed(1) + "s", 1100);
    }
  }

  function enterSyncMode() {
    if (state.activeSubId === "off") {
      showOsd("Activa un subtítulo primero", 1500);
      return;
    }
    closePopover();
    state.syncModeActive = true;
    stage.classList.add("sync-mode");
    syncVal.textContent = (state.subOffsetSec >= 0 ? "+" : "") + state.subOffsetSec.toFixed(1) + "s";
    syncPlayStateUI();
  }
  function exitSyncMode() {
    state.syncModeActive = false;
    stage.classList.remove("sync-mode");
    revealOsc();
  }
  syncDone.onclick = e => { e.stopPropagation(); exitSyncMode(); };
  syncVal.onclick = e => {
    e.stopPropagation();
    state.subOffsetSec = 0;
    syncVal.textContent = "0.0s";
    renderCurrentSubtitle();
    showOsd("Desfase restablecido", 900);
  };
  syncPlayBtn.onclick = e => { e.stopPropagation(); void togglePlayAction(); };

  function attachHoldStep(btn, dir) {
    let holdTimer = null, holdStart = 0;
    const step = () => {
      const elapsed = Date.now() - holdStart;
      const mag = elapsed > 2000 ? 1.0 : (elapsed > 900 ? 0.5 : 0.1);
      adjustSubOffset(dir * mag, false);
    };
    const clear = () => {
      if (holdTimer) { clearInterval(holdTimer); holdTimer = null; }
      window.removeEventListener("mouseup", clear);
    };
    btn.onmousedown = e => {
      e.stopPropagation();
      holdStart = Date.now();
      adjustSubOffset(dir * 0.1, false);
      holdTimer = setInterval(step, 140);
      window.addEventListener("mouseup", clear);
    };
  }
  attachHoldStep(syncMinus, -1);
  attachHoldStep(syncPlus, 1);

  // Language normalization & grouping for 3-column Stremio Subtitles UI
  const LANG_MAP = [
    [/^(spa|spn|spl|es|es-es|es-419|esp|castellano|español|spanish|latino)/i, "Español"],
    [/^(eng|en|en-us|en-gb|english|ingl[eé]s)/i, "English"],
    [/^(cat|ca|catal[aà])/i, "Català"],
    [/^(ara|ar|arabic|[aá]rabe)/i, "العربية"],
    [/^(por|pt|pob|pt-br|pt-pt|portugu[eê]s|portuguese)/i, "Português"],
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
    [/^(bul|bg|bulgarian)/i, "Български"],
    [/^(hrv|hr|croatian)/i, "Hrvatski"],
    [/^(srp|sr|serbian)/i, "Srpski"],
    [/^(slv|sl|slovenian)/i, "Slovenščina"],
    [/^(slk|slo|sk|slovak)/i, "Slovenčina"],
    [/^(ind|id|indonesian)/i, "Indonesia"],
    [/^(tha|th|thai)/i, "ไทย"],
    [/^(vie|vi|vietnamese)/i, "Tiếng Việt"]
  ];

  function canonicalSubLanguage(track) {
    const rawName = String(track.languageName || "").trim();
    const rawCode = String(track.language || "").trim();
    for (const [re, name] of LANG_MAP) {
      if (re.test(rawCode) || re.test(rawName)) return name;
    }
    return rawName ? rawName.charAt(0).toUpperCase() + rawName.slice(1) : (rawCode ? rawCode.toUpperCase() : "Otros");
  }

  function originDisplayLabel(track) {
    if (track.origin === "local") return "Local";
    if (track.origin === "embedded") return "Embedded";
    if (track.origin === "stremio") return track.addonName || "OpenSubtitles";
    return "Externo";
  }

  function getMergedSubtitleTracks() {
    const snapSubs = (state.snapshot && state.snapshot.hls && state.snapshot.hls.subtitleTracks) || [];
    const seen = new Set();
    const merged = [];
    for (const item of [...state.localSubs, ...snapSubs, ...state.openSubsCache]) {
      const urlKey = item.directUrl || item.url || "";
      const id = String(item.id || ("emb_" + item.index));
      const dedupeKey = urlKey ? ("url:" + urlKey) : ("id:" + id);
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      merged.push(Object.assign({}, item, { id }));
    }
    return merged;
  }

  async function selectSubtitleTrack(track) {
    if (!track || track === "off") {
      state.activeSubId = "off";
      state.subCues = [];
      renderCurrentSubtitle();
      subBtn.classList.remove("accent");
      showOsd("Subtítulos: Desactivados", 1100);
      return;
    }

    state.activeSubId = track.id;
    state.selectedSubLang = canonicalSubLanguage(track);
    subBtn.classList.add("accent");
    showOsd("Cargando subtítulo...", 1200);

    try {
      if (track.localVtt) {
        state.subCues = parseVttCues(track.localVtt);
        renderCurrentSubtitle();
        showOsd("Subtítulos: " + (track.label || state.selectedSubLang), 1300);
        return;
      }

      const token = state.snapshot && state.snapshot.token;
      const proxyUrl = track.origin === "embedded"
        ? "/subs/" + encodeURIComponent(token) + "/emb/" + track.index + ".vtt"
        : (track.url || (track.id ? "/subs/" + encodeURIComponent(token) + "/ext/" + encodeURIComponent(track.id) + ".vtt" : null));

      let rawText = null;
      if (proxyUrl) {
        try {
          const r = await fetch(proxyUrl);
          if (r.ok) rawText = await r.text();
        } catch {}
      }
      if (!rawText && track.directUrl) {
        const r = await fetch(track.directUrl);
        if (r.ok) rawText = await r.text();
      }
      if (!rawText) {
        showOsd("No se pudo cargar el subtítulo", 1800);
        return;
      }
      const vtt = convertRawSubToVtt(rawText);
      state.subCues = parseVttCues(vtt);
      renderCurrentSubtitle();
      showOsd("Subtítulos: " + (track.label || state.selectedSubLang) + " (" + state.subCues.length + ")", 1400);
    } catch {
      showOsd("Error al cargar subtítulos", 1800);
    }
  }

  async function ensureOpenSubtitlesLoaded() {
    const media = state.snapshot && state.snapshot.media;
    if (!media || !media.id) return;
    const key = (media.type || "movie") + ":" + media.id + ":" + (media.videoHash || "");
    if (state.openSubsLoadedFor === key) return;
    state.openSubsLoadedFor = key;
    try {
      const baseOs = "https://opensubtitles-v3.strem.io/subtitles/" + encodeURIComponent(media.type || "movie") + "/" + encodeURIComponent(media.id);
      const extraParts = [];
      if (media.videoSize) extraParts.push("videoSize=" + media.videoSize);
      if (media.videoHash) extraParts.push("videoHash=" + media.videoHash);
      if (media.filename) extraParts.push("filename=" + encodeURIComponent(media.filename));
      const candidateUrls = extraParts.length
        ? [baseOs + "/" + extraParts.join("&") + ".json", baseOs + ".json"]
        : [baseOs + ".json"];

      let rawSubs = [];
      for (const url of candidateUrls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const json = await res.json();
          if (Array.isArray(json && json.subtitles) && json.subtitles.length) {
            rawSubs = json.subtitles;
            break;
          }
        } catch {}
      }
      if (!rawSubs.length) return;

      const rankSubLang = l => {
        if (/^(spa|spn|spl|es|esp|lat|es-)/i.test(l)) return 0;
        if (/^(eng|en|en-)/i.test(l)) return 1;
        if (/^(cat|ca|por|pt|pob|fre|fra|fr|ger|deu|de|ita|it)/i.test(l)) return 2;
        return 3;
      };
      const sortedSubs = [...rawSubs].sort((a, b) => rankSubLang(String(a.lang || "")) - rankSubLang(String(b.lang || "")));
      const perLang = new Map();
      const picked = [];
      for (const s of sortedSubs) {
        if (!s || !s.url) continue;
        const lang = String(s.lang || "und").toLowerCase();
        const cnt = perLang.get(lang) || 0;
        const cap = rankSubLang(lang) <= 1 ? 15 : 4;
        if (cnt >= cap) continue;
        perLang.set(lang, cnt + 1);
        picked.push({
          id: "os_" + (s.id || picked.length),
          label: s.subtitleFileName || s.SubFileName || s.movieReleaseName || (canonicalSubLanguage({ language: lang, languageName: lang }) + " #" + (cnt + 1)),
          language: lang,
          languageName: lang,
          origin: "stremio",
          addonName: "OpenSubtitles",
          directUrl: s.url
        });
        if (picked.length >= 180) break;
      }
      state.openSubsCache = picked;
      if (state.activeMenu === "sub") renderOpenSubPopover();
    } catch {}
  }

  async function addLocalSubtitleFile(file) {
    if (!file) return;
    try {
      const raw = await file.text();
      const vtt = convertRawSubToVtt(raw);
      const cues = parseVttCues(vtt);
      if (!cues.length) {
        showOsd("Archivo sin subtítulos válidos", 1800);
        return;
      }
      state.localSubCounter += 1;
      const track = {
        id: "local_" + state.localSubCounter,
        label: file.name.replace(/\\.(srt|vtt|ass|ssa)$/i, ""),
        language: "local",
        languageName: "Subida local",
        origin: "local",
        localVtt: vtt
      };
      state.localSubs.unshift(track);
      await selectSubtitleTrack(track);
      showOsd("Subtítulo local cargado (" + cues.length + " líneas)", 1800);
    } catch {
      showOsd("No se pudo leer el archivo de subtítulos", 1800);
    }
  }

  subFileInput.onchange = async () => {
    const f = subFileInput.files && subFileInput.files[0];
    subFileInput.value = "";
    if (f) await addLocalSubtitleFile(f);
  };
  stage.addEventListener("dragover", e => { e.preventDefault(); });
  stage.addEventListener("drop", async e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && /\\.(srt|vtt|ass|ssa)$/i.test(f.name || "")) {
      e.preventDefault();
      await addLocalSubtitleFile(f);
    }
  });

  // 3-Column Subtitles Menu (Stremio photo layout + DiscordP2P full controls)
  function renderOpenSubPopover() {
    openPopover("sub", subBtn, [{ customEl: buildSubMenu() }], false);
  }

  function buildSubMenu() {
      const tracks = getMergedSubtitleTracks();
      const groups = new Map();
      for (const t of tracks) {
        const lang = canonicalSubLanguage(t);
        if (!groups.has(lang)) groups.set(lang, []);
        groups.get(lang).push(t);
      }

      // Sort Español & English first, then alphabetically
      const priority = { "Español": 0, "English": 1, "Català": 2, "Português": 3, "Subida local": 4 };
      const langNames = Array.from(groups.keys()).sort((a, b) => {
        const pa = Object.prototype.hasOwnProperty.call(priority, a) ? priority[a] : 99;
        const pb = Object.prototype.hasOwnProperty.call(priority, b) ? priority[b] : 99;
        if (pa !== pb) return pa - pb;
        return a.localeCompare(b);
      });

      const activeTrack = tracks.find(t => t.id === state.activeSubId) || null;
      if (activeTrack) state.selectedSubLang = canonicalSubLanguage(activeTrack);
      else if (!state.selectedSubLang || !groups.has(state.selectedSubLang)) {
        state.selectedSubLang = langNames[0] || null;
      }

      const wrap = document.createElement("div");
      wrap.className = "pop-sub-grid";

      // Column 1: Subtitles Languages
      const langCol = document.createElement("div");
      langCol.className = "pop-sub-list";
      const langHead = document.createElement("div");
      langHead.className = "pop-sub-col-title";
      langHead.textContent = "Subtitles Languages";
      langCol.appendChild(langHead);

      const offBtn = document.createElement("button");
      offBtn.type = "button";
      offBtn.className = "pop-item" + (state.activeSubId === "off" ? " active" : "");
      offBtn.innerHTML = '<span class="pop-item-main">OFF</span>' + (state.activeSubId === "off" ? '<span class="pop-dot"></span>' : "");
      offBtn.onclick = ev => {
        ev.stopPropagation();
        void selectSubtitleTrack("off");
        closePopover();
      };
      langCol.appendChild(offBtn);

      // Column 2: Subtitles Variants
      const variantCol = document.createElement("div");
      variantCol.className = "pop-sub-variants";

      const renderVariants = lang => {
        variantCol.innerHTML = "";
        const varHead = document.createElement("div");
        varHead.className = "pop-sub-col-title";
        varHead.textContent = "Subtitles Variants";
        variantCol.appendChild(varHead);

        const list = (lang && groups.get(lang)) || [];
        if (!list.length) {
          const empty = document.createElement("div");
          empty.className = "pop-sub-empty";
          empty.textContent = tracks.length ? "Selecciona un idioma para ver sus pistas." : "No se encontraron subtítulos.";
          variantCol.appendChild(empty);
          return;
        }
        // Local first, then Embedded, then OpenSubtitles/Stremio
        const sorted = [...list].sort((a, b) => {
          const score = t => (t.origin === "local" ? 0 : t.origin === "embedded" ? 1 : 2);
          return score(a) - score(b);
        });
        for (const t of sorted) {
          const isAct = t.id === state.activeSubId;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "pop-item" + (isAct ? " active" : "");

          const stack = document.createElement("span");
          stack.className = "pop-item-stack";
          const main = document.createElement("span");
          main.className = "pop-item-main";
          main.textContent = t.label || lang;
          const sub = document.createElement("span");
          sub.className = "pop-item-sub";
          sub.textContent = originDisplayLabel(t);
          stack.appendChild(main);
          stack.appendChild(sub);
          btn.appendChild(stack);

          if (isAct) {
            const dot = document.createElement("span");
            dot.className = "pop-dot";
            btn.appendChild(dot);
          }

          btn.onclick = ev => {
            ev.stopPropagation();
            void selectSubtitleTrack(t);
            closePopover();
          };
          variantCol.appendChild(btn);
        }
      };

      for (const lang of langNames) {
        const list = groups.get(lang) || [];
        const hasActiveTrack = list.some(t => t.id === state.activeSubId);
        const isSelectedCol = lang === state.selectedSubLang;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pop-item" + (isSelectedCol ? " expanded" : "");
        const main = document.createElement("span");
        main.className = "pop-item-main";
        main.textContent = lang;
        btn.appendChild(main);
        if (hasActiveTrack) {
          const dot = document.createElement("span");
          dot.className = "pop-dot";
          btn.appendChild(dot);
        }
        btn.onclick = ev => {
          ev.stopPropagation();
          state.selectedSubLang = lang;
          Array.from(langCol.querySelectorAll(".pop-item")).forEach(el => el.classList.remove("expanded"));
          btn.classList.add("expanded");
          renderVariants(lang);
        };
        langCol.appendChild(btn);
      }

      const addLocalBtn = document.createElement("button");
      addLocalBtn.type = "button";
      addLocalBtn.className = "pop-item pop-item-add";
      addLocalBtn.innerHTML = '<span class="pop-item-main">+ Cargar .srt / .ass</span>';
      addLocalBtn.onclick = ev => {
        ev.stopPropagation();
        closePopover();
        subFileInput.click();
      };
      langCol.appendChild(addLocalBtn);

      renderVariants(state.selectedSubLang);

      // Column 3: Subtitles Settings (exact steppers: Delay, Size, Vertical Position)
      const rightCol = document.createElement("div");
      rightCol.className = "pop-sub-controls";
      const setHead = document.createElement("div");
      setHead.className = "pop-sub-col-title";
      setHead.textContent = "Subtitles Settings";
      rightCol.appendChild(setHead);

      const makeStepper = (label, getDisplay, onDec, onInc) => {
        const box = document.createElement("div");
        box.className = "sub-ctrl-group";
        const lbl = document.createElement("div");
        lbl.className = "sub-ctrl-label";
        lbl.textContent = label;
        box.appendChild(lbl);

        const row = document.createElement("div");
        row.className = "sub-ctrl-row";

        const decBtn = document.createElement("button");
        decBtn.type = "button";
        decBtn.className = "sub-ctrl-btn";
        decBtn.textContent = "−";
        const valSpan = document.createElement("span");
        valSpan.className = "sub-ctrl-val";
        valSpan.textContent = getDisplay();
        const incBtn = document.createElement("button");
        incBtn.type = "button";
        incBtn.className = "sub-ctrl-btn";
        incBtn.textContent = "+";

        decBtn.onclick = ev => {
          ev.stopPropagation();
          onDec();
          valSpan.textContent = getDisplay();
        };
        incBtn.onclick = ev => {
          ev.stopPropagation();
          onInc();
          valSpan.textContent = getDisplay();
        };
        row.appendChild(decBtn);
        row.appendChild(valSpan);
        row.appendChild(incBtn);
        box.appendChild(row);
        return box;
      };

      rightCol.appendChild(makeStepper(
        "Delay",
        () => fmtOffset(state.subOffsetSec),
        () => adjustSubOffset(-0.5, false),
        () => adjustSubOffset(0.5, false)
      ));

      rightCol.appendChild(makeStepper(
        "Size",
        () => state.subSizePct + "%",
        () => {
          state.subSizePct = Math.max(60, state.subSizePct - 10);
          try { localStorage.setItem("cc_sub_size", String(state.subSizePct)); } catch {}
          applySubAppearance();
        },
        () => {
          state.subSizePct = Math.min(220, state.subSizePct + 10);
          try { localStorage.setItem("cc_sub_size", String(state.subSizePct)); } catch {}
          applySubAppearance();
        }
      ));

      rightCol.appendChild(makeStepper(
        "Vertical Position",
        () => state.subPosPct + "%",
        () => {
          state.subPosPct = Math.max(-20, state.subPosPct - 5);
          try { localStorage.setItem("cc_sub_pos", String(state.subPosPct)); } catch {}
          applySubAppearance();
        },
        () => {
          state.subPosPct = Math.min(80, state.subPosPct + 5);
          try { localStorage.setItem("cc_sub_pos", String(state.subPosPct)); } catch {}
          applySubAppearance();
        }
      ));

      if (state.activeSubId !== "off") {
        const syncLaunch = document.createElement("button");
        syncLaunch.type = "button";
        syncLaunch.className = "sub-sync-launch";
        syncLaunch.textContent = "Sincronizar en vídeo";
        syncLaunch.onclick = ev => {
          ev.stopPropagation();
          enterSyncMode();
        };
        rightCol.appendChild(syncLaunch);
      }

      wrap.appendChild(langCol);
      wrap.appendChild(variantCol);
      wrap.appendChild(rightCol);
      return wrap;
  }

  subBtn.onclick = e => {
    e.stopPropagation();
    if (state.activeMenu === "sub") {
      closePopover();
      return;
    }
    void ensureOpenSubtitlesLoaded();
    openPopover("sub", subBtn, [{ customEl: buildSubMenu() }]);
  };

  // =========================================================================
  // Audio Track Switcher (HLS multi-audio + snapshot metadata)
  // =========================================================================
  function getAudioMenuItems() {
    const snapAudio = (state.snapshot && state.snapshot.hls && state.snapshot.hls.audioTracks) || [];
    const hlsTracks = state.hls && Array.isArray(state.hls.audioTracks) ? state.hls.audioTracks : [];
    const count = Math.max(snapAudio.length, hlsTracks.length);
    const items = [{ header: "Pista de audio" }];
    if (!count) {
      items.push({ header: "Pista principal (Única)" });
      return items;
    }
    for (let i = 0; i < count; i++) {
      const s = snapAudio[i];
      const h = hlsTracks[i];
      const label = (s && (s.languageName || s.label)) || (h && (h.name || h.lang)) || ("Pista " + (i + 1));
      const detail = [s && s.codec ? s.codec.toUpperCase() : "", s && s.channels ? s.channels + "ch" : ""].filter(Boolean).join(" · ");
      const snapAudioIdx = state.snapshot && state.snapshot.hls && typeof state.snapshot.hls.activeAudioIndex === "number"
        ? state.snapshot.hls.activeAudioIndex
        : state.activeHlsAudioIdx;
      const curIdx = (hlsTracks.length > 1 && state.hls) ? state.hls.audioTrack : snapAudioIdx;
      const isAct = i === curIdx;
      items.push({
        label,
        sub: detail || undefined,
        active: isAct,
        onClick: async () => {
          if (state.hls && hlsTracks.length > 1 && i < hlsTracks.length) {
            state.hls.audioTrack = i;
            state.activeHlsAudioIdx = i;
            audioBtn.classList.toggle("accent", i !== 0);
            showOsd("Audio: " + label, 1300);
          } else if (snapAudio.length > 1) {
            if (!canControl()) {
              showOsd("Controlado por el anfitrión", 1400);
              return;
            }
            if (i === curIdx) return;
            state.activeHlsAudioIdx = i;
            audioBtn.classList.toggle("accent", i !== 0);
            showOsd("Cambiando audio: " + label, 1500);
            await sendRoomAction("switch_audio", { audioIndex: s ? s.index : i });
          } else if (state.directPlayUrl) {
            showOsd("Reproducción directa usa pista principal", 1600);
          }
        }
      });
    }
    return items;
  }
  audioBtn.onclick = e => {
    e.stopPropagation();
    openPopover("audio", audioBtn, getAudioMenuItems());
  };

  // Speed Popover (synced if canControl())
  function openSpeedPopover(anchorEl) {
    const curRate = video.playbackRate || 1;
    openPopover("speed", anchorEl || speedBtn, [
      { header: "Velocidad" },
      ...[0.5, 0.75, 1, 1.25, 1.5, 2].map(r => ({
        label: r + "x",
        active: Math.abs(curRate - r) < 0.02,
        onClick: () => {
          if (!canControl()) {
            showOsd("Controlado por el anfitrión", 1400);
            return;
          }
          video.playbackRate = r;
          speedBtn.classList.toggle("accent", Math.abs(r - 1) > 0.02);
          showOsd("Velocidad: " + r + "x", 1100);
          void sendRoomAction("rate", { rate: r });
        }
      }))
    ]);
  }
  speedBtn.onclick = e => {
    e.stopPropagation();
    openSpeedPopover(speedBtn);
  };

  // Aspect Mode Cyclist (Original / Recortar / Estirar / Zoom 125% / Cine 21:9)
  function applyDisplayMode() {
    const m = DISPLAY_MODES[state.displayModeIdx] || DISPLAY_MODES[0];
    video.style.objectFit = m.fit;
    video.style.transform = m.scale === 1 ? "" : ("scale(" + m.scale + ")");
    aspectBtn.classList.toggle("accent", state.displayModeIdx !== 0);
  }
  aspectBtn.onclick = e => {
    e.stopPropagation();
    state.displayModeIdx = (state.displayModeIdx + 1) % DISPLAY_MODES.length;
    applyDisplayMode();
    showOsd("Pantalla: " + DISPLAY_MODES[state.displayModeIdx].name, 1300);
  };

  // PiP (Custom draggable/resizable in Discord embed, native OS PiP fallback outside embed) & Fullscreen
  window.addEventListener("message", ev => {
    if (!ev.data || ev.data.type !== "CINEMACORD_HOST_STATE") return;
    const nextPip = Boolean(ev.data.pip);
    const changed = nextPip !== state.inPip;
    state.inPip = nextPip;
    document.body.classList.toggle("pip-active", nextPip);
    pipBtn.classList.toggle("accent", nextPip);
    if (changed && nextPip) {
      showOsd("PiP: clic izq. mover · clic der. redimensionar", 2400);
    }
  });

  stage.addEventListener("contextmenu", e => {
    if (state.inPip) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  stage.addEventListener("mousedown", e => {
    if (!state.inPip || !BOOT.embed) return;
    if (popover.contains(e.target) || syncBar.contains(e.target)) return;

    const sendPipGesture = msg => {
      try {
        window.parent?.postMessage(Object.assign({ type: "CINEMACORD_PIP_GESTURE" }, msg), "*");
      } catch {}
    };

    if (e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      sendPipGesture({
        phase: "start",
        mode: "resize",
        screenX: e.screenX,
        screenY: e.screenY,
        relX: e.clientX / Math.max(1, window.innerWidth),
        relY: e.clientY / Math.max(1, window.innerHeight)
      });
      const onResizeMove = ev => {
        if (typeof ev.buttons === "number" && (ev.buttons & 2) === 0) {
          endResize();
          return;
        }
        sendPipGesture({ phase: "move", mode: "resize", screenX: ev.screenX, screenY: ev.screenY });
      };
      const endResize = () => {
        window.removeEventListener("mousemove", onResizeMove, true);
        window.removeEventListener("pointermove", onResizeMove, true);
        window.removeEventListener("mouseup", endResize, true);
        window.removeEventListener("pointerup", endResize, true);
        window.removeEventListener("pointercancel", endResize, true);
        window.removeEventListener("blur", endResize);
        sendPipGesture({ phase: "end", mode: "resize" });
      };
      window.addEventListener("mousemove", onResizeMove, true);
      window.addEventListener("pointermove", onResizeMove, true);
      window.addEventListener("mouseup", endResize, true);
      window.addEventListener("pointerup", endResize, true);
      window.addEventListener("pointercancel", endResize, true);
      window.addEventListener("blur", endResize);
      return;
    }

    if (e.button === 0) {
      const targetEl = e.target;
      if (targetEl && targetEl.closest && targetEl.closest("button, input, .seek-wrap, .vol-box, .popover, .sync-bar")) {
        return;
      }
      const downX = e.screenX;
      const downY = e.screenY;
      let dragStarted = false;
      const onMove = ev => {
        if (typeof ev.buttons === "number" && (ev.buttons & 1) === 0) {
          cleanupDragWatch();
          return;
        }
        if (!dragStarted && Math.hypot(ev.screenX - downX, ev.screenY - downY) >= 5) {
          dragStarted = true;
          state.suppressNextVideoClick = true;
          sendPipGesture({
            phase: "start",
            mode: "drag",
            screenX: ev.screenX,
            screenY: ev.screenY
          });
          setTimeout(() => { state.suppressNextVideoClick = false; }, 220);
        } else if (dragStarted) {
          sendPipGesture({
            phase: "move",
            mode: "drag",
            screenX: ev.screenX,
            screenY: ev.screenY
          });
        }
      };
      const cleanupDragWatch = () => {
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("mouseup", cleanupDragWatch, true);
        window.removeEventListener("pointerup", cleanupDragWatch, true);
        window.removeEventListener("pointercancel", cleanupDragWatch, true);
        window.removeEventListener("blur", cleanupDragWatch);
        if (dragStarted) {
          dragStarted = false;
          sendPipGesture({ phase: "end", mode: "drag" });
        }
      };
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("mouseup", cleanupDragWatch, true);
      window.addEventListener("pointerup", cleanupDragWatch, true);
      window.addEventListener("pointercancel", cleanupDragWatch, true);
      window.addEventListener("blur", cleanupDragWatch);
    }
  }, true);

  let pipReturnTimer = null;
  function getFsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }
  function isMobileViewport() {
    try {
      return Boolean(
        (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
        /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
      );
    } catch {
      return false;
    }
  }

  async function enterCleanFullscreen() {
    if (BOOT.embed) return false;
    try {
      const fsEl = getFsElement();
      if (fsEl === stage) return true;
      if (fsEl && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
        await new Promise(r => setTimeout(r, 60));
      }
      if (stage.requestFullscreen) {
        await stage.requestFullscreen({ navigationUI: "hide" });
      } else if (stage.webkitRequestFullscreen) {
        await stage.webkitRequestFullscreen();
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      }
      state.autoFsArmed = false;
      try { window.dispatchEvent(new Event("resize")); } catch {}
      return Boolean(getFsElement());
    } catch {
      return false;
    }
  }

  async function exitFullscreenToPip() {
    // On PC (Discord embed or desktop browser), exiting fullscreen must return cleanly to the call grid / page without triggering PiP
    if (BOOT.embed || !isMobileViewport()) {
      if (getFsElement()) {
        try { await (document.exitFullscreen || document.webkitExitFullscreen)?.call(document); } catch {}
      }
      return;
    }

    state.exitedFsToPip = true;
    let enteredPip = false;
    // Request PiP first while still inside user click gesture so Chrome Android/Desktop grants PiP cleanly
    if (document.pictureInPictureEnabled && video.requestPictureInPicture && !document.pictureInPictureElement) {
      try {
        await video.requestPictureInPicture();
        enteredPip = true;
      } catch {}
    } else if (typeof video.webkitSetPresentationMode === "function") {
      try {
        video.webkitSetPresentationMode("picture-in-picture");
        enteredPip = true;
      } catch {}
    }

    if (getFsElement()) {
      try { await (document.exitFullscreen || document.webkitExitFullscreen)?.call(document); } catch {}
    }
    if (!enteredPip) {
      showOsd("Tu navegador bloqueó PiP automático · usa el icono PiP", 2200);
    }
  }

  function armAutoFullscreen() {
    if (BOOT.embed || getFsElement()) return;
    state.autoFsArmed = true;
  }

  const onFirstUserFsGesture = ev => {
    if (!state.autoFsArmed || BOOT.embed || document.pictureInPictureElement) return;
    const t = ev && ev.target;
    if (t && t.closest && t.closest("#pipBtn, #fsBtn, #topBackBtn, #closeRoomBtn, #moreBtn")) return;
    void enterCleanFullscreen();
  };
  document.addEventListener("pointerdown", onFirstUserFsGesture, true);
  document.addEventListener("keydown", onFirstUserFsGesture, true);

  document.addEventListener("fullscreenchange", () => {
    const active = Boolean(getFsElement());
    fsBtn.classList.toggle("accent", active);
    try { window.dispatchEvent(new Event("resize")); } catch {}
  });

  const osPipStage = document.getElementById("stage");
  const osPipExitBtn = document.getElementById("osPipExitBtn");
  if (osPipExitBtn) {
    osPipExitBtn.onclick = (e) => {
      e.stopPropagation();
      try {
        if (document.pictureInPictureElement) {
          void document.exitPictureInPicture().catch(() => {});
        } else {
          osPipStage?.classList.remove("os-pip-active");
        }
      } catch {}
    };
  }

  video.addEventListener("enterpictureinpicture", () => {
    pipBtn.classList.add("accent");
    if (!BOOT.embed) {
      osPipStage?.classList.add("os-pip-active");
    }
  });

  video.addEventListener("leavepictureinpicture", () => {
    pipBtn.classList.remove("accent");
    osPipStage?.classList.remove("os-pip-active");
    if (pipReturnTimer) clearTimeout(pipReturnTimer);
    if (!BOOT.embed && state.exitedFsToPip) {
      state.exitedFsToPip = false;
      // Wait for Android Chrome PiP -> Tab animation to settle BEFORE entering fullscreen so no gray top bar remains
      pipReturnTimer = setTimeout(async () => {
        pipReturnTimer = null;
        if (document.visibilityState !== "visible") {
          const onVisible = () => {
            if (document.visibilityState !== "visible") return;
            document.removeEventListener("visibilitychange", onVisible);
            setTimeout(async () => {
              const ok = await enterCleanFullscreen();
              if (!ok) armAutoFullscreen();
            }, 180);
          };
          document.addEventListener("visibilitychange", onVisible);
          armAutoFullscreen();
          return;
        }
        const ok = await enterCleanFullscreen();
        if (!ok) {
          armAutoFullscreen();
        }
      }, 220);
    }
  });

  pipBtn.onclick = async e => {
    e.stopPropagation();
    if (BOOT.embed) {
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "togglePip" }, "*"); } catch {}
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        state.exitedFsToPip = true;
        if (video.requestPictureInPicture) await video.requestPictureInPicture();
        if (getFsElement()) {
          try { await document.exitFullscreen?.(); } catch {}
        }
      }
    } catch {}
  };
  fsBtn.onclick = e => {
    e.stopPropagation();
    if (getFsElement()) {
      void exitFullscreenToPip();
    } else if (BOOT.embed) {
      void stage.requestFullscreen?.();
    } else {
      void enterCleanFullscreen();
    }
  };

  if (!BOOT.embed) {
    // Attempt direct fullscreen on Discord link open; browsers requiring a gesture will enter cleanly on first tap
    void enterCleanFullscreen().then(ok => {
      if (!ok) armAutoFullscreen();
    });
  }

  // Stats & Room Card (Live viewers, P2P swarm, Buffer, Bitrate/Mode, Resync, Copy Join URL)
  function fmtSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0) return "—";
    if (bps >= 1024 * 1024) return (bps / (1024 * 1024)).toFixed(2) + " MB/s";
    return (bps / 1024).toFixed(0) + " KB/s";
  }

  function openStatsCard(anchorEl) {
    if (state.activeMenu === "stats") {
      closePopover();
      return;
    }
    const card = document.createElement("div");
    card.className = "stats-card";
    const heading = document.createElement("div");
    heading.className = "stats-title";
    heading.textContent = "Sala y Red P2P";
    card.appendChild(heading);

    const grid = document.createElement("div");
    grid.className = "stats-grid";
    const makeMetric = (lbl, val) => {
      const c = document.createElement("div");
      c.className = "stats-cell";
      const l = document.createElement("div");
      l.className = "stats-label";
      l.textContent = lbl;
      const v = document.createElement("div");
      v.className = "stats-val";
      v.textContent = val;
      c.appendChild(l);
      c.appendChild(v);
      grid.appendChild(c);
      return v;
    };

    const vViewers = makeMetric("Viendo", "1");
    const vP2p = makeMetric("Peers P2P", "0");
    const vSaved = makeMetric("Ahorrado P2P", "0.0 MB");
    const vBuf = makeMetric("Buffer", "+0s");
    const vSpeed = makeMetric("Tráfico", "—");
    const vMode = makeMetric("Stream", "Auto");
    card.appendChild(grid);

    const acts = document.createElement("div");
    acts.className = "stats-actions";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "stats-action-btn";
    copyBtn.textContent = "Copiar enlace";
    copyBtn.onclick = async ev => {
      ev.stopPropagation();
      const shareUrl = (state.snapshot && (state.snapshot.publicUrl || state.snapshot.localUrl)) || window.location.href;
      try {
        await navigator.clipboard?.writeText(shareUrl);
        copyBtn.textContent = "¡Copiado!";
        setTimeout(() => { copyBtn.textContent = "Copiar enlace"; }, 1400);
      } catch {}
    };
    const syncNowBtn = document.createElement("button");
    syncNowBtn.type = "button";
    syncNowBtn.className = "stats-action-btn";
    syncNowBtn.textContent = "Re-sincronizar";
    syncNowBtn.onclick = async ev => {
      ev.stopPropagation();
      const tok = state.snapshot && state.snapshot.token;
      if (!tok) return;
      try {
        const res = await fetch("/api/room/" + encodeURIComponent(tok) + "/state", { cache: "no-store" });
        const d = await res.json().catch(() => null);
        const nextSnap = (d && d.token) ? d : (d && d.snapshot ? d.snapshot : null);
        if (nextSnap) {
          state.snapshot = nextSnap;
          syncVideoToSnapshot(true);
          showOsd("Sincronizado con la sala", 1200);
        }
      } catch {}
    };
    acts.appendChild(copyBtn);
    acts.appendChild(syncNowBtn);
    card.appendChild(acts);

    openPopover("stats", anchorEl || statsBtn, [{ customEl: card }], false);

    const updateMetrics = () => {
      if (state.activeMenu !== "stats") return;
      const snap = state.snapshot || {};
      const hls = snap.hls || {};
      let openPeers = 0;
      state.p2pPeers.forEach(p => { if (p.dc && p.dc.readyState === "open") openPeers += 1; });

      let bufAhead = 0;
      try {
        const t = video.currentTime || 0;
        for (let i = 0; i < video.buffered.length; i++) {
          if (t >= video.buffered.start(i) - 1 && t <= video.buffered.end(i) + 1) {
            bufAhead = Math.max(bufAhead, video.buffered.end(i) - t);
          }
        }
      } catch {}

      const now = Date.now();
      const totalBytes = state.p2pHttpBytes + state.p2pSavedBytes;
      if (now - state.p2pLastSampleAt >= 750) {
        const delta = Math.max(0, totalBytes - state.p2pLastSampleBytes);
        state.p2pSpeedBps = (delta * 1000) / Math.max(1, now - state.p2pLastSampleAt);
        state.p2pLastSampleAt = now;
        state.p2pLastSampleBytes = totalBytes;
      }

      vViewers.textContent = String(snap.viewers || 1);
      vP2p.textContent = snap.p2pEnabled === false ? "Off" : String(openPeers);
      vSaved.textContent = (state.p2pSavedBytes / (1024 * 1024)).toFixed(1) + " MB";
      vBuf.textContent = "+" + Math.round(bufAhead) + "s";
      vSpeed.textContent = fmtSpeed(state.p2pSpeedBps);
      const modeStr = hls.mode === "direct-play" ? "Direct" : (hls.mode === "remux" ? "Remux" : (hls.encoder || "Transcode"));
      vMode.textContent = (hls.height ? hls.height + "p " : "") + modeStr;
    };
    updateMetrics();
    statsTimer = setInterval(updateMetrics, 900);
  }
  statsBtn.onclick = e => {
    e.stopPropagation();
    openStatsCard(statsBtn);
  };

  // External-source Magnet P2P warning modal + VPN/DNS helper guide
  let pendingMagnetDownload = null;
  function closeDownloadWarningModal() {
    pendingMagnetDownload = null;
    dlWarnModal.classList.remove("open");
    if (dlDnsGuide) dlDnsGuide.classList.remove("open");
    if (dlWarnGuideBtn) dlWarnGuideBtn.textContent = "Guía VPN y DNS";
  }
  function openDownloadWarningModal(magnetUri) {
    pendingMagnetDownload = magnetUri;
    if (dlDnsGuide) dlDnsGuide.classList.remove("open");
    dlWarnModal.classList.add("open");
  }
  if (dlWarnGuideBtn && dlDnsGuide) {
    dlWarnGuideBtn.onclick = e => {
      e.stopPropagation();
      const isOpen = dlDnsGuide.classList.toggle("open");
      dlWarnGuideBtn.textContent = isOpen ? "Ocultar guía" : "Guía VPN y DNS";
    };
  }
  if (copyDnsHostBtn) {
    copyDnsHostBtn.onclick = async e => {
      e.stopPropagation();
      try { await navigator.clipboard?.writeText("dns.adguard-dns.com"); } catch {}
      showOsd("DNS copiado: dns.adguard-dns.com", 1800);
    };
  }
  if (copyDnsIpv4Btn) {
    copyDnsIpv4Btn.onclick = async e => {
      e.stopPropagation();
      try { await navigator.clipboard?.writeText("94.140.14.14 / 94.140.15.15"); } catch {}
      showOsd("DNS IPv4 copiados: 94.140.14.14 y 94.140.15.15", 1800);
    };
  }
  dlWarnModal.onclick = e => {
    e.stopPropagation();
    if (e.target === dlWarnModal) closeDownloadWarningModal();
  };
  dlWarnCancel.onclick = e => {
    e.stopPropagation();
    closeDownloadWarningModal();
  };
  dlWarnConfirm.onclick = async e => {
    e.stopPropagation();
    const uri = pendingMagnetDownload;
    closeDownloadWarningModal();
    if (!uri) return;
    try { await navigator.clipboard?.writeText(uri); } catch {}
    try { window.open(uri, "_blank"); } catch {}
    showOsd("Magnet abierto y copiado · 0% impacto en la sala", 2200);
  };

  // More / Settings Popover (only actions without a dedicated bar button + zero-impact Magnet download)
  moreBtn.onclick = e => {
    e.stopPropagation();
    const isHidden = el => Boolean(el && window.getComputedStyle(el).display === "none");
    const mMode = DISPLAY_MODES[state.displayModeIdx] || DISPLAY_MODES[0];
    const media = (state.snapshot && state.snapshot.media) || {};
    const items = [
      { header: "Sala y Descarga" },
      {
        label: "Re-sincronizar vídeo",
        onClick: async () => {
          const tok = state.snapshot && state.snapshot.token;
          if (!tok) return;
          const res = await fetch("/api/room/" + encodeURIComponent(tok) + "/state", { cache: "no-store" }).catch(() => null);
          const d = res ? await res.json().catch(() => null) : null;
          const nextSnap = (d && d.token) ? d : (d && d.snapshot ? d.snapshot : null);
          if (nextSnap) {
            state.snapshot = nextSnap;
            syncVideoToSnapshot(true);
            showOsd("Sincronizado", 1100);
          }
        }
      }
    ];

    if (media.magnetUri) {
      items.push({
        label: "Descargar archivo (Magnet P2P)",
        badge: "Sin impacto",
        onClick: () => openDownloadWarningModal(media.magnetUri)
      });
    }

    // Only expose overflow buttons when hidden on very narrow tiles
    if (isHidden(speedBtn)) {
      items.push({
        label: "Velocidad",
        badge: (video.playbackRate || 1) + "x",
        keepOpen: true,
        onClick: () => openSpeedPopover(moreBtn)
      });
    }
    if (isHidden(aspectBtn)) {
      items.push({
        label: "Modo de pantalla",
        badge: mMode.name,
        keepOpen: true,
        onClick: () => {
          state.displayModeIdx = (state.displayModeIdx + 1) % DISPLAY_MODES.length;
          applyDisplayMode();
          showOsd("Pantalla: " + DISPLAY_MODES[state.displayModeIdx].name, 1200);
          moreBtn.click();
        }
      });
    }
    if (isHidden(statsBtn)) {
      items.push({
        label: "Estadísticas y Red P2P",
        badge: (state.snapshot && state.snapshot.viewers ? state.snapshot.viewers : 1) + " viendo",
        keepOpen: true,
        onClick: () => openStatsCard(moreBtn)
      });
    }

    if (state.isHost) {
      const p2pOn = !(state.snapshot && state.snapshot.p2pEnabled === false);
      items.push({ header: "Anfitrión" });
      items.push({
        label: p2pOn ? "P2P WebRTC Swarm: Activo" : "P2P WebRTC Swarm: Desactivado",
        active: p2pOn,
        onClick: async () => {
          await sendRoomAction("toggle_p2p", { p2pEnabled: !p2pOn });
          showOsd(!p2pOn ? "P2P activado" : "P2P desactivado", 1400);
        }
      });
    }
    openPopover("more", moreBtn, items);
  };

  // Keyboard Shortcuts (respecting canControl())
  document.addEventListener("keydown", e => {
    const key = (e.key || "").toLowerCase();
    if (e.code === "Space" || key === "k") { e.preventDefault(); void togglePlayAction(); }
    else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (!canControl()) { showOsd("Controlado por el anfitrión", 1200); return; }
      const base = state.pendingSeekTarget !== null ? state.pendingSeekTarget : currentAbsTime();
      seekToAbs(base - 5, false);
      showOsd("-5s", 700);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (!canControl()) { showOsd("Controlado por el anfitrión", 1200); return; }
      const base = state.pendingSeekTarget !== null ? state.pendingSeekTarget : currentAbsTime();
      seekToAbs(base + 5, false);
      showOsd("+5s", 700);
    } else if (key === "j") { e.preventDefault(); rwBtn.click(); }
    else if (key === "l") { e.preventDefault(); fwBtn.click(); }
    else if (key === "z") { adjustSubOffset(e.shiftKey ? -0.5 : -0.1, true); }
    else if (key === "x") { adjustSubOffset(e.shiftKey ? 0.5 : 0.1, true); }
    else if (key === "c") {
      e.preventDefault();
      const tracks = getMergedSubtitleTracks();
      if (state.activeSubId !== "off") {
        void selectSubtitleTrack("off");
      } else if (tracks.length) {
        void selectSubtitleTrack(tracks.find(t => t.isDefault) || tracks[0]);
      } else {
        subBtn.click();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      video.muted = false;
      desiredVolume = Math.min(1, video.volume + 0.05);
      video.volume = desiredVolume;
      try { localStorage.setItem("cc_vol", String(desiredVolume)); } catch {}
      syncVolumeUI();
      showOsd("Volumen: " + Math.round(desiredVolume * 100) + "%", 900);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      desiredVolume = Math.max(0, video.volume - 0.05);
      video.volume = desiredVolume;
      try { localStorage.setItem("cc_vol", String(desiredVolume)); } catch {}
      syncVolumeUI();
      showOsd("Volumen: " + Math.round(desiredVolume * 100) + "%", 900);
    } else if (key === "m") { e.preventDefault(); muteBtn.click(); }
    else if (key === "f") { e.preventDefault(); fsBtn.click(); }
    else if (e.key === "Escape") {
      if (dlWarnModal.classList.contains("open")) closeDownloadWarningModal();
      else if (state.syncModeActive) exitSyncMode();
      else closePopover();
    }
  });

  // Video Events -> Subtitles, Progress, OSC
  let waitingTimer = null;
  function clearWaitingCard() {
    if (waitingTimer) { clearTimeout(waitingTimer); waitingTimer = null; }
    waitingCard.style.display = "none";
    if (state.pendingSeekTarget === null) state.serverSeeking = false;
    syncPlayStateUI();
  }
  video.addEventListener("timeupdate", () => {
    if (!video.paused && video.readyState >= 3) clearWaitingCard();
    if (!state.seeking && state.pendingSeekTarget === null) updateProgressUI();
    renderCurrentSubtitle();
  });
  video.addEventListener("progress", () => {
    if (!state.seeking && state.pendingSeekTarget === null) updateProgressUI();
  });
  video.addEventListener("loadedmetadata", () => { updateProgressUI(); renderCurrentSubtitle(); });
  video.addEventListener("play", () => {
    if (state.sessionEnded || (isSeekInProgress() && waitingCard.style.display === "flex")) {
      try { video.pause(); } catch {}
      syncPlayStateUI();
      return;
    }
    syncPlayStateUI();
    revealOsc();
  });
  video.addEventListener("pause", () => { if (waitingTimer) { clearTimeout(waitingTimer); waitingTimer = null; } syncPlayStateUI(); revealOsc(); });
  video.addEventListener("waiting", () => {
    if (state.sessionEnded || waitingCard.style.display === "flex" || waitingTimer) return;
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      if (!video.paused && video.readyState < 3) {
        waitingCard.style.display = "flex";
        waitingText.textContent = "Cargando búfer...";
      }
    }, 450);
  });
  video.addEventListener("playing", () => {
    clearWaitingCard();
    syncPlayStateUI();
  });
  video.addEventListener("canplay", () => {
    clearWaitingCard();
  });
  video.addEventListener("seeked", () => {
    clearWaitingCard();
  });

  // =========================================================================
  // WebRTC P2P Swarm DataChannel + Segment Cache Loader
  // =========================================================================
  const RTC_CFG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

  function segmentCacheKey(url) {
    try {
      const u = new URL(url, window.location.origin);
      return u.pathname;
    } catch {
      return String(url || "");
    }
  }

  function cacheSegmentBytes(key, buf) {
    if (!key || !buf || buf.byteLength === 0) return;
    if (buf.byteLength > 24 * 1024 * 1024) return;
    if (state.p2pSegCache.has(key)) {
      const prev = state.p2pSegCache.get(key);
      if (prev) state.p2pCacheBytes = Math.max(0, state.p2pCacheBytes - prev.byteLength);
      state.p2pSegCache.delete(key);
    }
    const MAX_P2P_SEGS = 32;
    const MAX_P2P_BYTES = 96 * 1024 * 1024;
    while (state.p2pSegCache.size >= MAX_P2P_SEGS || (state.p2pCacheBytes + buf.byteLength > MAX_P2P_BYTES && state.p2pSegCache.size > 0)) {
      const oldestKey = state.p2pSegCache.keys().next().value;
      if (!oldestKey) break;
      const oldestBuf = state.p2pSegCache.get(oldestKey);
      if (oldestBuf) state.p2pCacheBytes = Math.max(0, state.p2pCacheBytes - oldestBuf.byteLength);
      state.p2pSegCache.delete(oldestKey);
    }
    state.p2pSegCache.set(key, buf);
    state.p2pCacheBytes += buf.byteLength;
    state.p2pPeers.forEach(p => {
      if (p.dc && p.dc.readyState === "open") {
        try { p.dc.send(JSON.stringify({ t: "have", k: key })); } catch {}
      }
    });
  }

  async function sendSignal(to, signal) {
    const token = state.snapshot && state.snapshot.token;
    if (!token) return;
    try {
      await fetch("/api/room/" + encodeURIComponent(token) + "/signal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: state.viewerId, to, signal })
      });
    } catch {}
  }

  function setupDataChannel(peerId, dc) {
    const peer = state.p2pPeers.get(peerId);
    if (!peer) return;
    peer.dc = dc;
    dc.binaryType = "arraybuffer";
    let incomingMeta = null;
    let incomingChunks = [];
    let incomingLen = 0;

    dc.onopen = () => {
      for (const k of state.p2pSegCache.keys()) {
        try { dc.send(JSON.stringify({ t: "have", k })); } catch {}
      }
    };
    dc.onmessage = ev => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.t === "have" && msg.k) {
            peer.have.add(msg.k);
          } else if (msg.t === "get" && msg.k) {
            const buf = state.p2pSegCache.get(msg.k);
            if (buf && dc.readyState === "open") {
              dc.send(JSON.stringify({ t: "seg", id: msg.id, k: msg.k, size: buf.byteLength }));
              const chunkSize = 16384;
              for (let off = 0; off < buf.byteLength; off += chunkSize) {
                dc.send(buf.slice(off, Math.min(buf.byteLength, off + chunkSize)));
              }
            }
          } else if (msg.t === "seg") {
            incomingMeta = msg;
            incomingChunks = [];
            incomingLen = 0;
          }
        } catch {}
      } else if (ev.data instanceof ArrayBuffer && incomingMeta) {
        incomingChunks.push(new Uint8Array(ev.data));
        incomingLen += ev.data.byteLength;
        if (incomingLen >= incomingMeta.size) {
          const full = new Uint8Array(incomingLen);
          let off = 0;
          for (const c of incomingChunks) { full.set(c, off); off += c.byteLength; }
          const pending = state.p2pPendingReq.get(incomingMeta.id);
          if (pending) {
            state.p2pPendingReq.delete(incomingMeta.id);
            pending.resolve(full.buffer);
          }
          cacheSegmentBytes(incomingMeta.k, full.buffer);
          incomingMeta = null;
          incomingChunks = [];
          incomingLen = 0;
        }
      }
    };
  }

  async function ensurePeerConnection(peerId, initiator) {
    if (!peerId || peerId === state.viewerId) return null;
    let existing = state.p2pPeers.get(peerId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(RTC_CFG);
    const peer = { pc, dc: null, have: new Set() };
    state.p2pPeers.set(peerId, peer);

    pc.onicecandidate = e => {
      if (e.candidate) void sendSignal(peerId, { ice: e.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed" || pc.connectionState === "disconnected") {
        state.p2pPeers.delete(peerId);
      }
    };
    if (initiator) {
      const dc = pc.createDataChannel("cc-segments", { ordered: true });
      setupDataChannel(peerId, dc);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        void sendSignal(peerId, { sdp: pc.localDescription });
      } catch {}
    } else {
      pc.ondatachannel = e => setupDataChannel(peerId, e.channel);
    }
    return peer;
  }

  function tryFetchFromP2pPeer(segKey) {
    if (state.snapshot && state.snapshot.p2pEnabled === false) return Promise.resolve(null);
    for (const [, peer] of state.p2pPeers) {
      if (peer.dc && peer.dc.readyState === "open" && peer.have.has(segKey)) {
        const reqId = Math.random().toString(36).slice(2, 9);
        return new Promise(resolve => {
          const timer = setTimeout(() => {
            state.p2pPendingReq.delete(reqId);
            resolve(null);
          }, 300);
          state.p2pPendingReq.set(reqId, {
            resolve: buf => { clearTimeout(timer); resolve(buf); }
          });
          try {
            peer.dc.send(JSON.stringify({ t: "get", id: reqId, k: segKey }));
          } catch {
            clearTimeout(timer);
            state.p2pPendingReq.delete(reqId);
            resolve(null);
          }
        });
      }
    }
    return Promise.resolve(null);
  }

  function createP2pLoaderClass() {
    const DefaultLoader = window.Hls.DefaultConfig.loader;
    return class P2pFragLoader extends DefaultLoader {
      load(context, config, callbacks) {
        const url = context && context.url ? String(context.url) : "";
        const isSeg = /\\.(m4s|mp4|ts)(\\?|$)/i.test(url) && !url.includes("init.mp4");
        if (!isSeg || !state.snapshot || state.snapshot.p2pEnabled === false) {
          super.load(context, config, callbacks);
          return;
        }
        const key = segmentCacheKey(url);
        const origSuccess = callbacks.onSuccess;
        callbacks.onSuccess = (response, stats, ctx, networkDetails) => {
          if (response && response.data && response.data.byteLength) {
            state.p2pHttpBytes += response.data.byteLength;
            if (state.p2pPeers.size > 0) {
              cacheSegmentBytes(key, response.data.slice(0));
            }
          }
          origSuccess(response, stats, ctx, networkDetails);
        };

        if (state.p2pPeers.size === 0) {
          super.load(context, config, callbacks);
          return;
        }

        tryFetchFromP2pPeer(key).then(buf => {
          if (buf && buf.byteLength > 0) {
            state.p2pSavedBytes += buf.byteLength;
            const now = performance.now();
            origSuccess({ url, data: buf }, { loading: { start: now - 5, first: now - 2, end: now }, total: buf.byteLength, loaded: buf.byteLength }, context, null);
          } else {
            super.load(context, config, callbacks);
          }
        }).catch(() => {
          super.load(context, config, callbacks);
        });
      }
    };
  }

  // =========================================================================
  // HLS & Direct-Play Engine + Universal Codec Fallback + Room Synchronization
  // =========================================================================
  function probeBrowserCodecSupport(videoCodec, videoProfile, videoPixFmt) {
    const c = String(videoCodec || "").toLowerCase();
    const prof = String(videoProfile || "").toLowerCase();
    const pf = String(videoPixFmt || "").toLowerCase();
    // 10-bit / 4:2:2 / 4:4:4 H.264 (Hi10P) is not supported by browser MSE decoders
    if ((c === "h264" || c === "avc1") && (/10|12|16|422|444|rgb|gbr/i.test(pf) || /high 10|hi10|4:2:2|4:4:4/i.test(prof))) {
      return false;
    }
    let codecStrings = [];
    if (!c || c === "h264" || c === "avc1") codecStrings = ["avc1.640028", "avc1.4D401F"];
    else if (c === "hevc" || c === "h265" || c === "hev1" || c === "hvc1") {
      codecStrings = /10|main 10/i.test(pf + " " + prof)
        ? ["hvc1.2.4.L120.90", "hev1.2.4.L120.90", "hvc1.1.6.L120.90"]
        : ["hvc1.1.6.L120.90", "hev1.1.6.L93.B0", "hvc1.2.4.L120.90"];
    }
    else if (c === "vp9") codecStrings = ["vp09.00.41.08", "vp9"];
    else if (c === "vp8") codecStrings = ["vp8"];
    else if (c === "av1" || c === "av01") codecStrings = ["av01.0.08M.08", "av01.0.04M.08"];
    else return false;

    for (let i = 0; i < codecStrings.length; i++) {
      const mime = 'video/mp4; codecs="' + codecStrings[i] + '"';
      if (typeof MediaSource !== "undefined" && typeof MediaSource.isTypeSupported === "function" && MediaSource.isTypeSupported(mime)) {
        return true;
      }
      if (typeof video.canPlayType === "function" && video.canPlayType(mime) !== "") {
        return true;
      }
    }
    return false;
  }

  async function requestCompatTranscode(reason) {
    const snap = state.snapshot;
    const hls = snap && snap.hls;
    if (!snap || !hls || hls.mode === "transcode-1080p") return;
    if (state.compatRequestedForEpoch === hls.epoch) return;
    state.compatRequestedForEpoch = hls.epoch;
    waitingCard.style.display = "flex";
    waitingText.textContent = reason || "Códec incompatible · activando H.264 universal...";
    try {
      const headers = { "Content-Type": "application/json" };
      if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
      const r = await fetch("/api/room/" + encodeURIComponent(snap.token) + "/action", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "compat_transcode", hostSecret: state.hostSecret })
      });
      if (r.ok) {
        const nextSnap = await r.json();
        if (nextSnap && nextSnap.hls) {
          state.snapshot = nextSnap;
          if (state.epochLoaded !== Number(nextSnap.hls.epoch || 0)) loadHlsForSnapshot(nextSnap);
        }
      }
    } catch {}
  }

  // --- mux.js transmux para espejos Torrent Direct (sin FFmpeg nativo) ---
  let muxTransmuxer = null;
  let muxSourceBuffer = null;
  let muxTimestampOffset = 0;
  let muxPendingAppend = null;
  let muxSeekOffset = 0;
  let muxLastInitSegment = null;
  let muxFetchController = null;
  let muxPaused = false;

  function cleanupMux() {
    if (muxTransmuxer) {
      try { muxTransmuxer.destroy(); } catch {}
      muxTransmuxer = null;
    }
    if (muxSourceBuffer) {
      try { muxSourceBuffer.abort(); } catch {}
      muxSourceBuffer = null;
    }
    muxTimestampOffset = 0;
    muxPendingAppend = null;
    muxSeekOffset = 0;
    muxLastInitSegment = null;
    muxPaused = false;
  }

  async function loadProxyStream(proxyUrl, snap) {
    cleanupMux();

    // Crear MediaSource y SourceBuffer para fMP4
    const mediaSource = new MediaSource();
    video.src = URL.createObjectURL(mediaSource);

    mediaSource.addEventListener("sourceopen", async () => {
      try {
        muxSourceBuffer = mediaSource.addSourceBuffer("video/mp4; codecs=\"avc1.42E01E,mp4a.40.2\"");
      } catch (e) {
        // Fallback para HEVC si el navegador lo soporta
        try {
          muxSourceBuffer = mediaSource.addSourceBuffer("video/mp4; codecs=\"hev1.1.6.L93.B0,mp4a.40.2\"");
        } catch {
          waitingText.textContent = "Códec no soportado en este navegador para torrent directo.";
          showSessionEndedScreen("Códec no soportado");
          return;
        }
      }

      muxSourceBuffer.mode = "segments";

      muxSourceBuffer.addEventListener("updateend", () => {
        if (muxPendingAppend) {
          const append = muxPendingAppend;
          muxPendingAppend = null;
          if (!muxSourceBuffer.updating) {
            try { muxSourceBuffer.appendBuffer(append); } catch {}
          }
        } else if (muxTransmuxer && !muxSourceBuffer.updating) {
          muxTransmuxer.flush();
        }
      });

      muxSourceBuffer.addEventListener("error", (e) => {
        console.warn("[CinemaCord] SourceBuffer error:", e);
      });

      // Iniciar fetch del stream MPEG-TS y pasarlo a mux.js
      muxFetchController = new AbortController();
      try {
        const resp = await fetch(proxyUrl, {
          signal: muxFetchController.signal
        });
        if (!resp.ok || !resp.body) {
          throw new Error("Proxy HTTP " + resp.status);
        }

        // Inicializar mux.js transmuxer
        const Mux = window.muxjs || (await import("mux.js")).default;
        muxTransmuxer = new Mux.mp4.Transmuxer({
          keepOriginalTimestamps: true,
          fixAudioTimestampOffset: true
        });

        muxTransmuxer.on("data", (segment) => {
          if (!muxSourceBuffer || muxSourceBuffer.updating) {
            if (segment.type === "init") {
              muxLastInitSegment = segment;
            } else {
              muxPendingAppend = segment;
            }
            return;
          }
          try {
            if (segment.type === "init") {
              muxLastInitSegment = segment;
              muxSourceBuffer.appendBuffer(segment.data);
              waitingCard.style.display = "none";
            } else {
              muxSourceBuffer.appendBuffer(segment.data);
            }
          } catch (e) {
            console.warn("[CinemaCord] appendBuffer error:", e);
          }
        });

        muxTransmuxer.on("done", () => {
          if (!muxSourceBuffer || muxSourceBuffer.updating) {
            muxTransmuxer.flush();
          }
        });

        // Leer stream y pasarlo a mux.js
        const reader = resp.body.getReader();
        let buffer = new Uint8Array(0);
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (muxFetchController.signal.aborted) break;
          // Acumular datos y enviarlos a mux.js en chunks razonables
          const newBuffer = new Uint8Array(buffer.length + value.length);
          newBuffer.set(buffer);
          newBuffer.set(value, buffer.length);
          buffer = newBuffer;
          // Procesar en chunks de ~256KB para no bloquear
          while (buffer.length >= 256 * 1024) {
            const chunk = buffer.slice(0, 256 * 1024);
            buffer = buffer.slice(256 * 1024);
            muxTransmuxer.push(chunk.buffer);
          }
        }
        if (buffer.length > 0) {
          muxTransmuxer.push(buffer.buffer);
        }
        muxTransmuxer.flush();
      } catch (e) {
        if (e.name === "AbortError") return;
        console.error("[CinemaCord] Proxy stream error:", e);
        waitingText.textContent = "Error de conexión al torrent: " + e.message;
      }
    });

    mediaSource.addEventListener("sourceended", cleanupMux);
    video.addEventListener("error", () => cleanupMux());
  }

  video.addEventListener("error", () => {
    const hlsInfo = state.snapshot && state.snapshot.hls;
    if (hlsInfo && hlsInfo.mode !== "transcode-1080p") {
      void requestCompatTranscode("Error de decodificación · cambiando a H.264 universal...");
    }
  });

  function loadHlsForSnapshot(snap) {
    // --- MODO TORRENT-DIRECT MIRROR: proxy MPEG-TS + mux.js transmux ---
    if (snap.proxyUrl && !snap.hls) {
      movieTitle.textContent = (snap.media && snap.media.title ? snap.media.title : "CinemaCord")
        + (snap.media && snap.media.subtitle ? (" - " + snap.media.subtitle) : "");
      updateHostLockUI();
      updateProgressUI();
      void ensureOpenSubtitlesLoaded();

      state.epochLoaded = 0;
      state.epochLoadedAtMs = Date.now();
      state.lastHlsReloadAtMs = Date.now();
      state.pendingHlsJump = null;
      waitingCard.style.display = "flex";
      if (!waitingText.textContent || !waitingText.textContent.startsWith("Saltando")) {
        waitingText.textContent = "Conectando torrent directo...";
      }

      if (state.hls) {
        try { state.hls.destroy(); } catch {}
        state.hls = null;
      }
      state.directPlayUrl = null;

      // Usar mux.js para transmuxear MPEG-TS → fMP4 en el navegador
      loadProxyStream(snap.proxyUrl, snap);
      return;
    }

    // --- MODO NORMAL HLS ---
    if (!snap || !snap.hls || !snap.hls.ready) {
      waitingCard.style.display = "flex";
      waitingText.textContent = (snap && snap.hls && snap.hls.error) || "Preparando flujo de vídeo...";
      return;
    }

    movieTitle.textContent = (snap.media && snap.media.title ? snap.media.title : "CinemaCord")
      + (snap.media && snap.media.subtitle ? (" - " + snap.media.subtitle) : "");
    updateHostLockUI();
    updateProgressUI();
    void ensureOpenSubtitlesLoaded();

    const epoch = Number(snap.hls.epoch || 0);
    if (state.epochLoaded === epoch && (state.hls || state.directPlayUrl)) return;
    if (snap.hls.mode !== "transcode-1080p" && snap.hls.videoCodec && !probeBrowserCodecSupport(snap.hls.videoCodec, snap.hls.videoProfile, snap.hls.videoPixFmt)) {
      void requestCompatTranscode("Códec " + String(snap.hls.videoCodec).toUpperCase() + " no soportado · convirtiendo a H.264...");
      return;
    }
    state.epochLoaded = epoch;
    state.epochLoadedAtMs = Date.now();
    state.lastHlsReloadAtMs = Date.now();
    state.pendingHlsJump = null;
    waitingCard.style.display = "flex";
    if (!waitingText.textContent || !waitingText.textContent.startsWith("Saltando")) {
      waitingText.textContent = "Conectando reproducción...";
    }

    if (state.hls) {
      try { state.hls.destroy(); } catch {}
      state.hls = null;
    }

    const startOffset = Number(snap.hls.startOffsetSec || 0);
    const localExpected = Math.max(0, liveExpectedTime(snap) - startOffset);

    if (snap.hls.directMediaUrl) {
      state.directPlayUrl = snap.hls.directMediaUrl;
      video.src = state.directPlayUrl;
      video.onloadedmetadata = () => {
        if (localExpected > 0.5) {
          try { video.currentTime = localExpected; } catch {}
        }
        state.pendingSeekTarget = null;
        waitingCard.style.display = "none";
        syncVideoToSnapshot(true);
      };
      return;
    }
    state.directPlayUrl = null;

    const playlistUrl = "/hls/" + encodeURIComponent(snap.token) + "/" + epoch + "/master.m3u8";
    if (window.Hls && window.Hls.isSupported()) {
      const HlsCtor = window.Hls;
      const hls = new HlsCtor({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        maxBufferSize: 160 * 1000 * 1000,
        maxBufferHole: 0.6,
        nudgeOffset: 0.25,
        nudgeMaxRetry: 12,
        highBufferWatchdogPeriod: 1.2,
        startFragPrefetch: true,
        fragLoadingTimeOut: 15000,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 350,
        manifestLoadingMaxRetry: 8,
        manifestLoadingRetryDelay: 250,
        levelLoadingMaxRetry: 8,
        levelLoadingRetryDelay: 250,
        startPosition: localExpected >= 4.0 ? localExpected : 0,
        loader: createP2pLoaderClass()
      });
      state.hls = hls;
      let netRecoveries = 0;
      let mediaRecoveries = 0;
      hls.loadSource(playlistUrl);
      hls.attachMedia(video);
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        state.pendingSeekTarget = null;
        clearWaitingCard();
        // Fresh seek epoch starts cleanly from seg_00000 (0s); mid-session joiners jump directly to localExpected
        syncVideoToSnapshot(localExpected >= 4.0);
        // Auto-select default subtitle if none chosen yet
        if (state.activeSubId === "off") {
          const allSubs = getMergedSubtitleTracks();
          const def = allSubs.find(t => t.isDefault);
          if (def) void selectSubtitleTrack(def);
        }
      });
      hls.on(HlsCtor.Events.LEVEL_UPDATED, () => {
        if (state.pendingHlsJump !== null) {
          const target = state.pendingHlsJump;
          if (Number.isFinite(video.duration) && video.duration >= target - 0.5) {
            state.pendingHlsJump = null;
            try { video.currentTime = Math.min(video.duration - 0.1, target); } catch {}
            clearWaitingCard();
            if (state.snapshot && !state.snapshot.paused && video.paused) {
              void video.play().catch(() => {});
            }
          }
        }
      });
      hls.on(HlsCtor.Events.ERROR, (_ev, data) => {
        if (!data) return;
        if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && !state.isHost) {
          // If the host jumped to a new epoch, old epoch segments return 404 — immediately check /state instead of spinning on dead epoch
          void syncStateFromServer(true);
        }
        if (!data.fatal) return;
        if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && netRecoveries < 6) {
          netRecoveries += 1;
          setTimeout(() => { try { hls.startLoad(); } catch {} }, 350);
        } else if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
          const details = String(data.details || "");
          if ((/bufferAddCodecError|manifestIncompatibleCodecsError/i.test(details) || mediaRecoveries >= 1) && snap.hls && snap.hls.mode !== "transcode-1080p") {
            void requestCompatTranscode("Compatibilidad de códec · convirtiendo a H.264 universal...");
            return;
          }
          mediaRecoveries += 1;
          try { hls.recoverMediaError(); } catch {}
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = playlistUrl;
      video.onloadedmetadata = () => {
        clearWaitingCard();
        syncVideoToSnapshot(true);
      };
    }
  }

  function syncVideoToSnapshot(forceJump) {
    if (state.sessionEnded) return;
    const snap = state.snapshot;
    if (!snap || !snap.hls || !snap.hls.ready) return;

    const nowMs = Date.now();
    const baseRate = Number(snap.playbackRate || 1);
    speedBtn.classList.toggle("accent", Math.abs(baseRate - 1) > 0.02);

    if (state.pendingSeekTarget !== null || (canControl() && nowMs < state.hostSuppressSyncUntil && !forceJump)) {
      if (Math.abs((video.playbackRate || 1) - baseRate) > 0.02) video.playbackRate = baseRate;
      updateProgressUI(state.pendingSeekTarget !== null ? state.pendingSeekTarget : undefined);
      return;
    }

    const expected = liveExpectedTime(snap);
    const cur = currentAbsTime();
    const signedDiff = expected - cur;
    const drift = Math.abs(signedDiff);
    const localTarget = Math.max(0, expected - getStartOffset());
    const sinceEpochMs = Date.now() - state.epochLoadedAtMs;
    const isInitialSettle = sinceEpochMs < 4500 && localTarget < 5.0 && !forceJump;

    if (!isInitialSettle && ((forceJump && drift > 1.2) || drift > 2.8)) {
      if (Math.abs((video.playbackRate || 1) - baseRate) > 0.02) video.playbackRate = baseRate;
      if (state.hls && !state.directPlayUrl) {
        try {
          if (Number.isFinite(video.duration) && localTarget <= Math.max(0, video.duration - 0.4)) {
            state.pendingHlsJump = null;
            video.currentTime = localTarget;
          } else if (forceJump || Date.now() - state.lastHlsReloadAtMs >= 6500) {
            state.lastHlsReloadAtMs = Date.now();
            state.pendingHlsJump = localTarget;
            if (forceJump) {
              try { state.hls.stopLoad(); } catch {}
            }
            state.hls.startLoad(localTarget);
          }
        } catch {}
      } else if (Number.isFinite(video.duration) && localTarget <= Math.max(0, video.duration + 0.5)) {
        try { video.currentTime = localTarget; } catch {}
      }
    } else if (!snap.paused && !video.paused && drift > 0.65 && drift <= 2.8) {
      // Smooth rate micro-nudge aligns tablet/browser without stalling or rebuffering
      const nudge = signedDiff > 0 ? Math.min(2, baseRate * 1.07) : Math.max(0.5, baseRate * 0.93);
      if (Math.abs((video.playbackRate || 1) - nudge) > 0.01) video.playbackRate = nudge;
    } else if (Math.abs((video.playbackRate || 1) - baseRate) > 0.01) {
      video.playbackRate = baseRate;
    }

    if (snap.paused && !video.paused) {
      try { video.pause(); } catch {}
    } else if (!snap.paused && video.paused) {
      video.play().catch(() => {
        video.muted = true;
        syncVolumeUI();
        video.play().catch(() => {});
        showOsd("Haz clic en el vídeo para activar el sonido al 70%", 2400);
      });
    }
    syncPlayStateUI();
    updateProgressUI();
  }

  function fetchRoomState(tok) {
    return fetch("/api/room/" + encodeURIComponent(tok) + "/state", { cache: "no-store" });
  }

  function applySyncedSnapshot(snap, forceJump) {
    const nextEpoch = Number((snap.hls && snap.hls.epoch) || 0);
    const prevRev = Number((state.snapshot && state.snapshot.revision) || 0);
    state.snapshot = snap;
    state.lastSnapReceivedAtMs = performance.now();
    state.serverSeeking = false;
    updateHostLockUI(true);
    if (!snap.hls || !snap.hls.ready || state.epochLoaded !== nextEpoch) {
      loadHlsForSnapshot(snap);
    } else if (forceJump || Number(snap.revision || 0) !== prevRev) {
      syncVideoToSnapshot(Boolean(forceJump));
    }
  }

  /**
   * Un solo 404 puede ser transitorio (el host está cambiando de sala o el
   * túnel se está reconectando). Confirmamos antes de cerrar el reproductor
   * para no mostrar "El host ha terminado la sesión" por error.
   */
  async function confirmRoomStillEnded() {
    const tok = state.snapshot && state.snapshot.token;
    if (!tok) return true;
    await new Promise(r => setTimeout(r, 1500));
    try {
      const res = await fetchRoomState(tok);
      if (res.ok) {
        const snap = await res.json().catch(() => null);
        if (snap && snap.token && !snap.closed) {
          applySyncedSnapshot(snap, false);
          return false;
        }
        return true;
      }
      if (res.status === 404 || res.status === 410) return true;
      // 502/503/504 de Cloudflare: el túnel está reconectando, no cerramos.
      return false;
    } catch {
      return false;
    }
  }

  async function syncStateFromServer(forceJump) {
    if (state.sessionEnded) return;
    const tok = state.snapshot && state.snapshot.token;
    if (!tok) return;

    let closedReason = null;
    try {
      const res = await fetchRoomState(tok);
      if (res.status === 404 || res.status === 410) {
        const d = await res.json().catch(() => null);
        closedReason = (d && (d.reason || d.error)) || "El host ha terminado la sesión.";
      } else if (!res.ok) {
        return;
      } else {
        const snap = await res.json().catch(() => null);
        if (!snap) return;
        if (snap.closed) {
          closedReason = snap.reason || "El host ha terminado la sesión.";
        } else if (!snap.token) {
          return;
        } else {
          applySyncedSnapshot(snap, forceJump);
          return;
        }
      }
    } catch {
      return;
    }

    if (state.isHost || state.sessionEnded) return;
    if (await confirmRoomStillEnded()) {
      showSessionEndedScreen(closedReason);
    }
  }

  const requiresPluginForTorrentDirect = Boolean(
    !state.isHost &&
    state.snapshot &&
    state.snapshot.streamMode === "torrent-direct" &&
    !state.snapshot.isMirror
  );
  if (requiresPluginForTorrentDirect) {
    waitingCard.style.display = "none";
    const tdOverlay = document.getElementById("torrentDirectOverlay");
    const tdCopyBtn = document.getElementById("torrentDirectCopyBtn");
    const tdText = document.getElementById("torrentDirectText");
    if (tdText && state.snapshot && state.snapshot.media && state.snapshot.media.title) {
      tdText.textContent = "«" + state.snapshot.media.title + "» está en modo Torrent Directo (sin túnel de vídeo). Únete desde Discord PC con el plugin CinemaCord para conectar al torrent y cargar OpenSubtitles sincronizados.";
    }
    const magnet = state.snapshot && state.snapshot.media && state.snapshot.media.magnetUri;
    if (tdCopyBtn && magnet) {
      tdCopyBtn.style.display = "inline-block";
      tdCopyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(magnet);
          tdCopyBtn.textContent = "Magnet copiado ✓";
        } catch {
          window.prompt("Copia el enlace Magnet:", magnet);
        }
      };
    }
    if (tdOverlay) tdOverlay.classList.add("open");
    return;
  }

  // Server-Sent Events (Room State & WebRTC Swarm Signaling) + tablet wake/unlock failsafe
  const tok = state.snapshot && state.snapshot.token;
  if (tok) {
    const esUrl = "/api/room/" + encodeURIComponent(tok) + "/events?viewerId=" + encodeURIComponent(state.viewerId)
      + (state.hostSecret ? "&host=" + encodeURIComponent(state.hostSecret) : "");
    const es = new EventSource(esUrl);
    roomEs = es;
    state.lastSseEventAtMs = Date.now();

    es.onopen = () => {
      state.lastSseEventAtMs = Date.now();
    };

    es.addEventListener("hb", ev => {
      state.lastSseEventAtMs = Date.now();
      try {
        if (state.isHost) return;
        const d = JSON.parse(ev.data);
        const curRev = Number((state.snapshot && state.snapshot.revision) || 0);
        if (d && ((typeof d.epoch === "number" && d.epoch !== state.epochLoaded) || (typeof d.rev === "number" && d.rev !== curRev))) {
          void syncStateFromServer(true);
        }
      } catch {}
    });

    es.addEventListener("seeking", ev => {
      state.lastSseEventAtMs = Date.now();
      try {
        const d = JSON.parse(ev.data);
        const sec = Number(d && d.targetSec);
        if (Number.isFinite(sec)) {
          state.serverSeeking = true;
          try { video.pause(); } catch {}
          waitingCard.style.display = "flex";
          waitingText.textContent = "Saltando a " + fmtTime(sec) + "...";
          syncPlayStateUI();
          updateProgressUI(sec);
        }
      } catch {}
    });

    es.addEventListener("tick", ev => {
      state.lastSseEventAtMs = Date.now();
      try {
        if (state.isHost) return;
        const d = JSON.parse(ev.data);
        if (!d) return;
        if (typeof d.epoch === "number" && d.epoch !== state.epochLoaded) {
          void syncStateFromServer(true);
          return;
        }
        if (!state.snapshot) return;
        state.snapshot.expectedTimeSec = Number(d.expectedTimeSec || 0);
        state.snapshot.paused = Boolean(d.paused);
        state.snapshot.playbackRate = Number(d.playbackRate || 1);
        state.lastSnapReceivedAtMs = performance.now();
        syncVideoToSnapshot(false);
      } catch {}
    });

    es.addEventListener("state", ev => {
      state.lastSseEventAtMs = Date.now();
      try {
        const snap = JSON.parse(ev.data);
        const nextEpoch = Number((snap.hls && snap.hls.epoch) || 0);
        const prevRev = Number((state.snapshot && state.snapshot.revision) || 0);
        state.snapshot = snap;
        state.lastSnapReceivedAtMs = performance.now();
        state.serverSeeking = false;
        updateHostLockUI(true);
        if (state.activeMenu === "sub") renderOpenSubPopover();
        if (!snap.hls || !snap.hls.ready || state.epochLoaded !== nextEpoch) {
          loadHlsForSnapshot(snap);
        } else {
          syncVideoToSnapshot(Number(snap.revision || 0) !== prevRev);
        }
      } catch {}
    });

    es.addEventListener("peers", ev => {
      try {
        const { peers } = JSON.parse(ev.data);
        for (const pid of (peers || [])) {
          void ensurePeerConnection(pid, state.viewerId < pid);
        }
      } catch {}
    });

    es.addEventListener("peer_join", ev => {
      try {
        const { viewerId: pid, viewers } = JSON.parse(ev.data);
        if (typeof viewers === "number" && state.snapshot) {
          state.snapshot.viewers = viewers;
          if (viewerCountText) viewerCountText.textContent = String(Math.max(1, viewers));
        }
        if (pid) void ensurePeerConnection(pid, state.viewerId < pid);
      } catch {}
    });

    es.addEventListener("peer_leave", ev => {
      try {
        const { viewerId: pid, viewers } = JSON.parse(ev.data);
        if (typeof viewers === "number" && state.snapshot) {
          state.snapshot.viewers = viewers;
          if (viewerCountText) viewerCountText.textContent = String(Math.max(1, viewers));
        }
        const p = state.p2pPeers.get(pid);
        if (p) {
          try { p.pc.close(); } catch {}
          state.p2pPeers.delete(pid);
        }
      } catch {}
    });

    es.addEventListener("signal", async ev => {
      try {
        const { from, signal } = JSON.parse(ev.data);
        const peer = await ensurePeerConnection(from, false);
        if (!peer || !signal) return;
        if (signal.sdp) {
          await peer.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          if (signal.sdp.type === "offer") {
            const ans = await peer.pc.createAnswer();
            await peer.pc.setLocalDescription(ans);
            void sendSignal(from, { sdp: peer.pc.localDescription });
          }
        } else if (signal.ice) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(signal.ice));
        }
      } catch {}
    });

    es.addEventListener("closed", ev => {
      if (state.isHost) return;
      let reason = "El host ha terminado la sesión.";
      try {
        const d = JSON.parse(ev.data || "{}");
        if (d && d.reason) reason = String(d.reason);
      } catch {}
      showSessionEndedScreen(reason);
    });

    es.onerror = () => {
      setTimeout(() => { void syncStateFromServer(false); }, 600);
    };

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void syncStateFromServer(true);
    });
    window.addEventListener("focus", () => {
      void syncStateFromServer(false);
    });

    const sendHostTick = force => {
      if (!state.isHost || state.epochLoaded <= 0 || state.pendingSeekTarget !== null || state.seeking) return;
      if (waitingCard && waitingCard.style.display === "flex") return;
      const now = Date.now();
      if (!force && now - state.lastHostTickSentAtMs < 4500) return;
      state.lastHostTickSentAtMs = now;
      state.lastHostTickEpoch = state.epochLoaded;
      const curTok = state.snapshot && state.snapshot.token;
      if (!curTok) return;
      const headers = { "Content-Type": "application/json" };
      if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
      void fetch("/api/room/" + encodeURIComponent(curTok) + "/action", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "host_tick",
          timeSec: currentAbsTime(),
          paused: Boolean(video.paused),
          epoch: state.epochLoaded,
          hostSecret: state.hostSecret
        })
      }).catch(() => {});
    };

    video.addEventListener("playing", () => {
      if (state.isHost && state.lastHostTickEpoch !== state.epochLoaded) {
        void sendHostTick(true);
      }
    });

    // Periodic drift alignment + Host authoritative tick (only poll /state when SSE is disconnected)
    setInterval(() => {
      if (!state.snapshot || !state.snapshot.hls || !state.snapshot.hls.ready) return;
      if (state.isHost) {
        if (!video.paused) sendHostTick(false);
      } else {
        syncVideoToSnapshot(false);
      }
    }, 2500);
    setInterval(() => {
      if (!roomEs || roomEs.readyState !== 1 || (Date.now() - state.lastSseEventAtMs > 10000)) {
        void syncStateFromServer(false);
      }
    }, 4000);
  }

  // Boot initial stream
  updateHostLockUI(false);
  loadHlsForSnapshot(state.snapshot);
})();
</script>
</body>
</html>`;
}
