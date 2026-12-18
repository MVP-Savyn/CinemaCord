(() => {
  const BOOT = window.__CINEMACORD_BOOT__;
  const stage = document.getElementById("stage");
  const video = document.getElementById("videoEl");
  const freezeFrame = document.getElementById("freezeFrame");
  const subOverlay = document.getElementById("subOverlay");
  const subFileInput = document.getElementById("subFileInput");
  const osdPill = document.getElementById("osdPill");
  const netHud = document.getElementById("netHud");
  const netHudDot = document.getElementById("netHudDot");
  const netHudText = document.getElementById("netHudText");
  const joinToastStack = document.getElementById("joinToastStack");
  const healthDotBtn = document.getElementById("healthDotBtn");
  const healthDotTip = document.getElementById("healthDotTip");
  const viewersFloat = document.getElementById("viewersFloat");
  const waitingCard = document.getElementById("waitingCard");
  const stremioLogoWrap = document.getElementById("stremioLogoWrap");
  const stremioLogoBase = document.getElementById("stremioLogoBase");
  const stremioLogoFill = document.getElementById("stremioLogoFill");
  const stremioTitleWrap = document.getElementById("stremioTitleWrap");
  const stremioTitleMask = document.getElementById("stremioTitleMask");
  const centerTransport = document.getElementById("centerTransport");
  const centerPlay = document.getElementById("centerPlay");
  const centerIconPlay = document.getElementById("centerIconPlay");
  const centerIconPause = document.getElementById("centerIconPause");
  const topBar = document.getElementById("topBar");
  const movieTitle = document.getElementById("movieTitle");
  const topBackBtn = document.getElementById("topBackBtn");
  const viewerCountBtn = document.getElementById("viewerCountBtn");
  const viewerCountText = document.getElementById("viewerCountText");
  const lockCtrlBtn = document.getElementById("lockCtrlBtn");
  const returnCallBtn = document.getElementById("returnCallBtn");
  const closeRoomBtn = document.getElementById("closeRoomBtn");
  const osc = document.getElementById("osc");
  const popover = document.getElementById("popover");
  const nextEpCard = document.getElementById("nextEpCard");
  const nextEpBtn = document.getElementById("nextEpBtn");
  const nextEpKicker = document.getElementById("nextEpKicker");
  const nextEpLabel = document.getElementById("nextEpLabel");
  const nextEpDismiss = document.getElementById("nextEpDismiss");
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
  const rwBtn = document.getElementById("rwBtn");
  const fwBtn = document.getElementById("fwBtn");
  const muteBtn = document.getElementById("muteBtn");
  const volSlider = document.getElementById("volSlider");
  const volPct = document.getElementById("volPct");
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

  const popoutBridge = window.__CINEMACORD_POPOUT__ || null;
  const isPopoutWindow = Boolean(popoutBridge) || /[?&]popout=1(?:&|$)/i.test(String(window.location.search || ""));
  if (BOOT.embed) document.body.classList.add("embed-mode");
  if (isPopoutWindow) {
    document.body.classList.add("pip-active", "popout-pip");
  }

  const viewerId = "v_" + Math.random().toString(36).slice(2, 10);
  const urlParams = new URLSearchParams(String(window.location.search || ""));

  const PLAYER_I18N = {
    es: {
      guest: "Invitado",
      host: "Host",
      tunnel: "Túnel",
      local: "Local",
      directP2p: "P2P Directo",
      turnRelay: "Relay TURN",
      resize: "Redimensionar",
      connectedViewers: "Personas conectadas",
      osPipTitle: "Picture-in-Picture activo",
      osPipText: "Minimiza el navegador o cambia a Discord (sin cerrar esta pestaña) para ver los controles de la llamada debajo.",
      osPipHint: "Si abriste esto dentro de Discord, toca ⋮ → Abrir en navegador para moverte libremente a la llamada.",
      osPipExit: "Volver al reproductor",
      sessionEndedDefault: "El host ha terminado la sesión.",
      tdTitle: "🧲 Stream en modo Torrent Directo",
      tdDefaultText: "Esta sala comparte solo la información del torrent (no pasa por túnel de vídeo). Para verlo sincronizado y con OpenSubtitles necesitas unirte desde Discord en PC con el plugin CinemaCord.",
      tdRoomText: title => "«" + title + "» está en modo Torrent Directo (sin túnel de vídeo). Únete desde Discord PC con el plugin CinemaCord para conectar al torrent y cargar OpenSubtitles sincronizados.",
      tdCopyBtn: "Copiar enlace Magnet",
      tdCopiedBtn: "Magnet copiado ✓",
      tdPrompt: "Copia el enlace Magnet:",
      syncPlayTitle: "Reproducir / Pausar (Espacio)",
      syncMinusTitle: "Retrasar subtítulos (mantener para acelerar)",
      syncValTitle: "Restablecer a 0.0s",
      syncPlusTitle: "Adelantar subtítulos (mantener para acelerar)",
      syncDoneTitle: "Cerrar modo sincronía (Esc)",
      syncDoneAria: "Cerrar",
      rwTitle: "Retroceder 10s (J / ←)",
      rwAria: "Retroceder 10 segundos",
      playPauseAria: "Reproducir / Pausar",
      fwTitle: "Adelantar 10s (L / →)",
      fwAria: "Adelantar 10 segundos",
      topBackTitle: "Salir del reproductor",
      topBackYouTubeTitle: "Volver al catálogo de YouTube",
      lockTitleDefault: "Permitir / bloquear controles de invitados",
      lockAllTitle: "Todos controlan (clic para bloquear)",
      lockHostOnlyTitle: "Solo tú controlas (clic para permitir a todos)",
      returnCallTitle: "Volver a la vista de la llamada",
      joinCallTitle: "Unirse a la llamada",
      closeRoomTitle: "Cerrar sala",
      muteTitle: "Silenciar (M)",
      volTitle: "Volumen",
      statsTitle: "Estadísticas de red y sala P2P",
      speedTitle: "Velocidad de reproducción",
      aspectTitle: "Modo de pantalla (Original / Recortar / Estirar / Zoom)",
      subTitle: "Subtítulos y sincronía (C / Z / X)",
      audioTitle: "Pista de audio",
      pipTitle: "Picture-in-Picture (clic izq. mover · clic der. redimensionar)",
      pipDockTitle: "Volver a acoplar en Discord",
      fsTitle: "Pantalla completa (F)",
      moreTitle: "Opciones de sala y reproductor",
      dlWarnHeading: "Aviso antes de descargar",
      dlWarnBodyHtml: 'La descarga se hace directamente desde tu dispositivo por <strong>red P2P (Magnet)</strong> para no afectar ni cortar el vídeo de la sala.<br><br>• <strong>Fuente externa:</strong> el archivo puede venir de servidores de terceros o webs no verificadas.<br>• <strong>Privacidad y operadora (ISP):</strong> sin protección, tu conexión puede ver que descargas este enlace y algunos operadores bloquean ciertos servidores.<br>• <strong>Consejo fácil:</strong> activa una <strong>VPN gratuita como Cloudflare WARP (1.1.1.1)</strong> o <strong>ProtonVPN</strong> antes de descargar, o configura el <strong>DNS privado de AdGuard</strong> en tu móvil/PC.',
      dlGuideOpen: "Ocultar guía",
      dlGuideClosed: "Guía VPN y DNS",
      dlCancel: "Cancelar",
      dlConfirm: "Entiendo, descargar",
      dlCopyHostBtn: "Copiar: dns.adguard-dns.com",
      dlCopyIpv4Btn: "Copiar: 94.140.14.14 / 94.140.15.15",
      changeName: "Cambiar nombre",
      changeNamePrompt: "¿Cómo quieres aparecer en la lista de espectadores?",
      osdAllCanControl: "Todos pueden controlar",
      osdOnlyYouControl: "Solo tú controlas",
      osdHostUnlocked: "El host ha desbloqueado los controles",
      osdHostLocked: "Controles bloqueados por el host",
      osdVolume: pct => "Volumen: " + pct + "%",
      osdMuted: "Silenciado",
      osdSeekingWait: "Saltando de minuto, espera...",
      osdHostControlled: "Controlado por el anfitrión",
      osdPlaying: "Reproduciendo",
      osdPaused: "Pausa",
      osdSeekingTo: ts => "Saltando a " + ts,
      osdSeekTimeout: "El salto tardó demasiado (sin respuesta del torrent). Vuelve a intentarlo.",
      osdSubOffset: v => "Desfase subtítulos: " + v,
      osdEnableSubFirst: "Activa un subtítulo primero",
      osdSubOffsetReset: "Desfase restablecido",
      osdSubOff: "Subtítulos: Desactivados",
      osdSubLoading: "Cargando subtítulo...",
      osdSubLabel: v => "Subtítulos: " + v,
      osdSubLive: " (en vivo)",
      osdSubLoadFail: "No se pudo cargar el subtítulo",
      osdSubLoadErr: "Error al cargar subtítulos",
      osdSubInvalidFile: "Archivo sin subtítulos válidos",
      osdSubLocalLoaded: n => "Subtítulo local cargado (" + n + " líneas)",
      osdSubReadErr: "No se pudo leer el archivo de subtítulos",
      subLocalLangName: "Subida local",
      subColLangs: "Idiomas",
      subColVariants: "Variantes",
      subColSettings: "Ajustes",
      subSelectPrompt: "Selecciona un idioma para ver sus pistas.",
      subNoneFound: "No se encontraron subtítulos.",
      subAddLocal: "+ Cargar .srt / .ass",
      subDelay: "Desfase",
      subSize: "Tamaño",
      subVertPos: "Posición vertical",
      subSyncVideo: "Sincronizar en vídeo",
      audioHeader: "Pista de audio",
      audioSingle: "Pista principal (Única)",
      audioTrackN: n => "Pista " + n,
      osdAudio: l => "Audio: " + l,
      osdSwitchingAudio: l => "Cambiando audio: " + l,
      osdDirectAudio: "Reproducción directa usa pista principal",
      speedHeader: "Velocidad",
      osdSpeed: r => "Velocidad: " + r + "x",
      osdScreen: n => "Pantalla: " + n,
      osdPipHint: "PiP: arrastra para mover · esquinas para redimensionar",
      osdAutoPipBlocked: "Tu navegador bloqueó PiP automático · usa el icono PiP",
      statsHeading: "Conexión y Red P2P",
      statsRoute: "Conexión",
      statsPeers: "Peers P2P",
      statsSaved: "Ahorrado P2P",
      statsBuf: "Búfer",
      statsTraffic: "Tráfico",
      statsStream: "Stream",
      copyLink: "Copiar enlace",
      copiedBang: "¡Copiado!",
      resync: "Re-sincronizar",
      osdSyncedRoom: "Sincronizado con la sala",
      hudOn: "HUD red: ON",
      hudOff: "HUD red: OFF",
      osdDnsCopied: "DNS copiado: dns.adguard-dns.com",
      osdDns4Copied: "DNS IPv4 copiados: 94.140.14.14 y 94.140.15.15",
      osdMagnetCopied: "Magnet abierto y copiado · 0% impacto en la sala",
      moreHeader: "Sala y Descarga",
      moreResync: "Re-sincronizar vídeo",
      osdSynced: "Sincronizado",
      moreDownload: "Descargar archivo (Magnet P2P)",
      moreDownloadDirect: "Descargar archivo original",
      moreDirectBadge: "MP4",
      moreZeroImpact: "Sin impacto",
      moreSpeed: "Velocidad",
      moreScreen: "Modo de pantalla",
      moreStats: "Estadísticas y Red P2P",
      moreWatching: n => n + " viendo",
      moreHostHeader: "Anfitrión",
      moreP2pOn: "P2P WebRTC Swarm: Activo",
      moreP2pOff: "P2P WebRTC Swarm: Desactivado",
      osdP2pOn: "P2P activado",
      osdP2pOff: "P2P desactivado",
      loadingBuf: "Cargando búfer...",
      loadingBufAhead: s => "Cargando búfer" + s + "...",
      barrierReady: (r, tot) => "Búfer listo · sincronizando espectadores (" + r + "/" + tot + ")...",
      barrierSeeking: (ts, mb, sec) => "Saltando a " + ts + " · cargando búfer" + mb + sec,
      barrierSyncing: (r, tot) => "Sincronizando espectadores (" + r + "/" + tot + ")...",
      barrierSeekingInit: ts => "Saltando a " + ts + " · cargando búfer...",
      connectingPlayback: "Conectando reproducción...",
      loadingFrame: "Cargando fotograma...",
      loadingSegments: "Cargando primeros segmentos...",
      osdClickSound: pct => "Haz clic en el vídeo para activar el sonido al " + pct + "%",
      displayModes: ["Original", "Recortar (Llenar)", "Estirar", "Zoom 125%", "Cine 21:9"],
      nextEpKicker: "Siguiente episodio",
      nextEpLoading: "Cargando siguiente episodio...",
      nextEpOpeningStremio: "Abriendo siguiente episodio en Stremio...",
      nextEpDismissTitle: "Ocultar",
      nextEpErr: "No se pudo cambiar al siguiente episodio",
      healthTorrentNoPeers: "Torrent sin peers disponibles",
      healthTorrentSlow: (peers, mbps) => "Torrent lento (" + peers + " peers · " + mbps + " MB/s)",
      healthTunnelCrowded: n => "Muchos usuarios en túnel (" + n + ")",
      healthBufferLow: "Búfer bajo · cargando",
      healthStalling: "Transmisión inestable · reconectando",
      syncBadgeOk: "✓ Sinc.",
      syncBadgeBuf: "Búfer",
      syncBadgePaused: "Pausa",
      syncTooltip: (ms, rtt) => "Desfase: " + (ms >= 0 ? "+" : "") + ms + " ms" + (rtt != null ? (" · Ping: " + rtt + " ms") : "")
    },
    en: {
      guest: "Guest",
      host: "Host",
      tunnel: "Tunnel",
      local: "Local",
      directP2p: "Direct P2P",
      turnRelay: "TURN Relay",
      resize: "Resize",
      connectedViewers: "Connected viewers",
      osPipTitle: "Picture-in-Picture active",
      osPipText: "Minimize the browser or switch back to Discord (without closing this tab) to see call controls underneath.",
      osPipHint: "If you opened this inside Discord, tap ⋮ → Open in browser to move freely back to the call.",
      osPipExit: "Return to player",
      sessionEndedDefault: "The host has ended the session.",
      tdTitle: "🧲 Direct Torrent Stream Mode",
      tdDefaultText: "This room shares torrent metadata only (no video tunnel). To watch synced with OpenSubtitles, join from Discord desktop with the CinemaCord plugin.",
      tdRoomText: title => "“" + title + "” is in Direct Torrent mode (no video tunnel). Join from Discord PC with the CinemaCord plugin to connect to the torrent and load synced OpenSubtitles.",
      tdCopyBtn: "Copy Magnet link",
      tdCopiedBtn: "Magnet copied ✓",
      tdPrompt: "Copy the Magnet link:",
      syncPlayTitle: "Play / Pause (Space)",
      syncMinusTitle: "Delay subtitles (hold to speed up)",
      syncValTitle: "Reset to 0.0s",
      syncPlusTitle: "Advance subtitles (hold to speed up)",
      syncDoneTitle: "Close sync mode (Esc)",
      syncDoneAria: "Close",
      rwTitle: "Rewind 10s (J / ←)",
      rwAria: "Rewind 10 seconds",
      playPauseAria: "Play / Pause",
      fwTitle: "Forward 10s (L / →)",
      fwAria: "Forward 10 seconds",
      topBackTitle: "Exit player",
      topBackYouTubeTitle: "Back to YouTube catalog",
      lockTitleDefault: "Allow / lock guest controls",
      lockAllTitle: "Everyone can control (click to lock)",
      lockHostOnlyTitle: "Only you can control (click to allow everyone)",
      returnCallTitle: "Return to call view",
      joinCallTitle: "Join voice call",
      closeRoomTitle: "Close room",
      muteTitle: "Mute (M)",
      volTitle: "Volume",
      statsTitle: "Network & P2P room stats",
      speedTitle: "Playback speed",
      aspectTitle: "Screen mode (Original / Crop / Stretch / Zoom)",
      subTitle: "Subtitles & sync (C / Z / X)",
      audioTitle: "Audio track",
      pipTitle: "Picture-in-Picture (left-drag to move · right-drag to resize)",
      pipDockTitle: "Dock back into Discord",
      fsTitle: "Fullscreen (F)",
      moreTitle: "Room & player options",
      dlWarnHeading: "Notice before downloading",
      dlWarnBodyHtml: 'The download runs directly on your device over <strong>P2P (Magnet)</strong> so it will not interrupt or slow down the room stream.<br><br>• <strong>External source:</strong> the file may come from third-party peers or unverified trackers.<br>• <strong>Privacy & ISP:</strong> without protection, your ISP may see the download and some carriers block certain trackers.<br>• <strong>Quick tip:</strong> turn on a free VPN like <strong>Cloudflare WARP (1.1.1.1)</strong> or <strong>ProtonVPN</strong> before downloading, or configure <strong>AdGuard Private DNS</strong>.',
      dlGuideOpen: "Hide guide",
      dlGuideClosed: "VPN & DNS Guide",
      dlCancel: "Cancel",
      dlConfirm: "I understand, download",
      dlCopyHostBtn: "Copy: dns.adguard-dns.com",
      dlCopyIpv4Btn: "Copy: 94.140.14.14 / 94.140.15.15",
      changeName: "Change name",
      changeNamePrompt: "How would you like to appear in the viewers list?",
      osdAllCanControl: "Everyone can control",
      osdOnlyYouControl: "Only you can control",
      osdHostUnlocked: "Host unlocked playback controls",
      osdHostLocked: "Controls locked by host",
      osdVolume: pct => "Volume: " + pct + "%",
      osdMuted: "Muted",
      osdSeekingWait: "Seeking, please wait...",
      osdHostControlled: "Controlled by host",
      osdPlaying: "Playing",
      osdPaused: "Paused",
      osdSeekingTo: ts => "Seeking to " + ts,
      osdSeekTimeout: "Seek timed out (no torrent response). Please try again.",
      osdSubOffset: v => "Subtitle delay: " + v,
      osdEnableSubFirst: "Enable a subtitle track first",
      osdSubOffsetReset: "Delay reset",
      osdSubOff: "Subtitles: Off",
      osdSubLoading: "Loading subtitles...",
      osdSubLabel: v => "Subtitles: " + v,
      osdSubLive: " (live)",
      osdSubLoadFail: "Could not load subtitle track",
      osdSubLoadErr: "Error loading subtitles",
      osdSubInvalidFile: "File has no valid subtitles",
      osdSubLocalLoaded: n => "Local subtitles loaded (" + n + " cues)",
      osdSubReadErr: "Could not read subtitle file",
      subLocalLangName: "Local upload",
      subColLangs: "Subtitles Languages",
      subColVariants: "Subtitles Variants",
      subColSettings: "Subtitles Settings",
      subSelectPrompt: "Select a language to view its tracks.",
      subNoneFound: "No subtitles found.",
      subAddLocal: "+ Load .srt / .ass",
      subDelay: "Delay",
      subSize: "Size",
      subVertPos: "Vertical Position",
      subSyncVideo: "Sync on video",
      audioHeader: "Audio track",
      audioSingle: "Main track (Only)",
      audioTrackN: n => "Track " + n,
      osdAudio: l => "Audio: " + l,
      osdSwitchingAudio: l => "Switching audio: " + l,
      osdDirectAudio: "Direct playback uses the main track",
      speedHeader: "Speed",
      osdSpeed: r => "Speed: " + r + "x",
      osdScreen: n => "Screen: " + n,
      osdPipHint: "PiP: drag to move · corners to resize",
      osdAutoPipBlocked: "Browser blocked auto PiP · click the PiP button",
      statsHeading: "Connection & P2P Network",
      statsRoute: "Connection",
      statsPeers: "P2P Peers",
      statsSaved: "P2P Saved",
      statsBuf: "Buffer",
      statsTraffic: "Traffic",
      statsStream: "Stream",
      copyLink: "Copy link",
      copiedBang: "Copied!",
      resync: "Re-sync",
      osdSyncedRoom: "Synced with room",
      hudOn: "Net HUD: ON",
      hudOff: "Net HUD: OFF",
      osdDnsCopied: "DNS copied: dns.adguard-dns.com",
      osdDns4Copied: "IPv4 DNS copied: 94.140.14.14 and 94.140.15.15",
      osdMagnetCopied: "Magnet opened & copied · 0% impact on room",
      moreHeader: "Room & Download",
      moreResync: "Re-sync video",
      osdSynced: "Synced",
      moreDownload: "Download file (P2P Magnet)",
      moreDownloadDirect: "Download original file",
      moreDirectBadge: "MP4",
      moreZeroImpact: "Zero impact",
      moreSpeed: "Speed",
      moreScreen: "Screen mode",
      moreStats: "Network & P2P stats",
      moreWatching: n => n + " watching",
      moreHostHeader: "Host",
      moreP2pOn: "P2P WebRTC Swarm: Active",
      moreP2pOff: "P2P WebRTC Swarm: Off",
      osdP2pOn: "P2P enabled",
      osdP2pOff: "P2P disabled",
      loadingBuf: "Buffering...",
      loadingBufAhead: s => "Buffering" + s + "...",
      barrierReady: (r, tot) => "Buffer ready · syncing viewers (" + r + "/" + tot + ")...",
      barrierSeeking: (ts, mb, sec) => "Seeking to " + ts + " · buffering" + mb + sec,
      barrierSyncing: (r, tot) => "Syncing viewers (" + r + "/" + tot + ")...",
      barrierSeekingInit: ts => "Seeking to " + ts + " · buffering...",
      connectingPlayback: "Connecting playback...",
      loadingFrame: "Loading frame...",
      loadingSegments: "Loading initial segments...",
      osdClickSound: pct => "Click the video to unmute at " + pct + "%",
      displayModes: ["Original", "Crop (Fill)", "Stretch", "Zoom 125%", "Cinema 21:9"],
      nextEpKicker: "Next episode",
      nextEpLoading: "Loading next episode...",
      nextEpOpeningStremio: "Opening next episode in Stremio...",
      nextEpDismissTitle: "Dismiss",
      nextEpErr: "Could not switch to the next episode",
      healthTorrentNoPeers: "Torrent has no peers",
      healthTorrentSlow: (peers, mbps) => "Slow torrent (" + peers + " peers · " + mbps + " MB/s)",
      healthTunnelCrowded: n => "Many viewers on tunnel (" + n + ")",
      healthBufferLow: "Low buffer · loading",
      healthStalling: "Unstable stream · reconnecting",
      syncBadgeOk: "✓ Sync",
      syncBadgeBuf: "Buffer",
      syncBadgePaused: "Paused",
      syncTooltip: (ms, rtt) => "Drift: " + (ms >= 0 ? "+" : "") + ms + " ms" + (rtt != null ? (" · Ping: " + rtt + " ms") : "")
    }
  };

  function resolveInitialUiLang() {
    const q = (urlParams.get("lang") || "").trim().toLowerCase();
    if (q === "en" || q === "es") {
      try { localStorage.setItem("cc_ui_lang", q); } catch {}
      return q;
    }
    try {
      const saved = (localStorage.getItem("cc_ui_lang") || "").trim().toLowerCase();
      if (saved === "en" || saved === "es") return saved;
    } catch {}
    const nav = String(navigator.language || "es").toLowerCase();
    return nav.startsWith("es") ? "es" : "en";
  }

  let uiLang = resolveInitialUiLang();
  const L = () => PLAYER_I18N[uiLang] || PLAYER_I18N.es;

  function applyPlayerStaticLocale() {
    const t = L();
    document.documentElement.lang = uiLang;
    if (viewersFloat) viewersFloat.setAttribute("aria-label", t.connectedViewers);
    document.querySelectorAll(".popout-handle").forEach(el => { el.title = t.resize; });
    const setTxt = (sel, txt) => { const el = document.querySelector(sel); if (el) el.textContent = txt; };
    setTxt("#osPipNotice .os-pip-title", t.osPipTitle);
    setTxt("#osPipNotice .os-pip-text", t.osPipText);
    setTxt("#osPipNotice .os-pip-hint", t.osPipHint);
    setTxt("#osPipExitBtn", t.osPipExit);
    setTxt("#sessionEndedText", t.sessionEndedDefault);
    setTxt("#torrentDirectOverlay .ended-title", t.tdTitle);
    setTxt("#torrentDirectText", t.tdDefaultText);
    setTxt("#torrentDirectCopyBtn", t.tdCopyBtn);
    if (syncPlayBtn) syncPlayBtn.title = t.syncPlayTitle;
    if (syncMinus) syncMinus.title = t.syncMinusTitle;
    if (syncVal) syncVal.title = t.syncValTitle;
    if (syncPlus) syncPlus.title = t.syncPlusTitle;
    if (syncDone) { syncDone.title = t.syncDoneTitle; syncDone.setAttribute("aria-label", t.syncDoneAria); }
    if (rwBtn) { rwBtn.title = t.rwTitle; rwBtn.setAttribute("aria-label", t.rwAria); }
    if (centerPlay) centerPlay.setAttribute("aria-label", t.playPauseAria);
    if (fwBtn) { fwBtn.title = t.fwTitle; fwBtn.setAttribute("aria-label", t.fwAria); }
    if (topBackBtn) topBackBtn.title = t.topBackTitle;
    if (viewerCountBtn) viewerCountBtn.setAttribute("aria-label", t.connectedViewers);
    if (lockCtrlBtn) lockCtrlBtn.title = t.lockTitleDefault;
    if (returnCallBtn) returnCallBtn.title = t.returnCallTitle;
    if (closeRoomBtn) closeRoomBtn.title = t.closeRoomTitle;
    if (muteBtn) muteBtn.title = t.muteTitle;
    if (volSlider) volSlider.title = t.volTitle;
    if (statsBtn) statsBtn.title = t.statsTitle;
    if (speedBtn) speedBtn.title = t.speedTitle;
    if (aspectBtn) aspectBtn.title = t.aspectTitle;
    if (subBtn) subBtn.title = t.subTitle;
    if (audioBtn) audioBtn.title = t.audioTitle;
    if (pipBtn) pipBtn.title = isPopoutWindow ? t.pipDockTitle : t.pipTitle;
    if (fsBtn) fsBtn.title = t.fsTitle;
    if (moreBtn) moreBtn.title = t.moreTitle;
    setTxt("#dlWarnTitle span", t.dlWarnHeading);
    const dlBody = document.querySelector("#dlWarnModal .warn-body");
    if (dlBody) dlBody.innerHTML = t.dlWarnBodyHtml;
    if (dlWarnGuideBtn) dlWarnGuideBtn.textContent = dlDnsGuide && dlDnsGuide.classList.contains("open") ? t.dlGuideOpen : t.dlGuideClosed;
    if (dlWarnCancel) dlWarnCancel.textContent = t.dlCancel;
    if (dlWarnConfirm) dlWarnConfirm.textContent = t.dlConfirm;
    if (copyDnsHostBtn) copyDnsHostBtn.textContent = t.dlCopyHostBtn;
    if (copyDnsIpv4Btn) copyDnsIpv4Btn.textContent = t.dlCopyIpv4Btn;
    if (nextEpKicker) nextEpKicker.textContent = t.nextEpKicker;
    if (nextEpDismiss) {
      nextEpDismiss.title = t.nextEpDismissTitle;
      nextEpDismiss.setAttribute("aria-label", t.nextEpDismissTitle);
    }
    if (netHudText && (!netHudText.textContent || netHudText.textContent === "Túnel" || netHudText.textContent === "Tunnel")) {
      netHudText.textContent = t.tunnel;
    }
    for (let i = 0; i < DISPLAY_MODES.length; i++) {
      if (t.displayModes[i]) DISPLAY_MODES[i].name = t.displayModes[i];
    }
  }

  let initialViewerName = (urlParams.get("vn") || "").trim().slice(0, 42);
  const initialViewerAvatar = (urlParams.get("va") || "").trim().slice(0, 260);
  if (!initialViewerName) {
    try { initialViewerName = (localStorage.getItem("cc_viewer_name") || "").trim().slice(0, 42); } catch {}
  }
  if (!initialViewerName) {
    initialViewerName = BOOT.isHost ? ((BOOT.snapshot && BOOT.snapshot.hostName) || L().host) : L().guest;
  }

  const state = {
    snapshot: BOOT.snapshot,
    isHost: Boolean(BOOT.isHost),
    hostSecret: BOOT.hostSecret || "",
    viewerId,
    viewerName: initialViewerName,
    viewerAvatar: initialViewerAvatar,
    viewerList: Array.isArray(BOOT.snapshot && BOOT.snapshot.viewerList) ? BOOT.snapshot.viewerList : [],
    lastPresenceSentAtMs: 0,
    hls: null,
    hlsManifestParsed: false,
    epochLoaded: -1,
    directPlayUrl: null,
    activeHlsAudioIdx: 0,
    openSubsCache: [],
    openSubsLoadedFor: "",
    localSubCounter: 0,
    localSubs: [],
    activeSubId: "off",
    activeEmbeddedSubIndex: null,
    selectedSubLang: null,
    userTouchedSub: false,
    subDefaultLang: "off",
    subPriority1: "Español",
    subPriority2: "English",
    subDisableOnP1Audio: true,
    subCues: [],
    lastCueHtml: "",
    subOffsetSec: 0,
    subSizePct: 100,
    subPosPct: 0,
    syncModeActive: false,
    displayModeIdx: 0,
    seeking: false,
    inPip: isPopoutWindow,
    isMaximized: false,
    hostCompactTile: false,
    hostSoloInCall: false,
    nextEpDismissedId: "",
    nextEpLoading: false,
    lastMediaId: (BOOT.snapshot && BOOT.snapshot.media && BOOT.snapshot.media.id) || "",
    suppressNextVideoClick: false,
    suppressClickUntilMs: 0,
    lastReportedAspectRatio: 0,
    pendingSeekTarget: null,
    pendingHlsJump: null,
    serverSeeking: false,
    rebuffering: false,
    rebufferingStartedAtMs: 0,
    sessionEnded: false,
    seekDebounceTimer: null,
    seekAbortController: null,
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
    lastLocalVolChangeAtMs: 0,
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
    p2pSpeedBps: 0,
    hostPeerId: null,
    p2pRoundRobinIdx: 0,
    activeBarrier: null,
    loadPct: 12,
    showNetworkHud: false,
    customTurnConfig: null,
    netRouteKind: "tunnel",
    netRouteLabel: L().tunnel,
    netRttMs: null,
    serverClockOffsetMs: null,
    serverClockBestRttMs: Infinity,
    lastClockCalibAtMs: 0,
    lastViewerSyncSentAtMs: 0,
    lastLocalDriftMs: 0,
    netFps: 0,
    lastFrameCount: 0,
    lastFrameSampleAt: 0,
    lastStallStartLoadAtMs: 0,
    lastAutoReanchorAtMs: 0,
    lastBufferingTickAtMs: 0,
    consecutiveFragErrors: 0,
    lastServerHealth: null,
    recentJoinToasts: new Map()
  };

  try {
    if (!BOOT.embed && localStorage.getItem("cc_net_hud") === "1") {
      state.showNetworkHud = true;
      document.body.classList.add("net-hud-on");
    }
  } catch {}

  const SVG_NS = "http://www.w3.org/2000/svg";
  const DISPLAY_MODES = [
    { name: L().displayModes[0], fit: "contain", scale: 1 },
    { name: L().displayModes[1], fit: "cover", scale: 1 },
    { name: L().displayModes[2], fit: "fill", scale: 1 },
    { name: L().displayModes[3], fit: "contain", scale: 1.25 },
    { name: L().displayModes[4], fit: "contain", scale: 1.33 }
  ];
  applyPlayerStaticLocale();

  // Restore last saved volume (from Discord host query param or localStorage), defaulting to 50%
  let desiredVolume = 0.5;
  try {
    const qVolRaw = urlParams.get("vol");
    const qVol = qVolRaw !== null && qVolRaw !== "" ? Number(qVolRaw) : NaN;
    if (Number.isFinite(qVol) && qVol >= 0 && qVol <= 1) {
      desiredVolume = Math.round(qVol * 100) / 100;
      try { localStorage.setItem("cc_vol", String(desiredVolume)); } catch {}
    } else {
      const savedVolRaw = localStorage.getItem("cc_vol");
      const savedVol = savedVolRaw !== null && savedVolRaw !== "" ? Number(savedVolRaw) : NaN;
      if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) {
        desiredVolume = Math.round(savedVol * 100) / 100;
      }
    }
    const savedSize = Number(localStorage.getItem("cc_sub_size"));
    if (Number.isFinite(savedSize) && savedSize >= 60 && savedSize <= 220) state.subSizePct = savedSize;
    const savedPos = Number(localStorage.getItem("cc_sub_pos"));
    if (Number.isFinite(savedPos) && savedPos >= -20 && savedPos <= 80) state.subPosPct = savedPos;

    const qSubDef = (urlParams.get("subdef") || "").trim();
    const qSubP1 = (urlParams.get("subp1") || "").trim();
    const qSubP2 = (urlParams.get("subp2") || "").trim();
    const qSubNoP1 = (urlParams.get("subnop1") || "").trim();
    const savedSubDef = (localStorage.getItem("cc_sub_default") || "").trim();
    const savedSubP1 = (localStorage.getItem("cc_sub_p1") || "").trim();
    const savedSubP2 = (localStorage.getItem("cc_sub_p2") || "").trim();
    const savedSubNoP1 = (localStorage.getItem("cc_sub_nop1") || "").trim();
    if (qSubDef) {
      state.subDefaultLang = qSubDef;
      try { localStorage.setItem("cc_sub_default", qSubDef); } catch {}
    } else if (savedSubDef) {
      state.subDefaultLang = savedSubDef;
    }
    if (qSubP1) {
      state.subPriority1 = qSubP1;
      try { localStorage.setItem("cc_sub_p1", qSubP1); } catch {}
    } else if (savedSubP1) {
      state.subPriority1 = savedSubP1;
    }
    if (qSubP2) {
      state.subPriority2 = qSubP2;
      try { localStorage.setItem("cc_sub_p2", qSubP2); } catch {}
    } else if (savedSubP2) {
      state.subPriority2 = savedSubP2;
    }
    if (qSubNoP1 === "0" || qSubNoP1 === "1") {
      state.subDisableOnP1Audio = qSubNoP1 === "1";
      try { localStorage.setItem("cc_sub_nop1", qSubNoP1); } catch {}
    } else if (savedSubNoP1 === "0" || savedSubNoP1 === "1") {
      state.subDisableOnP1Audio = savedSubNoP1 === "1";
    }
  } catch {}
  video.volume = desiredVolume;
  try {
    video.preservesPitch = true;
    video.webkitPreservesPitch = true;
    video.mozPreservesPitch = true;
  } catch {}
  if (desiredVolume <= 0.001) {
    video.muted = true;
  }

  function persistVolume(vol) {
    const clamped = Math.max(0, Math.min(1, Math.round(Number(vol) * 100) / 100));
    if (!Number.isFinite(clamped)) return;
    state.lastLocalVolChangeAtMs = Date.now();
    try { localStorage.setItem("cc_vol", String(clamped)); } catch {}
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.reportVolume === "function") {
      try { popoutBridge.reportVolume(clamped); } catch {}
    } else if (BOOT.embed) {
      try { window.parent?.postMessage({ type: "CINEMACORD_VOLUME_CHANGE", volume: clamped }, "*"); } catch {}
    }
  }

  let viewersFloatPinned = false;
  let viewersFloatHideTimer = null;

  function syncCompactTileMode() {
    const compactEligible = Boolean(BOOT.embed && !isPopoutWindow && !state.inPip && !state.isMaximized && !getFsElement());
    const smallViewport = window.innerWidth < 320 || window.innerHeight < 180;
    const isCompact = compactEligible && (Boolean(state.hostCompactTile) || smallViewport);
    const wasCompact = document.body.classList.contains("compact-tile");
    document.body.classList.toggle("compact-tile", isCompact);
    if (isCompact && !wasCompact) {
      if (state.activeMenu) {
        try { closePopover(); } catch {}
      }
      if (viewersFloat) {
        viewersFloatPinned = false;
        viewersFloat.classList.remove("open", "pinned");
      }
    }
  }

  function applyMonitorUiScale() {
    try {
      const sw = Math.max(320, Number((window.screen && window.screen.width) || window.innerWidth || 1280));
      const sh = Math.max(320, Number((window.screen && window.screen.height) || window.innerHeight || 720));
      const isCoarseTouch = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
      if (isCoarseTouch) {
        const shortSide = Math.min(sw, sh);
        const touchUnit = Math.max(18.5, Math.min(22.5, Math.round(shortSide * 0.048 * 10) / 10));
        stage.style.setProperty("--ui-unit", touchUnit + "px");
        syncCompactTileMode();
        return;
      }
      const diag = Math.min(sw * 0.0086, sh * 0.0155);
      let unit = Math.max(14, Math.min(19.5, Math.round(diag * 10) / 10));
      const vwScale = Math.min(window.innerWidth / 640, window.innerHeight / 360);
      if (Number.isFinite(vwScale) && vwScale > 0 && vwScale < 1) {
        unit = Math.max(10.5, Math.round(unit * Math.max(0.66, vwScale) * 10) / 10);
      }
      stage.style.setProperty("--ui-unit", unit + "px");
    } catch {
      stage.style.setProperty("--ui-unit", "16px");
    }
    syncCompactTileMode();
  }
  applyMonitorUiScale();
  window.addEventListener("resize", applyMonitorUiScale);

  function applySubAppearance() {
    stage.style.setProperty("--sub-scale", String(state.subSizePct / 100));
    stage.style.setProperty("--sub-pos", Math.round(state.subPosPct * 2.4) + "px");
  }
  applySubAppearance();

  function captureFreezeFrame() {
    if (!freezeFrame || !video) return;
    const vw = Number(video.videoWidth || 0);
    const vh = Number(video.videoHeight || 0);
    if (vw <= 0 || vh <= 0 || video.readyState < 2) return;
    try {
      const scale = vw > 1280 ? (1280 / vw) : 1;
      const cw = Math.max(2, Math.round(vw * scale));
      const ch = Math.max(2, Math.round(vh * scale));
      if (freezeFrame.width !== cw || freezeFrame.height !== ch) {
        freezeFrame.width = cw;
        freezeFrame.height = ch;
      }
      const ctx = freezeFrame.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, cw, ch);
      freezeFrame.style.objectFit = video.style.objectFit || "contain";
      freezeFrame.style.transform = video.style.transform || "";
      freezeFrame.classList.add("visible");
    } catch {}
  }

  function clearFreezeFrame() {
    if (!freezeFrame) return;
    freezeFrame.classList.remove("visible");
  }

  function reportVideoAspectRatio() {
    const vw = Number(video.videoWidth || 0);
    const vh = Number(video.videoHeight || 0);
    if (vw <= 0 || vh <= 0) return;
    const ratio = vw / vh;
    if (!Number.isFinite(ratio) || ratio < 0.3 || ratio > 4) return;
    if (Math.abs(ratio - (state.lastReportedAspectRatio || 0)) < 0.005) return;
    state.lastReportedAspectRatio = ratio;
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.setAspectRatio === "function") {
      try { popoutBridge.setAspectRatio(ratio); } catch {}
    } else if (BOOT.embed) {
      try {
        window.parent?.postMessage({
          type: "CINEMACORD_VIDEO_META",
          aspectRatio: ratio,
          width: vw,
          height: vh
        }, "*");
      } catch {}
    }
  }

  function syncLoadingBrand() {
    const media = state.snapshot && state.snapshot.media;
    const rawTitle = (media && media.title ? media.title : "CinemaCord");
    if (stremioTitleMask) stremioTitleMask.textContent = rawTitle;
    const logoUrl = media && media.logo ? String(media.logo) : "";
    if (logoUrl && stremioLogoWrap && stremioLogoBase && stremioLogoFill) {
      if (stremioLogoBase.dataset.loadedUrl !== logoUrl) {
        stremioLogoBase.dataset.loadedUrl = logoUrl;
        stremioLogoBase.onload = () => {
          stremioLogoWrap.classList.add("visible");
          if (stremioTitleWrap) stremioTitleWrap.classList.add("hidden");
        };
        stremioLogoBase.onerror = () => {
          stremioLogoWrap.classList.remove("visible");
          if (stremioTitleWrap) stremioTitleWrap.classList.remove("hidden");
        };
        stremioLogoBase.src = logoUrl;
        stremioLogoFill.src = logoUrl;
      }
    } else {
      if (stremioLogoWrap) stremioLogoWrap.classList.remove("visible");
      if (stremioTitleWrap) stremioTitleWrap.classList.remove("hidden");
    }
  }

  function showWaitingOverlay(_text, pct, resetPct) {
    const alreadyVisible = waitingCard.style.display === "flex";
    captureFreezeFrame();
    syncLoadingBrand();
    if (typeof pct === "number" && Number.isFinite(pct)) {
      const clamped = Math.max(4, Math.min(100, pct));
      // Never snap the loading bar backwards while already visible unless explicitly starting a new seek/epoch
      state.loadPct = (alreadyVisible && !resetPct)
        ? Math.max(state.loadPct || 4, clamped)
        : clamped;
      waitingCard.style.setProperty("--load-pct", state.loadPct.toFixed(1) + "%");
    }
    waitingCard.style.display = "flex";
    stage.classList.add("loading-active");
    syncPlayStateUI();
  }

  function updateWaitingProgress(pct, _text) {
    if (typeof pct === "number" && Number.isFinite(pct)) {
      state.loadPct = Math.max(state.loadPct || 4, Math.min(100, pct));
      waitingCard.style.setProperty("--load-pct", state.loadPct.toFixed(1) + "%");
    }
  }

  function isBarrierLocked() {
    return Boolean(state.serverSeeking || state.activeBarrier || (state.snapshot && state.snapshot.syncBarrier));
  }

  function canControl() {
    if (state.isHost) return true;
    if (state.snapshot && state.snapshot.allowAllControl) return true;
    const priv = state.snapshot && state.snapshot.privilegedViewerIds;
    if (Array.isArray(priv) && state.viewerId && priv.includes(state.viewerId)) return true;
    return false;
  }

  let osdTimer = null;
  function showOsd(msg, ms) {
    osdPill.textContent = msg;
    osdPill.classList.add("visible");
    if (osdTimer) clearTimeout(osdTimer);
    osdTimer = setTimeout(() => { osdPill.classList.remove("visible"); }, ms || 1400);
  }

  function showHostJoinToast(info) {
    if (!state.isHost || !joinToastStack || !info) return;
    const pid = String(info.viewerId || "");
    if (!pid || pid === state.viewerId || info.isHost) return;
    const now = Date.now();
    const prevAt = state.recentJoinToasts.get(pid) || 0;
    if (now - prevAt < 15000) return;
    state.recentJoinToasts.set(pid, now);
    if (state.recentJoinToasts.size > 40) {
      for (const [k, ts] of state.recentJoinToasts) {
        if (now - ts > 30000) state.recentJoinToasts.delete(k);
      }
    }

    const name = String(info.name || L().guest).trim() || L().guest;
    const avatarUrl = typeof info.avatar === "string" && /^https?:\/\//i.test(info.avatar) ? info.avatar : "";

    const toast = document.createElement("div");
    toast.className = "join-toast";

    if (avatarUrl) {
      const img = document.createElement("img");
      img.className = "join-toast-avatar";
      img.src = avatarUrl;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => {
        const fb = document.createElement("span");
        fb.className = "join-toast-fallback";
        fb.textContent = name.charAt(0).toUpperCase() || "?";
        img.replaceWith(fb);
      };
      toast.appendChild(img);
    } else {
      const fb = document.createElement("span");
      fb.className = "join-toast-fallback";
      fb.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
      toast.appendChild(fb);
    }

    const nameEl = document.createElement("span");
    nameEl.className = "join-toast-name";
    nameEl.textContent = name;

    const verbEl = document.createElement("span");
    verbEl.className = "join-toast-verb";
    verbEl.textContent = "joined";

    toast.append(nameEl, verbEl);
    while (joinToastStack.children.length >= 4) {
      joinToastStack.firstElementChild?.remove();
    }
    joinToastStack.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("visible"));

    setTimeout(() => {
      toast.classList.remove("visible");
      setTimeout(() => { try { toast.remove(); } catch {} }, 280);
    }, 4200);
  }

  function updateStreamHealthUI(serverHealth) {
    if (serverHealth && typeof serverHealth === "object") {
      state.lastServerHealth = serverHealth;
    }
    const h = state.lastServerHealth;
    const t = L();
    let isBad = false;
    let tip = "";

    if (h && h.status === "bad") {
      isBad = true;
      if (h.reason === "torrent_no_peers") {
        tip = t.healthTorrentNoPeers;
      } else if (h.reason === "torrent_slow") {
        const mbps = ((Number(h.torrentSpeedBps || 0)) / (1024 * 1024)).toFixed(1);
        tip = t.healthTorrentSlow(Number(h.torrentPeers || 0), mbps);
      } else if (h.reason === "tunnel_crowded") {
        tip = t.healthTunnelCrowded(Number(h.tunnelViewers || 0));
      } else {
        tip = t.healthBufferLow;
      }
    } else if (
      state.rebuffering &&
      state.rebufferingStartedAtMs > 0 &&
      (Date.now() - state.rebufferingStartedAtMs) >= 2500 &&
      !(state.snapshot && state.snapshot.paused)
    ) {
      isBad = true;
      tip = t.healthStalling;
    }

    stage.classList.toggle("health-bad", isBad);
    if (healthDotTip) healthDotTip.textContent = tip;
    if (healthDotBtn) healthDotBtn.title = tip;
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
    const rate = Number(snap.playbackRate) || 1;
    const snapServerMs = Number(snap.serverNowMs || 0);
    if (state.serverClockOffsetMs !== null && Number.isFinite(state.serverClockOffsetMs) && snapServerMs > 0) {
      const syncedNowMs = Date.now() + state.serverClockOffsetMs;
      const elapsedSec = Math.max(0, Math.min(30, (syncedNowMs - snapServerMs) / 1000));
      return base + elapsedSec * rate;
    }
    const elapsed = Math.max(0, (performance.now() - state.lastSnapReceivedAtMs) / 1000);
    return base + elapsed * rate;
  }

  function getActivePlaybackTimeSec() {
    if (state.snapshot && state.snapshot.media && state.snapshot.media.isYoutubeSync && ytSyncPlayer && ytSyncReady) {
      try {
        const t = Number(ytSyncPlayer.getCurrentTime?.());
        if (Number.isFinite(t) && t >= 0) return t;
      } catch {}
    }
    return currentAbsTime();
  }

  function getActivePlaybackPaused() {
    if (state.snapshot && state.snapshot.media && state.snapshot.media.isYoutubeSync && ytSyncPlayer && ytSyncReady) {
      try {
        const ps = ytSyncPlayer.getPlayerState?.();
        return ps !== 1 && ps !== 3;
      } catch {}
    }
    return Boolean(video.paused);
  }

  function getActiveSyncStateLabel(driftMs) {
    if (state.rebuffering || isBarrierLocked()) return "buffering";
    if (state.snapshot && state.snapshot.media && state.snapshot.media.isYoutubeSync && ytSyncPlayer && ytSyncReady) {
      try {
        const ps = ytSyncPlayer.getPlayerState?.();
        if (ps === 3) return "buffering";
        if (ps !== 1) return "paused";
      } catch {}
    } else if (video.paused) {
      return "paused";
    }
    return Math.abs(driftMs) <= 220 ? "synced" : "catching_up";
  }

  let clockCalibInFlight = false;
  async function calibrateServerClock(samplesCount) {
    const tok = state.snapshot && state.snapshot.token;
    if (!tok || state.sessionEnded || clockCalibInFlight) return;
    clockCalibInFlight = true;
    const count = Math.max(1, Number(samplesCount) || 3);
    try {
      let bestSample = null;
      for (let i = 0; i < count; i++) {
        if (state.sessionEnded) break;
        const t0 = performance.now();
        const wall0 = Date.now();
        const r = await fetch("/api/room/" + encodeURIComponent(tok) + "/clock", { cache: "no-store" });
        const t1 = performance.now();
        if (!r.ok) continue;
        const d = await r.json().catch(() => null);
        if (!d || typeof d.serverNowMs !== "number") continue;
        const rtt = Math.max(1, t1 - t0);
        const offset = d.serverNowMs - (wall0 + rtt / 2);
        if (!bestSample || rtt < bestSample.rtt) {
          bestSample = { rtt, offset, data: d };
        }
        if (i + 1 < count) await new Promise(res => setTimeout(res, 110));
      }
      if (bestSample) {
        state.lastClockCalibAtMs = Date.now();
        state.netRttMs = Math.round(bestSample.rtt);
        if (state.serverClockOffsetMs === null || bestSample.rtt <= state.serverClockBestRttMs * 1.25) {
          state.serverClockBestRttMs = Math.min(state.serverClockBestRttMs, bestSample.rtt);
          state.serverClockOffsetMs = state.serverClockOffsetMs === null
            ? bestSample.offset
            : (state.serverClockOffsetMs * 0.65 + bestSample.offset * 0.35);
        }
        if (!state.isHost && state.snapshot && bestSample.data) {
          state.snapshot.expectedTimeSec = Number(bestSample.data.expectedTimeSec || state.snapshot.expectedTimeSec || 0);
          state.snapshot.serverNowMs = Number(bestSample.data.serverNowMs || 0);
          state.snapshot.paused = Boolean(bestSample.data.paused);
          state.snapshot.playbackRate = Number(bestSample.data.playbackRate || 1);
          state.lastSnapReceivedAtMs = performance.now();
        }
      }
    } catch {} finally {
      clockCalibInFlight = false;
    }
  }

  // Idle auto-hide OSC + cursor
  let idleTimer = null;
  let lastMouseX = -1;
  let lastMouseY = -1;
  function revealOsc(ev) {
    if (ev && ev.type === "mousemove") {
      if (ev.clientX === lastMouseX && ev.clientY === lastMouseY) return;
      lastMouseX = ev.clientX;
      lastMouseY = ev.clientY;
    }
    stage.classList.remove("idle");
    if (idleTimer) clearTimeout(idleTimer);
    if (!video.paused && !state.activeMenu && !state.seeking && !state.syncModeActive) {
      idleTimer = setTimeout(() => {
        if (!video.paused && !state.activeMenu && !state.seeking && !state.syncModeActive) {
          stage.classList.add("idle");
        }
      }, 2600);
    }
  }
  stage.addEventListener("mousemove", revealOsc);
  stage.addEventListener("mousedown", revealOsc);
  video.addEventListener("playing", () => revealOsc());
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
  let syncIntervalId = null;
  let sseWatchIntervalId = null;
  let clockCalibIntervalId = null;

  function teardownPlayerConnections() {
    state.sessionEnded = true;
    state.serverSeeking = false;
    state.pendingSeekTarget = null;
    if (state.seekDebounceTimer) {
      clearTimeout(state.seekDebounceTimer);
      state.seekDebounceTimer = null;
    }
    if (state.seekAbortController) {
      try { state.seekAbortController.abort(); } catch {}
      state.seekAbortController = null;
    }
    if (syncIntervalId) { clearInterval(syncIntervalId); syncIntervalId = null; }
    if (sseWatchIntervalId) { clearInterval(sseWatchIntervalId); sseWatchIntervalId = null; }
    try { if (clockCalibIntervalId) { clearInterval(clockCalibIntervalId); clockCalibIntervalId = null; } } catch {}
    try { if (netHudTimer) { clearInterval(netHudTimer); netHudTimer = null; } } catch {}
    try { if (waitingTimer) { clearTimeout(waitingTimer); waitingTimer = null; } } catch {}
    try { if (stallRecoveryTimer) { clearInterval(stallRecoveryTimer); stallRecoveryTimer = null; } } catch {}
    try { if (embeddedSubRefreshTimer) { clearInterval(embeddedSubRefreshTimer); embeddedSubRefreshTimer = null; } } catch {}
    try { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } } catch {}
    try { if (statsTimer) { clearInterval(statsTimer); statsTimer = null; } } catch {}
    if (typeof clearSyncBarrierLocal === "function") {
      try { clearSyncBarrierLocal(); } catch {}
    }
    if (roomEs) {
      try { roomEs.close(); } catch {}
      roomEs = null;
    }
    if (state.p2pPeers && state.p2pPeers.size > 0) {
      state.p2pPeers.forEach(p => {
        try { if (p.dc) p.dc.close(); } catch {}
        try { if (p.pc) p.pc.close(); } catch {}
      });
      state.p2pPeers.clear();
    }
    if (state.p2pPendingReq && state.p2pPendingReq.size > 0) {
      state.p2pPendingReq.forEach(req => {
        try { clearTimeout(req.timer); } catch {}
        try { req.resolve(null); } catch {}
      });
      state.p2pPendingReq.clear();
    }
    if (state.p2pSegCache) {
      state.p2pSegCache.clear();
      state.p2pCacheBytes = 0;
    }
    clearFreezeFrame();
    if (typeof destroyYouTubeSyncPlayer === "function") {
      try { destroyYouTubeSyncPlayer(); } catch {}
    }
    if (state.hls) {
      try { state.hls.stopLoad(); } catch {}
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
  }

  window.addEventListener("pagehide", teardownPlayerConnections);
  window.addEventListener("beforeunload", teardownPlayerConnections);

  function isSeekInProgress() {
    return state.pendingSeekTarget !== null || state.serverSeeking || isBarrierLocked();
  }

  function showSessionEndedScreen(reason) {
    if (state.isHost || state.sessionEnded) return;
    teardownPlayerConnections();
    waitingCard.style.display = "none";
    stage.classList.remove("loading-active");
    if (centerTransport) centerTransport.classList.add("hidden");
    osPipStage?.classList.remove("os-pip-active");
    if (sessionEndedText) {
      sessionEndedText.textContent = reason || L().sessionEndedDefault;
    }
    if (sessionEndedOverlay) {
      sessionEndedOverlay.classList.add("open");
    }
    if (BOOT.embed && !state.isHost) {
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "ended" }, "*"); } catch {}
    }
  }

  function closeOrExitPlayer() {
    teardownPlayerConnections();
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.closeRoom === "function") {
      try { popoutBridge.closeRoom(); } catch {}
      return;
    }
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
    const isYtSession = Boolean(
      state.snapshot &&
      state.snapshot.media &&
      (state.snapshot.media.isYoutubeSync || state.snapshot.media.youtubeVideoId)
    );
    if (isYtSession && state.isHost) {
      teardownPlayerConnections();
      if (isPopoutWindow && popoutBridge && typeof popoutBridge.backToYouTube === "function") {
        try { popoutBridge.backToYouTube(); } catch {}
        return;
      }
      if (BOOT.embed) {
        try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "backToYouTube" }, "*"); } catch {}
        return;
      }
    }
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.dock === "function") {
      try { popoutBridge.dock(); } catch {}
      return;
    }
    closeOrExitPlayer();
  };

  function renderViewersFloat() {
    if (!viewersFloat) return;
    viewersFloat.innerHTML = "";
    const allowAll = Boolean(state.snapshot && state.snapshot.allowAllControl);
    const privIds = Array.isArray(state.snapshot && state.snapshot.privilegedViewerIds)
      ? state.snapshot.privilegedViewerIds
      : [];
    const list = (Array.isArray(state.viewerList) && state.viewerList.length > 0)
      ? state.viewerList
      : [{ viewerId: state.viewerId, name: state.viewerName, avatar: state.viewerAvatar, isHost: state.isHost }];
    for (const v of list) {
      const row = document.createElement("div");
      row.className = "viewer-float-row";

      const nm = document.createElement("span");
      nm.className = "viewer-float-name";
      nm.textContent = String((v && v.name) || L().guest);
      row.appendChild(nm);

      if (v && v.isHost) {
        const tag = document.createElement("span");
        tag.className = "viewer-float-tag";
        tag.textContent = L().host;
        row.appendChild(tag);
        if (v.syncState === "buffering") {
          const sb = document.createElement("span");
          sb.className = "viewer-sync-pill warn";
          sb.textContent = L().syncBadgeBuf;
          row.appendChild(sb);
        }
      } else if (v && v.viewerId) {
        const hasDrift = typeof v.driftMs === "number" && Number.isFinite(v.driftMs);
        if (v.syncState === "buffering" || hasDrift) {
          const sb = document.createElement("span");
          if (v.syncState === "buffering") {
            sb.className = "viewer-sync-pill warn";
            sb.textContent = L().syncBadgeBuf;
          } else if (v.syncState === "paused") {
            sb.className = "viewer-sync-pill ok";
            sb.textContent = L().syncBadgePaused;
          } else {
            const ms = Math.round(v.driftMs);
            const absMs = Math.abs(ms);
            if (absMs <= 250) {
              sb.className = "viewer-sync-pill ok";
              sb.textContent = L().syncBadgeOk;
            } else {
              const secTxt = (ms >= 0 ? "+" : "-") + (absMs / 1000).toFixed(1) + "s";
              sb.className = "viewer-sync-pill " + (absMs <= 950 ? "warn" : "lag");
              sb.textContent = secTxt;
            }
            sb.title = L().syncTooltip(ms, typeof v.rttMs === "number" ? v.rttMs : null);
          }
          row.appendChild(sb);
        }
        const hasIndiv = privIds.includes(v.viewerId);
        const hasCtrl = allowAll || hasIndiv || Boolean(v.canControl);
        if (state.isHost) {
          const permBtn = document.createElement("button");
          permBtn.type = "button";
          permBtn.className = "viewer-perm-btn" + (hasCtrl ? " granted" : "");
          permBtn.textContent = hasIndiv ? "Con control" : (allowAll ? "Todos" : "Sin control");
          permBtn.title = hasIndiv
            ? "Quitar permiso de control a este usuario"
            : "Dar permiso de control a este usuario";
          permBtn.onclick = async ev => {
            ev.stopPropagation();
            const nextAllow = !hasIndiv;
            if (state.snapshot) {
              const cur = Array.isArray(state.snapshot.privilegedViewerIds) ? state.snapshot.privilegedViewerIds.slice() : [];
              const idx = cur.indexOf(v.viewerId);
              if (nextAllow && idx === -1) cur.push(v.viewerId);
              if (!nextAllow && idx !== -1) cur.splice(idx, 1);
              state.snapshot.privilegedViewerIds = cur;
              renderViewersFloat();
            }
            await sendRoomAction("set_viewer_control", { targetViewerId: v.viewerId, allowControl: nextAllow });
            showOsd(
              nextAllow
                ? ("Control concedido a " + String(v.name || L().guest))
                : ("Control retirado a " + String(v.name || L().guest)),
              1500
            );
          };
          row.appendChild(permBtn);
        } else if (hasCtrl) {
          const tag = document.createElement("span");
          tag.className = "viewer-float-tag viewer-ctrl-tag";
          tag.textContent = "Control";
          row.appendChild(tag);
        }
      }

      if (v && v.avatar && String(v.avatar).startsWith("https://cdn.discordapp.com/")) {
        const img = document.createElement("img");
        img.className = "viewer-float-avatar";
        img.src = v.avatar;
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.onerror = () => {
          const fb = document.createElement("span");
          fb.className = "viewer-float-fallback";
          fb.textContent = String((v && v.name) || "?").charAt(0).toUpperCase() || "?";
          img.replaceWith(fb);
        };
        row.appendChild(img);
      } else {
        const fb = document.createElement("span");
        fb.className = "viewer-float-fallback";
        fb.textContent = String((v && v.name) || "?").charAt(0).toUpperCase() || "?";
        row.appendChild(fb);
      }
      viewersFloat.appendChild(row);
    }

    if (!BOOT.embed && !isPopoutWindow) {
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "viewer-float-edit";
      editBtn.textContent = L().changeName;
      editBtn.onclick = async ev => {
        ev.stopPropagation();
        const nextName = window.prompt(L().changeNamePrompt, state.viewerName || L().guest);
        if (!nextName || !nextName.trim()) return;
        const clean = nextName.trim().slice(0, 42);
        state.viewerName = clean;
        try { localStorage.setItem("cc_viewer_name", clean); } catch {}
        const tok = state.snapshot && state.snapshot.token;
        if (tok) {
          try {
            await fetch("/api/room/" + encodeURIComponent(tok) + "/action", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "set_profile", viewerId: state.viewerId, name: clean })
            });
          } catch {}
        }
        renderViewersFloat();
      };
      viewersFloat.appendChild(editBtn);
    }
  }

  function showViewersFloat() {
    if (!viewersFloat) return;
    if (viewersFloatHideTimer) { clearTimeout(viewersFloatHideTimer); viewersFloatHideTimer = null; }
    renderViewersFloat();
    viewersFloat.classList.add("open");
  }

  function hideViewersFloatDelayed() {
    if (viewersFloatPinned || !viewersFloat) return;
    if (viewersFloatHideTimer) clearTimeout(viewersFloatHideTimer);
    viewersFloatHideTimer = setTimeout(() => {
      viewersFloatHideTimer = null;
      if (!viewersFloatPinned) viewersFloat.classList.remove("open");
    }, 220);
  }

  if (viewerCountBtn) {
    viewerCountBtn.addEventListener("mouseenter", () => showViewersFloat());
    viewerCountBtn.addEventListener("mouseleave", () => hideViewersFloatDelayed());
    viewerCountBtn.onclick = e => {
      e.stopPropagation();
      viewersFloatPinned = !viewersFloatPinned;
      if (viewersFloat) viewersFloat.classList.toggle("pinned", viewersFloatPinned);
      if (viewersFloatPinned) {
        showViewersFloat();
      } else {
        viewersFloat?.classList.remove("open", "pinned");
      }
    };
  }
  if (viewersFloat) {
    viewersFloat.addEventListener("mouseenter", () => {
      if (viewersFloatHideTimer) { clearTimeout(viewersFloatHideTimer); viewersFloatHideTimer = null; }
    });
    viewersFloat.addEventListener("mouseleave", () => hideViewersFloatDelayed());
  }
  if (BOOT.embed && returnCallBtn) {
    returnCallBtn.onclick = e => {
      e.stopPropagation();
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "returnToCall" }, "*"); } catch {}
    };
  }
  if (BOOT.embed || state.isHost) {
    closeRoomBtn.style.display = "inline-flex";
    closeRoomBtn.onclick = e => {
      e.stopPropagation();
      closeOrExitPlayer();
    };
  }
  let lockToggleBusy = false;
  if (lockCtrlBtn) {
    lockCtrlBtn.style.display = "inline-flex";
    lockCtrlBtn.addEventListener("pointerdown", e => { e.stopPropagation(); }, true);
    if (state.isHost) {
      lockCtrlBtn.onclick = async e => {
        e.stopPropagation();
        e.preventDefault();
        if (lockToggleBusy) return;
        lockToggleBusy = true;
        try {
          const next = !(state.snapshot && state.snapshot.allowAllControl);
          if (state.snapshot) state.snapshot.allowAllControl = next;
          updateHostLockUI(false);
          if (viewersFloat && viewersFloat.classList.contains("open")) renderViewersFloat();
          showOsd(next ? L().osdAllCanControl : L().osdOnlyYouControl, 1500);
          await sendRoomAction("toggle_control", { allowAllControl: next });
        } finally {
          lockToggleBusy = false;
        }
      };
    } else {
      lockCtrlBtn.classList.add("viewer-lock-badge");
      lockCtrlBtn.onclick = e => {
        e.stopPropagation();
        const ctrlOk = canControl();
        const allowedAll = Boolean(state.snapshot && state.snapshot.allowAllControl);
        showOsd(
          ctrlOk
            ? (allowedAll ? L().osdHostUnlocked : "Tienes permiso del host para controlar el vídeo")
            : L().osdHostLocked,
          1800
        );
      };
    }
  }

  function updateHostLockUI(notifyGuest) {
    const allowedAll = Boolean(state.snapshot && state.snapshot.allowAllControl);
    const ctrlOk = canControl();
    const loadingNow = waitingCard.style.display === "flex" || stage.classList.contains("loading-active");
    const jumping = isSeekInProgress() || isBarrierLocked() || loadingNow;
    seekWrap.classList.toggle("locked", !ctrlOk || loadingNow || isBarrierLocked());
    if (centerPlay) centerPlay.classList.toggle("locked-ctrl", !ctrlOk || jumping);
    syncPlayBtn.classList.toggle("locked-ctrl", !ctrlOk || jumping);
    rwBtn.classList.toggle("locked-ctrl", !ctrlOk || jumping);
    fwBtn.classList.toggle("locked-ctrl", !ctrlOk || jumping);
    if (viewerCountText) {
      viewerCountText.textContent = String(Math.max(1, Number((state.snapshot && state.snapshot.viewers) || 1)));
    }
    if (notifyGuest && !state.isHost && state.lastCanControl !== undefined && ctrlOk !== state.lastCanControl) {
      showOsd(
        ctrlOk
          ? (allowedAll ? L().osdHostUnlocked : "El host te ha dado control del vídeo")
          : L().osdHostLocked,
        2000
      );
    }
    state.lastAllowedAllCtrl = allowedAll;
    state.lastCanControl = ctrlOk;

    if (lockCtrlBtn) {
      const showUnlocked = state.isHost ? allowedAll : ctrlOk;
      lockCtrlBtn.classList.toggle("unlocked", showUnlocked);
      const lockSvg = showUnlocked
        ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#86efac" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>'
        : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
      if (state.isHost) {
        lockCtrlBtn.innerHTML = lockSvg;
        lockCtrlBtn.title = allowedAll ? L().lockAllTitle : L().lockHostOnlyTitle;
      } else {
        const lbl = ctrlOk ? (allowedAll ? "Desbloqueado" : "Con control") : "Bloqueado";
        lockCtrlBtn.innerHTML = lockSvg + '<span class="viewer-lock-text">' + lbl + '</span>';
        lockCtrlBtn.title = ctrlOk
          ? (allowedAll ? L().osdHostUnlocked : "Tienes permiso del host para controlar el vídeo")
          : L().osdHostLocked;
      }
    }
  }

  // Volume UI
  function syncVolumeUI() {
    const muted = video.muted || video.volume <= 0.001;
    const pct = muted ? 0 : Math.round(video.volume * 100);
    volSlider.value = String(muted ? 0 : video.volume);
    volSlider.style.setProperty("--vol-pct", pct + "%");
    if (volPct) volPct.textContent = pct + "%";
    if (muted) {
      muteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63Zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71ZM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3ZM12 4 9.91 6.09 12 8.18V4Z"/></svg>';
    } else if (pct < 48) {
      muteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M7 9v6h4l5 5V4l-5 5H7Zm9.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02Z"/></svg>';
    } else {
      muteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3Zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02ZM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77Z"/></svg>';
    }
  }
  syncVolumeUI();

  function activateFirstClickVolume50() {
    if (state.firstClickVolDone) return false;
    state.firstClickVolDone = true;
    if (!video.muted && video.volume > 0.05) return false;
    const targetVol = desiredVolume > 0.01 ? desiredVolume : 0.5;
    desiredVolume = targetVol;
    video.volume = targetVol;
    video.muted = false;
    syncVolumeUI();
    showOsd(L().osdVolume(Math.round(targetVol * 100)), 1000);
    return true;
  }

  stage.addEventListener("pointerdown", e => {
    if (state.firstClickVolDone) return;
    const t = e.target;
    if (t && t.closest && t.closest(".vol-slider, #muteBtn, #topBackBtn, #closeRoomBtn, #viewerCountBtn, #lockCtrlBtn, #returnCallBtn, #pipBtn, #fsBtn")) {
      return;
    }
    if (video.muted && desiredVolume > 0.01) {
      activateFirstClickVolume50();
    }
  }, true);

  muteBtn.onclick = e => {
    e.stopPropagation();
    if (!state.firstClickVolDone && video.muted && desiredVolume > 0.01) {
      activateFirstClickVolume50();
      return;
    }
    state.firstClickVolDone = true;
    video.muted = !video.muted;
    if (!video.muted && video.volume <= 0.01) {
      desiredVolume = desiredVolume > 0.01 ? desiredVolume : 0.5;
      video.volume = desiredVolume;
      persistVolume(desiredVolume);
    }
    syncVolumeUI();
    showOsd(video.muted ? L().osdMuted : L().osdVolume(Math.round(video.volume * 100)), 900);
  };

  volSlider.oninput = () => {
    state.firstClickVolDone = true;
    const v = Number(volSlider.value);
    desiredVolume = v;
    video.muted = v <= 0.001;
    video.volume = v;
    persistVolume(v);
    syncVolumeUI();
  };

  // Playback State UI
  function syncPlayStateUI() {
    const paused = video.paused;
    const loadingNow = waitingCard.style.display === "flex" || stage.classList.contains("loading-active");
    const jumping = isSeekInProgress() || isBarrierLocked() || loadingNow;
    syncIconPlay.style.display = paused ? "block" : "none";
    syncIconPause.style.display = paused ? "none" : "block";
    if (centerIconPlay) centerIconPlay.style.display = paused ? "block" : "none";
    if (centerIconPause) centerIconPause.style.display = paused ? "none" : "block";
    if (centerTransport) {
      centerTransport.classList.toggle("hidden", loadingNow || isBarrierLocked() || state.sessionEnded);
    }
    if (centerPlay) centerPlay.classList.toggle("locked-ctrl", !canControl() || jumping);
    syncPlayBtn.classList.toggle("locked-ctrl", !canControl() || jumping);
    seekWrap.classList.toggle("locked", !canControl() || loadingNow || isBarrierLocked());
    rwBtn.classList.toggle("locked-ctrl", !canControl() || jumping);
    fwBtn.classList.toggle("locked-ctrl", !canControl() || jumping);
    if (paused && !loadingNow) stage.classList.remove("idle");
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
    updateNextEpisodePrompt(abs, dur);
  }

  function updateNextEpisodePrompt(absOverride, durOverride) {
    if (!nextEpCard || !nextEpBtn) return;
    const snap = state.snapshot;
    const media = snap && snap.media;
    const nextEp = media && media.nextEpisode;
    const curMediaId = (media && media.id) || "";
    if (!state.isHost || state.sessionEnded || !nextEp || !curMediaId || state.nextEpDismissedId === curMediaId) {
      nextEpCard.classList.remove("visible");
      return;
    }
    const dur = durOverride !== undefined ? durOverride : getTotalDuration();
    const abs = absOverride !== undefined ? absOverride : currentAbsTime();
    const edSec = snap && snap.hls && Number(snap.hls.endingStartSec);
    let triggerSec = null;
    if (Number.isFinite(edSec) && edSec > 0) {
      triggerSec = edSec;
    } else if (dur > 60) {
      triggerSec = dur - 30;
    }
    const nearEnded = Boolean(video.ended && isNearRealEof(video.currentTime || 0, 0));
    const shouldShow = Boolean(
      !isBarrierLocked() &&
      waitingCard.style.display !== "flex" &&
      ((triggerSec !== null && abs >= triggerSec) || nearEnded)
    );
    if (shouldShow) {
      const epText = nextEp.title ? (nextEp.label + " · " + nextEp.title) : nextEp.label;
      if (nextEpKicker) nextEpKicker.textContent = state.nextEpLoading ? L().nextEpLoading : L().nextEpKicker;
      if (nextEpLabel) nextEpLabel.textContent = epText;
      nextEpBtn.disabled = state.nextEpLoading;
      nextEpCard.classList.add("visible");
    } else if (!state.nextEpLoading) {
      nextEpCard.classList.remove("visible");
    }
  }

  async function triggerNextEpisodeAction() {
    if (!state.isHost || state.nextEpLoading || state.sessionEnded) return;
    const snap = state.snapshot;
    const tok = snap && snap.token;
    const nextEp = snap && snap.media && snap.media.nextEpisode;
    if (!tok || !nextEp) return;

    state.nextEpLoading = true;
    if (nextEpBtn) nextEpBtn.disabled = true;
    if (nextEpKicker) nextEpKicker.textContent = L().nextEpLoading;

    try {
      const headers = { "Content-Type": "application/json" };
      if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
      const resp = await fetch("/api/room/" + encodeURIComponent(tok) + "/action", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "next_episode", hostSecret: state.hostSecret })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !data.ok) {
        if (nextEp.stremioUrl && BOOT.embed) {
          showOsd(L().nextEpOpeningStremio, 2000);
          try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "openStremioNext", url: nextEp.stremioUrl }, "*"); } catch {}
        } else {
          showOsd((data && data.error) || L().nextEpErr, 2400);
        }
        return;
      }
      if (data.mode === "open_stremio") {
        const targetUrl = data.stremioUrl || nextEp.stremioUrl || "https://web.stremio.com/";
        showOsd(L().nextEpOpeningStremio, 2200);
        if (BOOT.embed) {
          try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "openStremioNext", url: targetUrl }, "*"); } catch {}
        } else {
          try { window.open(targetUrl, "_blank"); } catch {}
        }
        nextEpCard?.classList.remove("visible");
        return;
      }
      if (data.snapshot && data.snapshot.token) {
        nextEpCard?.classList.remove("visible");
        applySyncedSnapshot(data.snapshot, true);
      }
    } catch {
      if (nextEp.stremioUrl && BOOT.embed) {
        showOsd(L().nextEpOpeningStremio, 2000);
        try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "openStremioNext", url: nextEp.stremioUrl }, "*"); } catch {}
      } else {
        showOsd(L().nextEpErr, 2400);
      }
    } finally {
      state.nextEpLoading = false;
      if (nextEpBtn) nextEpBtn.disabled = false;
      if (nextEpKicker) nextEpKicker.textContent = L().nextEpKicker;
    }
  }

  if (nextEpBtn) {
    nextEpBtn.onclick = e => {
      e.stopPropagation();
      void triggerNextEpisodeAction();
    };
  }
  if (nextEpDismiss) {
    nextEpDismiss.onclick = e => {
      e.stopPropagation();
      const curId = (state.snapshot && state.snapshot.media && state.snapshot.media.id) || "";
      state.nextEpDismissedId = curId;
      nextEpCard?.classList.remove("visible");
    };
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
      const fetchOpts = {
        method: "POST",
        headers,
        body: JSON.stringify(Object.assign({ action, viewerId: state.viewerId }, payload || {}))
      };
      if (opts && opts.signal) fetchOpts.signal = opts.signal;
      const resp = await fetch("/api/room/" + encodeURIComponent(token) + "/action", fetchOpts);
      if (!resp.ok) return null;
      const data = await resp.json().catch(() => null);
      // Ignore superseded seek responses so old slow seeks never override newer ones
      if (seekSeq !== null && seekSeq !== state.seekRequestSeq) return null;
      const nextSnap = (data && data.token) ? data : (data && data.snapshot ? data.snapshot : null);
      if (action === "seek") {
        // Clear pendingSeekTarget BEFORE applySyncedSnapshot so in-buffer seeks (same epoch)
        // never hit the pendingSeekTarget early-return inside syncVideoToSnapshot(true)!
        state.pendingSeekTarget = null;
      }
      if (nextSnap) {
        applySyncedSnapshot(nextSnap, action === "seek");
      }
      return data;
    } catch {
      return null;
    }
  }

  async function togglePlayAction() {
    if (state.sessionEnded) return;
    if (isSeekInProgress() || waitingCard.style.display === "flex" || stage.classList.contains("loading-active")) {
      showOsd(L().osdSeekingWait, 1000);
      return;
    }
    if (!canControl()) {
      showOsd(L().osdHostControlled, 1400);
      return;
    }
    if (video.paused) {
      await video.play().catch(() => {});
      void sendRoomAction("play", { timeSec: currentAbsTime() });
      showOsd(L().osdPlaying, 800);
    } else {
      video.pause();
      void sendRoomAction("pause", { timeSec: currentAbsTime() });
      showOsd(L().osdPaused, 800);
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

  function seekToAbs(targetSec, _immediate) {
    if (!canControl()) {
      showOsd(L().osdHostControlled, 1400);
      return;
    }
    const dur = getTotalDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur - 0.5, targetSec) : targetSec);
    state.pendingSeekTarget = clamped;
    state.hostSuppressSyncUntil = Date.now() + 15000;
    updateProgressUI(clamped);
    renderCurrentSubtitle();
    showOsd(L().osdSeekingTo(fmtTime(clamped)), 900);

    // Coalesce rapid minute clicks / +/-10s taps: cancel prior debounce & abort superseded in-flight fetch
    if (state.seekDebounceTimer) {
      clearTimeout(state.seekDebounceTimer);
      state.seekDebounceTimer = null;
    }
    if (state.seekAbortController) {
      try { state.seekAbortController.abort(); } catch {}
      state.seekAbortController = null;
    }
    // Bump seq immediately so any earlier in-flight response is ignored
    const queuedSeq = ++state.seekRequestSeq;

    const dispatchSeek = async () => {
      if (queuedSeq !== state.seekRequestSeq || state.sessionEnded) return;
      const sendTarget = state.pendingSeekTarget !== null ? state.pendingSeekTarget : clamped;
      state.serverSeeking = true;
      state.hostSuppressSyncUntil = Date.now() + 15000;
      try { video.pause(); } catch {}
      clearP2pSegmentCache();
      showWaitingOverlay("Saltando a " + fmtTime(sendTarget) + " · preparando...", 14, true);
      updateHostLockUI(false);

      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      state.seekAbortController = ctrl;
      const res = await sendRoomAction("seek", { timeSec: sendTarget }, { seekSeq: queuedSeq, signal: ctrl ? ctrl.signal : undefined });
      if (queuedSeq !== state.seekRequestSeq) return;
      state.seekAbortController = null;
      state.pendingSeekTarget = null;
      if (!res) {
        state.serverSeeking = false;
        clearSyncBarrierLocal();
        clearWaitingCard(true);
        showOsd(L().osdSeekTimeout, 3200);
        void syncStateFromServer(false);
      } else if (!res.syncBarrier && !(res.snapshot && res.snapshot.syncBarrier)) {
        state.serverSeeking = false;
        const curSnap = state.snapshot;
        const curEp = Number((curSnap && curSnap.hls && curSnap.hls.epoch) || 0);
        if (curSnap && curEp > 0 && state.epochLoaded === curEp) {
          syncVideoToSnapshot(true);
          if (waitingCard.style.display === "flex" && !isBarrierLocked()) {
            const aheadNow = getBufferedAheadAt(video.currentTime || 0);
            if ((curSnap.paused && video.readyState >= 2) || (!video.paused && video.readyState >= 3 && aheadNow >= 1.2)) {
              clearWaitingCard(false);
            } else {
              startStallRecovery();
            }
          }
        } else if (waitingCard.style.display === "flex" && !isBarrierLocked()) {
          startStallRecovery();
        }
      }
      state.hostSuppressSyncUntil = Date.now() + 1800;
      updateHostLockUI(false);
      syncPlayStateUI();
    };

    // Always coalesce rapid clicks for 350ms so clicking multiple minutes rapidly NEVER triggers wasted FFmpeg/Stremio loads
    state.seekDebounceTimer = setTimeout(() => {
      state.seekDebounceTimer = null;
      void dispatchSeek();
    }, 350);
  }

  centerPlay.onclick = e => {
    e.stopPropagation();
    if (state.sessionEnded) return;
    if (isSeekInProgress() || waitingCard.style.display === "flex" || stage.classList.contains("loading-active")) {
      showOsd(L().osdSeekingWait, 1000);
      return;
    }
    if (video.muted) {
      activateFirstClickVolume50();
    }
    if (canControl()) {
      void togglePlayAction();
    } else {
      void video.play().catch(() => {});
    }
  };
  stage.addEventListener("click", e => {
    if (Date.now() < state.suppressClickUntilMs) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (document.body.classList.contains("compact-tile") && !state.sessionEnded) {
      e.preventDefault();
      e.stopPropagation();
      if (singleClickExpandTimer) {
        clearTimeout(singleClickExpandTimer);
        singleClickExpandTimer = null;
      }
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "focusTile" }, "*"); } catch {}
    }
  }, true);

  let singleClickExpandTimer = null;
  video.onclick = e => {
    if (state.suppressNextVideoClick || Date.now() < state.suppressClickUntilMs) {
      state.suppressNextVideoClick = false;
      return;
    }
    if (state.activeMenu) {
      closePopover();
      return;
    }
    if (state.syncModeActive || state.sessionEnded || stage.classList.contains("loading-active")) return;

    const isTouchTap = (e.pointerType === "touch") || (Date.now() - state.lastTouchAt < 750);
    if (video.muted && !state.firstClickVolDone) {
      activateFirstClickVolume50();
    } else if (!state.firstClickVolDone) {
      state.firstClickVolDone = true;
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

    // Inside PiP (including external PiP window): clicking anywhere on the video toggles Play/Pause cleanly
    // (drag gestures never reach here because suppressClickUntilMs blocks post-drag clicks).
    if (state.inPip || isPopoutWindow) {
      if (singleClickExpandTimer) clearTimeout(singleClickExpandTimer);
      singleClickExpandTimer = setTimeout(() => {
        singleClickExpandTimer = null;
        if (Date.now() < state.suppressClickUntilMs) return;
        if (isSeekInProgress()) {
          showOsd(L().osdSeekingWait, 1000);
          return;
        }
        if (canControl()) {
          void togglePlayAction();
        } else if (video.paused) {
          void video.play().catch(() => {});
        } else {
          video.pause();
        }
      }, 190);
      return;
    }

    // Outside PiP inside Discord: Play/Pause is strictly via its button (or Spacebar).
    // Clicking the video surface expands/restores Focus/Theater size smoothly ONLY when there are other participants in the call.
    // When alone in the call, our substituted tile already fills the stage -> just reveal controls cleanly (no decoupling!).
    if (BOOT.embed && !getFsElement() && !state.hostSoloInCall) {
      if (singleClickExpandTimer) clearTimeout(singleClickExpandTimer);
      singleClickExpandTimer = setTimeout(() => {
        singleClickExpandTimer = null;
        try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "toggleMaximize" }, "*"); } catch {}
      }, 190);
    } else {
      revealOsc();
    }
  };
  video.ondblclick = e => {
    e.stopPropagation();
    if (document.body.classList.contains("compact-tile")) return;
    if (singleClickExpandTimer) {
      clearTimeout(singleClickExpandTimer);
      singleClickExpandTimer = null;
    }
    fsBtn.click();
  };
  rwBtn.onclick = e => {
    e.stopPropagation();
    if (!canControl()) { showOsd(L().osdHostControlled, 1400); return; }
    const base = state.pendingSeekTarget !== null ? state.pendingSeekTarget : currentAbsTime();
    seekToAbs(base - 10, false);
    showOsd("-10s", 800);
  };
  fwBtn.onclick = e => {
    e.stopPropagation();
    if (!canControl()) { showOsd(L().osdHostControlled, 1400); return; }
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
    if (!canControl()) { showOsd(L().osdHostControlled, 1400); return; }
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
    const m = String(str || "").trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
    if (!m) return NaN;
    const h = m[1] ? Number(m[1]) : 0;
    const min = Number(m[2]);
    const sec = Number(m[3]);
    const ms = m[4] ? Number(m[4].padEnd(3, "0")) : 0;
    return h * 3600 + min * 60 + sec + ms / 1000;
  }

  function formatAssTimeToVtt(ts) {
    const m = String(ts || "").trim().match(/^(\d+):(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
    if (!m) return null;
    const hh = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const ss = m[3].padStart(2, "0");
    const cs = (m[4] || "0").padEnd(2, "0").slice(0, 2);
    return hh + ":" + mm + ":" + ss + "." + cs + "0";
  }

  function convertAssToVtt(text) {
    const lines = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    let out = "WEBVTT\n\n";
    let formatCols = ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
    let inEvents = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (/^\[events\]/i.test(line)) { inEvents = true; continue; }
      if (/^\[.+\]/.test(line)) { inEvents = false; continue; }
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
          .replace(/\{[^}]*\}/g, "")
          .replace(/\\N/gi, "\n")
          .replace(/\\n/g, "\n")
          .replace(/\\h/gi, " ")
          .trim();
        if (sVtt && eVtt && txt) {
          out += sVtt + " --> " + eVtt + "\n" + txt + "\n\n";
        }
      }
    }
    return out;
  }

  function convertRawSubToVtt(raw) {
    const clean = String(raw || "").replace(/^\uFEFF/, "");
    if (/^\s*WEBVTT/i.test(clean)) {
      return clean.replace(/\r\n/g, "\n");
    }
    if (/\[Script Info\]|^Dialogue:/im.test(clean)) {
      return convertAssToVtt(clean);
    }
    // SRT -> WebVTT
    const blocks = clean.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split(/\n{2,}/);
    const out = ["WEBVTT", ""];
    for (const block of blocks) {
      const lines = block.split("\n");
      const timingIdx = lines.findIndex(l => l.includes("-->"));
      if (timingIdx < 0) continue;
      const timing = lines[timingIdx].replace(/,(\d{3})/g, ".$1").trim();
      const text = lines.slice(timingIdx + 1).join("\n").trim();
      if (timing && text) out.push(timing, text, "");
    }
    return out.join("\n");
  }

  function sanitizeCueLine(raw) {
    return String(raw || "")
      .replace(/<\/?c[^>]*>/gi, "")
      .replace(/\{\\[^}]*\}/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/&lt;(\/?(?:b|i|u))&gt;/gi, "<$1>");
  }

  function parseVttCues(vttText) {
    const blocks = String(vttText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split(/\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split("\n").filter(Boolean);
      const ti = lines.findIndex(l => l.includes("-->"));
      if (ti < 0) continue;
      const arrow = lines[ti].indexOf("-->");
      const start = parseTimestampSec(lines[ti].slice(0, arrow).trim());
      const endPart = lines[ti].slice(arrow + 3).trim().split(/\s+/)[0];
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
      showOsd(L().osdSubOffset((state.subOffsetSec >= 0 ? "+" : "") + state.subOffsetSec.toFixed(1) + "s"), 1100);
    }
  }

  function enterSyncMode() {
    if (state.activeSubId === "off") {
      showOsd(L().osdEnableSubFirst, 1500);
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
    showOsd(L().osdSubOffsetReset, 900);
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
    [/^(spa|spn|spl|es|es-|esp|castellano|español|spanish|latino|lat$)/i, "Español"],
    [/^(eng|en|en-|english|ingl[eé]s)/i, "English"],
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
    const rawLabel = String(track.label || "").trim();
    for (const [re, name] of LANG_MAP) {
      if (re.test(rawCode) || re.test(rawName)) return name;
    }
    if (rawLabel) {
      const parts = rawLabel.split(/[\s·•/()\[\],_-]+/).filter(Boolean);
      for (const part of parts) {
        for (const [re, name] of LANG_MAP) {
          if (re.test(part)) return name;
        }
      }
    }
    return rawName ? rawName.charAt(0).toUpperCase() + rawName.slice(1) : (rawCode ? rawCode.toUpperCase() : "Otros");
  }

  function getLanguagePriorityRank(canonLang) {
    const p1 = state.subPriority1 || "Español";
    const p2 = state.subPriority2 || "English";
    if (p1 !== "none" && canonLang === p1) return 0;
    if (p2 !== "none" && p2 !== p1 && canonLang === p2) return 1;
    if (canonLang === "Subida local") return 2;
    return 99;
  }

  function pickBestTrackInLanguage(tracks, canonLang) {
    const matches = tracks.filter(t => canonicalSubLanguage(t) === canonLang);
    if (!matches.length) return null;
    const score = t => {
      const originScore = t.origin === "local" ? 0 : (t.origin === "embedded" ? 1 : 2);
      const lbl = String(t.label || "");
      const isForced = /\b(forced|forzados?|signs?|songs?)\b/i.test(lbl) ? 10 : 0;
      const defaultBonus = t.isDefault ? 0 : 1;
      return originScore * 20 + isForced + defaultBonus;
    };
    return [...matches].sort((a, b) => score(a) - score(b))[0];
  }

  function resolvePreferredSubtitleTrack(allowFallback) {
    const tracks = getMergedSubtitleTracks();
    if (!tracks.length) return null;
    const mode = state.subDefaultLang || "off";
    const p1 = state.subPriority1 || "Español";
    const p2 = state.subPriority2 || "English";

    if (mode === "container") {
      return tracks.find(t => t.isDefault) || (allowFallback ? tracks[0] : null);
    }
    if (mode === "priority") {
      if (p1 !== "none") {
        const hit1 = pickBestTrackInLanguage(tracks, p1);
        if (hit1) return hit1;
      }
      if (p2 !== "none") {
        const hit2 = pickBestTrackInLanguage(tracks, p2);
        if (hit2) return hit2;
      }
      return allowFallback ? (tracks.find(t => t.isDefault) || tracks[0]) : null;
    }
    if (mode && mode !== "off") {
      const exact = pickBestTrackInLanguage(tracks, mode);
      if (exact) return exact;
      return allowFallback ? (tracks.find(t => t.isDefault) || tracks[0]) : null;
    }
    if (allowFallback) {
      if (p1 !== "none") {
        const hit1 = pickBestTrackInLanguage(tracks, p1);
        if (hit1) return hit1;
      }
      if (p2 !== "none") {
        const hit2 = pickBestTrackInLanguage(tracks, p2);
        if (hit2) return hit2;
      }
      return tracks.find(t => t.isDefault) || tracks[0];
    }
    return null;
  }

  function hasPriority1VoiceAudio() {
    const p1 = state.subPriority1 || "Español";
    if (!p1 || p1 === "none") return false;
    const audioTracks = (state.snapshot && state.snapshot.hls && Array.isArray(state.snapshot.hls.audioTracks))
      ? state.snapshot.hls.audioTracks
      : [];
    if (!audioTracks.length) return false;
    return audioTracks.some(t => canonicalSubLanguage(t) === p1);
  }

  function tryAutoSelectDefaultSubtitle() {
    if (state.sessionEnded || state.userTouchedSub || state.activeSubId !== "off") return;
    if (!state.subDefaultLang || state.subDefaultLang === "off") return;
    if (state.subDisableOnP1Audio) {
      const hasAudioMeta = Boolean(state.snapshot && state.snapshot.hls && Array.isArray(state.snapshot.hls.audioTracks));
      if (!hasAudioMeta) return;
      if (hasPriority1VoiceAudio()) return;
    }
    const match = resolvePreferredSubtitleTrack(false);
    if (match) {
      void selectSubtitleTrack(match, false);
    }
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

  let embeddedSubRefreshTimer = null;
  async function refreshActiveEmbeddedSubtitle() {
    if (state.sessionEnded || state.activeEmbeddedSubIndex === null) return;
    const token = state.snapshot && state.snapshot.token;
    if (!token) return;
    const idx = state.activeEmbeddedSubIndex;
    const ep = Number((state.snapshot && state.snapshot.hls && state.snapshot.hls.epoch) || 0);
    try {
      const r = await fetch("/subs/" + encodeURIComponent(token) + "/emb/" + idx + ".vtt?e=" + ep, { cache: "no-store" });
      if (!r.ok) return;
      if (state.activeEmbeddedSubIndex !== idx) return;
      const rawText = await r.text();
      if (!rawText) return;
      const vtt = convertRawSubToVtt(rawText);
      const parsed = parseVttCues(vtt);
      if (parsed.length > 0 && parsed.length !== state.subCues.length) {
        state.subCues = parsed;
        renderCurrentSubtitle();
      }
    } catch {}
  }

  function startEmbeddedSubRefreshLoop() {
    if (embeddedSubRefreshTimer) { clearInterval(embeddedSubRefreshTimer); embeddedSubRefreshTimer = null; }
    if (state.activeEmbeddedSubIndex === null) return;
    embeddedSubRefreshTimer = setInterval(() => {
      if (state.sessionEnded || state.activeEmbeddedSubIndex === null) {
        clearInterval(embeddedSubRefreshTimer);
        embeddedSubRefreshTimer = null;
        return;
      }
      void refreshActiveEmbeddedSubtitle();
    }, 6000);
  }

  async function selectSubtitleTrack(track, isManual) {
    if (isManual !== false) state.userTouchedSub = true;
    if (!track || track === "off") {
      state.activeSubId = "off";
      state.activeEmbeddedSubIndex = null;
      if (embeddedSubRefreshTimer) { clearInterval(embeddedSubRefreshTimer); embeddedSubRefreshTimer = null; }
      state.subCues = [];
      renderCurrentSubtitle();
      subBtn.classList.remove("accent");
      showOsd(L().osdSubOff, 1100);
      return;
    }

    state.activeSubId = track.id;
    state.selectedSubLang = canonicalSubLanguage(track);
    state.activeEmbeddedSubIndex = (track.origin === "embedded" && typeof track.index === "number") ? track.index : null;
    if (embeddedSubRefreshTimer) { clearInterval(embeddedSubRefreshTimer); embeddedSubRefreshTimer = null; }
    subBtn.classList.add("accent");
    showOsd(L().osdSubLoading, 1200);

    try {
      if (track.localVtt) {
        state.subCues = parseVttCues(track.localVtt);
        renderCurrentSubtitle();
        showOsd(L().osdSubLabel(track.label || state.selectedSubLang), 1300);
        return;
      }

      const token = state.snapshot && state.snapshot.token;
      const ep = Number((state.snapshot && state.snapshot.hls && state.snapshot.hls.epoch) || 0);
      const proxyUrl = track.origin === "embedded"
        ? "/subs/" + encodeURIComponent(token) + "/emb/" + track.index + ".vtt?e=" + ep
        : (track.url || (track.id ? "/subs/" + encodeURIComponent(token) + "/ext/" + encodeURIComponent(track.id) + ".vtt" : null));

      let rawText = null;
      if (proxyUrl) {
        try {
          const r = await fetch(proxyUrl, track.origin === "embedded" ? { cache: "no-store" } : undefined);
          if (r.ok) rawText = await r.text();
        } catch {}
      }
      if (!rawText && track.directUrl) {
        const r = await fetch(track.directUrl);
        if (r.ok) rawText = await r.text();
      }
      if (!rawText) {
        showOsd(L().osdSubLoadFail, 1800);
        return;
      }
      const vtt = convertRawSubToVtt(rawText);
      state.subCues = parseVttCues(vtt);
      renderCurrentSubtitle();
      if (state.activeEmbeddedSubIndex !== null) {
        startEmbeddedSubRefreshLoop();
      }
      const suffix = state.subCues.length > 0 ? (" (" + state.subCues.length + ")") : (state.activeEmbeddedSubIndex !== null ? L().osdSubLive : "");
      showOsd(L().osdSubLabel((track.label || state.selectedSubLang) + suffix), 1400);
    } catch {
      showOsd(L().osdSubLoadErr, 1800);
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
        const canon = canonicalSubLanguage({ language: l, languageName: l });
        const pri = getLanguagePriorityRank(canon);
        if (pri <= 1) return pri;
        if (/^(spa|spn|spl|es|esp|lat|es-|eng|en|en-|cat|ca|por|pt|pob|fre|fra|fr|ger|deu|de|ita|it)/i.test(l)) return 2;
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
      tryAutoSelectDefaultSubtitle();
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
        showOsd(L().osdSubInvalidFile, 1800);
        return;
      }
      state.localSubCounter += 1;
      const track = {
        id: "local_" + state.localSubCounter,
        label: file.name.replace(/\.(srt|vtt|ass|ssa)$/i, ""),
        language: "local",
        languageName: L().subLocalLangName,
        origin: "local",
        localVtt: vtt
      };
      state.localSubs.unshift(track);
      await selectSubtitleTrack(track);
      showOsd(L().osdSubLocalLoaded(cues.length), 1800);
    } catch {
      showOsd(L().osdSubReadErr, 1800);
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
    if (f && /\.(srt|vtt|ass|ssa)$/i.test(f.name || "")) {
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

      // Sort configured Priority 1 & Priority 2 languages first, then alphabetically
      const langNames = Array.from(groups.keys()).sort((a, b) => {
        const pa = getLanguagePriorityRank(a);
        const pb = getLanguagePriorityRank(b);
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
      langHead.textContent = L().subColLangs;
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
        varHead.textContent = L().subColVariants;
        variantCol.appendChild(varHead);

        const list = (lang && groups.get(lang)) || [];
        if (!list.length) {
          const empty = document.createElement("div");
          empty.className = "pop-sub-empty";
          empty.textContent = tracks.length ? L().subSelectPrompt : L().subNoneFound;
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
      addLocalBtn.innerHTML = '<span class="pop-item-main">' + L().subAddLocal + '</span>';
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
      setHead.textContent = L().subColSettings;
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
        L().subDelay,
        () => fmtOffset(state.subOffsetSec),
        () => adjustSubOffset(-0.5, false),
        () => adjustSubOffset(0.5, false)
      ));

      rightCol.appendChild(makeStepper(
        L().subSize,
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
        L().subVertPos,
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
        syncLaunch.textContent = L().subSyncVideo;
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
    const items = [{ header: L().audioHeader }];
    if (!count) {
      items.push({ header: L().audioSingle });
      return items;
    }
    for (let i = 0; i < count; i++) {
      const s = snapAudio[i];
      const h = hlsTracks[i];
      const label = (s && (s.languageName || s.label)) || (h && (h.name || h.lang)) || L().audioTrackN(i + 1);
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
            showOsd(L().osdAudio(label), 1300);
          } else if (snapAudio.length > 1) {
            if (!canControl()) {
              showOsd(L().osdHostControlled, 1400);
              return;
            }
            if (i === curIdx) return;
            state.activeHlsAudioIdx = i;
            audioBtn.classList.toggle("accent", i !== 0);
            showOsd(L().osdSwitchingAudio(label), 1500);
            await sendRoomAction("switch_audio", { audioIndex: s ? s.index : i });
          } else if (state.directPlayUrl) {
            showOsd(L().osdDirectAudio, 1600);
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
      { header: L().speedHeader },
      ...[0.5, 0.75, 1, 1.25, 1.5, 2].map(r => ({
        label: r + "x",
        active: Math.abs(curRate - r) < 0.02,
        onClick: () => {
          if (!canControl()) {
            showOsd(L().osdHostControlled, 1400);
            return;
          }
          video.playbackRate = r;
          speedBtn.classList.toggle("accent", Math.abs(r - 1) > 0.02);
          showOsd(L().osdSpeed(r), 1100);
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
    showOsd(L().osdScreen(DISPLAY_MODES[state.displayModeIdx].name), 1300);
  };

  // PiP (Custom borderless aspect-locked draggable/resizable in Discord embed + external Electron popout) & Fullscreen
  if (isPopoutWindow) {
    pipBtn.classList.add("accent");
    pipBtn.title = L().pipDockTitle;
  }

  window.addEventListener("message", ev => {
    if (!ev.data || ev.data.type !== "CINEMACORD_HOST_STATE") return;
    if (ev.data.uiLang === "en" || ev.data.uiLang === "es") {
      if (uiLang !== ev.data.uiLang) {
        uiLang = ev.data.uiLang;
        try { localStorage.setItem("cc_ui_lang", uiLang); } catch {}
        applyPlayerStaticLocale();
        updateHostLockUI(false);
        if (state.activeMenu) closePopover();
      }
    }
    const nextPip = isPopoutWindow ? true : Boolean(ev.data.pip);
    const changed = nextPip !== state.inPip;
    state.inPip = nextPip;
    state.isMaximized = Boolean(ev.data.maximized);
    state.hostCompactTile = Boolean(ev.data.compactTile);
    state.hostSoloInCall = Boolean(ev.data.soloInCall);
    if (typeof ev.data.showNetworkHud === "boolean") {
      setNetworkHudVisible(ev.data.showNetworkHud, false);
    }
    if (ev.data.turnConfig && typeof ev.data.turnConfig.urls === "string" && ev.data.turnConfig.urls.trim()) {
      state.customTurnConfig = ev.data.turnConfig;
    } else if (ev.data.turnConfig === null) {
      state.customTurnConfig = null;
    }
    if (ev.data.subtitlePrefs && typeof ev.data.subtitlePrefs === "object") {
      const sp = ev.data.subtitlePrefs;
      const nextDef = typeof sp.defaultLang === "string" && sp.defaultLang ? sp.defaultLang : state.subDefaultLang;
      const nextP1 = typeof sp.priority1 === "string" && sp.priority1 ? sp.priority1 : state.subPriority1;
      const nextP2 = typeof sp.priority2 === "string" && sp.priority2 ? sp.priority2 : state.subPriority2;
      const nextNoP1 = typeof sp.disableOnPriority1Audio === "boolean" ? sp.disableOnPriority1Audio : state.subDisableOnP1Audio;
      const changedSubPrefs =
        nextDef !== state.subDefaultLang ||
        nextP1 !== state.subPriority1 ||
        nextP2 !== state.subPriority2 ||
        nextNoP1 !== state.subDisableOnP1Audio;
      state.subDefaultLang = nextDef;
      state.subPriority1 = nextP1;
      state.subPriority2 = nextP2;
      state.subDisableOnP1Audio = nextNoP1;
      try {
        localStorage.setItem("cc_sub_default", nextDef);
        localStorage.setItem("cc_sub_p1", nextP1);
        localStorage.setItem("cc_sub_p2", nextP2);
        localStorage.setItem("cc_sub_nop1", nextNoP1 ? "1" : "0");
      } catch {}
      if (changedSubPrefs) {
        if (state.subDisableOnP1Audio && hasPriority1VoiceAudio() && !state.userTouchedSub && state.activeSubId !== "off") {
          void selectSubtitleTrack("off", false);
        } else {
          tryAutoSelectDefaultSubtitle();
        }
        if (state.activeMenu === "sub") renderOpenSubPopover();
      }
    }
    if (typeof ev.data.savedVolume === "number" && Number.isFinite(ev.data.savedVolume) && !isPopoutWindow) {
      const hv = Math.max(0, Math.min(1, Math.round(ev.data.savedVolume * 100) / 100));
      if (Math.abs(hv - desiredVolume) > 0.015 && Date.now() - (state.lastLocalVolChangeAtMs || 0) > 1200) {
        desiredVolume = hv;
        video.volume = hv;
        video.muted = hv <= 0.001;
        try { localStorage.setItem("cc_vol", String(hv)); } catch {}
        syncVolumeUI();
      }
    }
    document.body.classList.toggle("pip-active", nextPip);
    document.body.classList.toggle("can-popout", Boolean(ev.data.canPopout));
    document.body.classList.toggle("show-return-call", Boolean(ev.data.showReturnCall));
    syncCompactTileMode();
    pipBtn.classList.toggle("accent", nextPip && Boolean(ev.data.explicitPip));
    if (returnCallBtn) {
      const inVoice = Boolean(ev.data.inVoiceCall);
      returnCallBtn.classList.toggle("join-call", !inVoice);
      returnCallBtn.title = inVoice ? L().returnCallTitle : L().joinCallTitle;
      returnCallBtn.setAttribute("aria-label", returnCallBtn.title);
    }
    if (changed && nextPip && Boolean(ev.data.explicitPip) && !isPopoutWindow) {
      showOsd(L().osdPipHint, 2400);
    }
  });

  stage.addEventListener("contextmenu", e => {
    if (state.inPip) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // 4-corner left-click resize handles inside external Electron PiP window
  document.querySelectorAll(".popout-handle").forEach(handle => {
    handle.addEventListener("mousedown", e => {
      if (!isPopoutWindow || e.button !== 0) return;
      if (!popoutBridge || typeof popoutBridge.resizeStart !== "function") return;
      e.preventDefault();
      e.stopPropagation();
      const corner = handle.getAttribute("data-corner") || "se";
      const relX = corner.includes("w") ? 0.05 : 0.95;
      const relY = corner.includes("n") ? 0.05 : 0.95;
      state.suppressNextVideoClick = true;
      state.suppressClickUntilMs = Number.POSITIVE_INFINITY;
      popoutBridge.resizeStart(relX, relY);
      const onCornerMove = ev => {
        if (typeof ev.buttons === "number" && (ev.buttons & 1) === 0) {
          endCornerResize();
          return;
        }
        popoutBridge.resizeMove();
      };
      const endCornerResize = () => {
        window.removeEventListener("mousemove", onCornerMove, true);
        window.removeEventListener("pointermove", onCornerMove, true);
        window.removeEventListener("mouseup", endCornerResize, true);
        window.removeEventListener("pointerup", endCornerResize, true);
        window.removeEventListener("pointercancel", endCornerResize, true);
        window.removeEventListener("blur", endCornerResize);
        popoutBridge.resizeEnd();
        state.suppressClickUntilMs = Date.now() + 360;
        setTimeout(() => { state.suppressNextVideoClick = false; }, 360);
      };
      window.addEventListener("mousemove", onCornerMove, true);
      window.addEventListener("pointermove", onCornerMove, true);
      window.addEventListener("mouseup", endCornerResize, true);
      window.addEventListener("pointerup", endCornerResize, true);
      window.addEventListener("pointercancel", endCornerResize, true);
      window.addEventListener("blur", endCornerResize);
    });
  });

  stage.addEventListener("mousedown", e => {
    if ((!state.inPip || !BOOT.embed) && !isPopoutWindow) return;
    if (popover.contains(e.target) || syncBar.contains(e.target) || (viewersFloat && viewersFloat.contains(e.target)) || (nextEpCard && nextEpCard.contains(e.target))) return;
    if (e.target && e.target.closest && e.target.closest(".popout-handle")) return;

    const sendPipGesture = msg => {
      try {
        window.parent?.postMessage(Object.assign({ type: "CINEMACORD_PIP_GESTURE" }, msg), "*");
      } catch {}
    };

    // Right-click drag anywhere resizes PiP cleanly (both external Electron window AND in-Discord fallback)
    if (e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      const relX = e.clientX / Math.max(1, window.innerWidth);
      const relY = e.clientY / Math.max(1, window.innerHeight);
      state.suppressNextVideoClick = true;
      state.suppressClickUntilMs = Number.POSITIVE_INFINITY;
      if (isPopoutWindow && popoutBridge && typeof popoutBridge.resizeStart === "function") {
        popoutBridge.resizeStart(relX, relY);
      } else {
        sendPipGesture({
          phase: "start",
          mode: "resize",
          screenX: e.screenX,
          screenY: e.screenY,
          relX,
          relY
        });
      }
      const onResizeMove = ev => {
        if (typeof ev.buttons === "number" && (ev.buttons & 2) === 0) {
          endResize();
          return;
        }
        if (isPopoutWindow && popoutBridge && typeof popoutBridge.resizeMove === "function") {
          popoutBridge.resizeMove();
        } else {
          sendPipGesture({ phase: "move", mode: "resize", screenX: ev.screenX, screenY: ev.screenY });
        }
      };
      const endResize = () => {
        window.removeEventListener("mousemove", onResizeMove, true);
        window.removeEventListener("pointermove", onResizeMove, true);
        window.removeEventListener("mouseup", endResize, true);
        window.removeEventListener("pointerup", endResize, true);
        window.removeEventListener("pointercancel", endResize, true);
        window.removeEventListener("blur", endResize);
        state.suppressClickUntilMs = Date.now() + 300;
        setTimeout(() => { state.suppressNextVideoClick = false; }, 300);
        if (isPopoutWindow && popoutBridge && typeof popoutBridge.resizeEnd === "function") {
          popoutBridge.resizeEnd();
        } else {
          sendPipGesture({ phase: "end", mode: "resize" });
        }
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
      if (targetEl && targetEl.closest && targetEl.closest("button, input, .seek-wrap, .vol-box, .popover, .sync-bar, .viewers-float, .popout-handle")) {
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
          if (singleClickExpandTimer) {
            clearTimeout(singleClickExpandTimer);
            singleClickExpandTimer = null;
          }
          // Keep click suppressed for the ENTIRE duration of the drag so releasing NEVER pauses the video
          state.suppressNextVideoClick = true;
          state.suppressClickUntilMs = Number.POSITIVE_INFINITY;
          if (isPopoutWindow && popoutBridge && typeof popoutBridge.dragStart === "function") {
            popoutBridge.dragStart();
            popoutBridge.dragMove();
          } else {
            sendPipGesture({
              phase: "start",
              mode: "drag",
              screenX: ev.screenX,
              screenY: ev.screenY
            });
          }
        } else if (dragStarted) {
          if (isPopoutWindow && popoutBridge && typeof popoutBridge.dragMove === "function") {
            popoutBridge.dragMove();
          } else {
            sendPipGesture({
              phase: "move",
              mode: "drag",
              screenX: ev.screenX,
              screenY: ev.screenY
            });
          }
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
          // Only start the short click-suppression cooldown AFTER mouseup finishes
          state.suppressClickUntilMs = Date.now() + 360;
          setTimeout(() => { state.suppressNextVideoClick = false; }, 360);
          if (isPopoutWindow && popoutBridge && typeof popoutBridge.dragEnd === "function") {
            popoutBridge.dragEnd();
          } else {
            sendPipGesture({ phase: "end", mode: "drag" });
          }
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
      showOsd(L().osdAutoPipBlocked, 2200);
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
    const isCoarseMobile = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    if (!BOOT.embed && !isCoarseMobile) {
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
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.dock === "function") {
      try { popoutBridge.dock(); } catch {}
      return;
    }
    if (BOOT.embed) {
      try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "togglePip" }, "*"); } catch {}
      return;
    }
    try {
      video.disablePictureInPicture = false;
      if ("mediaSession" in navigator && typeof MediaMetadata === "function") {
        const media = (state.snapshot && state.snapshot.media) || {};
        navigator.mediaSession.metadata = new MediaMetadata({
          title: media.title || document.title || "CinemaCord",
          artist: media.subtitle || "CinemaCord",
          artwork: media.poster ? [{ src: media.poster, sizes: "512x512", type: "image/jpeg" }] : []
        });
      }
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        state.exitedFsToPip = true;
        await video.requestPictureInPicture();
        if (getFsElement()) {
          try { await document.exitFullscreen?.(); } catch {}
        }
      } else if (typeof video.webkitSetPresentationMode === "function") {
        video.webkitSetPresentationMode("picture-in-picture");
      } else {
        showOsd(L().osdAutoPipBlocked, 2200);
      }
    } catch {
      showOsd(L().osdAutoPipBlocked, 2200);
    }
  };
  fsBtn.onclick = e => {
    e.stopPropagation();
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.toggleFullscreen === "function") {
      try { popoutBridge.toggleFullscreen(); } catch {}
      return;
    }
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

  // Discrete optional Network HUD (STUN Direct P2P / TURN Relay / Tunnel + Speed + FPS + RTT/Buffer)
  let netHudTimer = null;
  function setNetworkHudVisible(on, notifyParent) {
    const next = Boolean(on);
    state.showNetworkHud = next;
    document.body.classList.toggle("net-hud-on", next);
    try { localStorage.setItem("cc_net_hud", next ? "1" : "0"); } catch {}
    if (notifyParent) {
      if (isPopoutWindow && popoutBridge && typeof popoutBridge.toggleNetworkHud === "function") {
        try { popoutBridge.toggleNetworkHud(next); } catch {}
      } else if (BOOT.embed) {
        try { window.parent?.postMessage({ type: "CINEMACORD_PLAYER_CMD", cmd: "toggleNetworkHud", enabled: next }, "*"); } catch {}
      }
    }
    if (next) {
      void probeNetworkTelemetry();
      if (!netHudTimer) {
        netHudTimer = setInterval(() => {
          if (state.sessionEnded) return;
          if (!state.showNetworkHud && state.activeMenu !== "stats") return;
          void probeNetworkTelemetry();
        }, 1500);
      }
    } else if (netHudTimer && state.activeMenu !== "stats") {
      clearInterval(netHudTimer);
      netHudTimer = null;
    }
  }

  async function probeNetworkTelemetry() {
    let routeKind = "tunnel";
    let routeLabel = (state.isHost || (state.snapshot && state.snapshot.isMirror)) ? L().local : L().tunnel;
    let bestRttMs = null;
    let openPeers = 0;

    const peerEntries = Array.from(state.p2pPeers.values());
    for (const p of peerEntries) {
      if (!p || !p.dc || p.dc.readyState !== "open") continue;
      openPeers += 1;
      if (p.pc && typeof p.pc.getStats === "function") {
        try {
          const stats = await p.pc.getStats();
          let activePair = null;
          const candidates = new Map();
          stats.forEach(rep => {
            if (rep.type === "local-candidate" || rep.type === "remote-candidate") {
              candidates.set(rep.id, rep);
            } else if (rep.type === "candidate-pair" && (rep.nominated || rep.state === "succeeded")) {
              if (!activePair || rep.nominated) activePair = rep;
            }
          });
          if (activePair) {
            const lc = candidates.get(activePair.localCandidateId);
            const rc = candidates.get(activePair.remoteCandidateId);
            const isRelay = (lc && lc.candidateType === "relay") || (rc && rc.candidateType === "relay");
            if (isRelay) {
              routeKind = "turn";
              routeLabel = L().turnRelay;
            } else if (routeKind !== "turn") {
              routeKind = "direct";
              routeLabel = L().directP2p;
            }
            if (typeof activePair.currentRoundTripTime === "number" && Number.isFinite(activePair.currentRoundTripTime)) {
              const rtt = Math.round(activePair.currentRoundTripTime * 1000);
              if (bestRttMs === null || rtt < bestRttMs) bestRttMs = rtt;
            }
          }
        } catch {}
      }
    }
    if (openPeers > 0 && routeKind === "tunnel") {
      routeKind = "direct";
      routeLabel = L().directP2p;
    }

    // Real video FPS measurement (lightweight delta)
    try {
      const nowMs = performance.now();
      const q = typeof video.getVideoPlaybackQuality === "function" ? video.getVideoPlaybackQuality() : null;
      const frames = q && typeof q.totalVideoFrames === "number" ? q.totalVideoFrames : 0;
      if (frames > 0 && state.lastFrameSampleAt > 0 && nowMs > state.lastFrameSampleAt + 400) {
        const dt = (nowMs - state.lastFrameSampleAt) / 1000;
        const df = Math.max(0, frames - state.lastFrameCount);
        state.netFps = video.paused ? 0 : Math.min(240, Math.round(df / dt));
      }
      state.lastFrameCount = frames;
      state.lastFrameSampleAt = nowMs;
    } catch {}

    // Throughput sample
    const nowWall = Date.now();
    const totalBytes = state.p2pHttpBytes + state.p2pSavedBytes;
    if (nowWall - state.p2pLastSampleAt >= 750) {
      const delta = Math.max(0, totalBytes - state.p2pLastSampleBytes);
      state.p2pSpeedBps = (delta * 1000) / Math.max(1, nowWall - state.p2pLastSampleAt);
      state.p2pLastSampleAt = nowWall;
      state.p2pLastSampleBytes = totalBytes;
    }

    state.netRouteKind = routeKind;
    state.netRouteLabel = routeLabel;
    state.netRttMs = bestRttMs;

    if (state.showNetworkHud && netHudDot && netHudText) {
      netHudDot.className = "net-dot " + routeKind;
      const parts = [routeLabel];
      if (state.p2pSpeedBps > 0) parts.push(fmtSpeed(state.p2pSpeedBps));
      if (state.netFps > 0) parts.push(state.netFps + " fps");
      if (bestRttMs !== null) {
        parts.push(bestRttMs + " ms");
      } else {
        let bufAhead = 0;
        try {
          const t = video.currentTime || 0;
          for (let i = 0; i < video.buffered.length; i++) {
            if (t >= video.buffered.start(i) - 1 && t <= video.buffered.end(i) + 1) {
              bufAhead = Math.max(bufAhead, video.buffered.end(i) - t);
            }
          }
        } catch {}
        if (bufAhead > 0) parts.push("+" + Math.round(bufAhead) + "s");
      }
      netHudText.textContent = parts.join(" · ");
    }
  }

  if (state.showNetworkHud) {
    setNetworkHudVisible(true, false);
  }

  // Stats & Room Card (Live viewers, P2P swarm, Buffer, Bitrate/Mode, Resync, Copy Join URL)
  function fmtSpeed(bps) {
    if (!Number.isFinite(bps) || bps <= 0) return "—";
    if (bps >= 1024 * 1024) return (bps / (1024 * 1024)).toFixed(2) + " MB/s";
    return (bps / 1024).toFixed(0) + " KB/s";
  }

  function emitPresenceUpdate(force) {
    if (state.sessionEnded) return;
    if (!BOOT.embed && !isPopoutWindow) return;
    const now = Date.now();
    if (!force && now - (state.lastPresenceSentAtMs || 0) < 2800) return;
    state.lastPresenceSentAtMs = now;
    const snap = state.snapshot || {};
    const media = snap.media || {};
    const payload = {
      type: "CINEMACORD_PRESENCE_UPDATE",
      title: String(media.title || "CinemaCord"),
      subtitle: String(media.subtitle || ""),
      poster: String(media.poster || ""),
      positionSec: Math.max(0, Number(currentAbsTime() || 0)),
      durationSec: Math.max(0, Number(getTotalDuration() || 0)),
      paused: Boolean(video.paused || isBarrierLocked()),
      viewers: Math.max(1, Number(snap.viewers || (state.viewerList && state.viewerList.length) || 1)),
      publicUrl: String(snap.publicUrl || ""),
      token: String(snap.token || "")
    };
    if (isPopoutWindow && popoutBridge && typeof popoutBridge.reportPresence === "function") {
      try { popoutBridge.reportPresence(payload); } catch {}
    } else if (BOOT.embed) {
      try { window.parent?.postMessage(payload, "*"); } catch {}
    }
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
    const headingText = document.createElement("span");
    headingText.textContent = L().statsHeading;
    heading.appendChild(headingText);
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

    const vRoute = makeMetric(L().statsRoute, state.netRouteLabel || L().local);
    const vP2p = makeMetric(L().statsPeers, "0");
    const vSaved = makeMetric(L().statsSaved, "0.0 MB");
    const vBuf = makeMetric(L().statsBuf, "+0s");
    const vSpeed = makeMetric(L().statsTraffic, "—");
    const vMode = makeMetric(L().statsStream, "Auto");
    card.appendChild(grid);

    const acts = document.createElement("div");
    acts.className = "stats-actions";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "stats-action-btn";
    copyBtn.textContent = L().copyLink;
    copyBtn.onclick = async ev => {
      ev.stopPropagation();
      const shareUrl = (state.snapshot && (state.snapshot.publicUrl || state.snapshot.localUrl)) || window.location.href;
      try {
        await navigator.clipboard?.writeText(shareUrl);
        copyBtn.textContent = L().copiedBang;
        setTimeout(() => { copyBtn.textContent = L().copyLink; }, 1400);
      } catch {}
    };
    const syncNowBtn = document.createElement("button");
    syncNowBtn.type = "button";
    syncNowBtn.className = "stats-action-btn";
    syncNowBtn.textContent = L().resync;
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
          showOsd(L().osdSyncedRoom, 1200);
        }
      } catch {}
    };
    const hudToggleBtn = document.createElement("button");
    hudToggleBtn.type = "button";
    hudToggleBtn.className = "stats-action-btn";
    const syncHudBtnLabel = () => {
      hudToggleBtn.textContent = state.showNetworkHud ? L().hudOn : L().hudOff;
    };
    syncHudBtnLabel();
    hudToggleBtn.onclick = ev => {
      ev.stopPropagation();
      setNetworkHudVisible(!state.showNetworkHud, true);
      syncHudBtnLabel();
    };
    acts.appendChild(copyBtn);
    acts.appendChild(syncNowBtn);
    acts.appendChild(hudToggleBtn);
    card.appendChild(acts);

    openPopover("stats", anchorEl || statsBtn, [{ customEl: card }], false);

    const updateMetrics = () => {
      if (state.activeMenu !== "stats") return;
      void probeNetworkTelemetry();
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

      const rttSuffix = (typeof state.netRttMs === "number" && Number.isFinite(state.netRttMs)) ? (" · " + state.netRttMs + "ms") : "";
      vRoute.textContent = (state.netRouteLabel || "Local") + rttSuffix;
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
    if (dlWarnGuideBtn) dlWarnGuideBtn.textContent = L().dlGuideClosed;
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
      dlWarnGuideBtn.textContent = isOpen ? L().dlGuideOpen : L().dlGuideClosed;
    };
  }
  if (copyDnsHostBtn) {
    copyDnsHostBtn.onclick = async e => {
      e.stopPropagation();
      try { await navigator.clipboard?.writeText("dns.adguard-dns.com"); } catch {}
      showOsd(L().osdDnsCopied, 1800);
    };
  }
  if (copyDnsIpv4Btn) {
    copyDnsIpv4Btn.onclick = async e => {
      e.stopPropagation();
      try { await navigator.clipboard?.writeText("94.140.14.14 / 94.140.15.15"); } catch {}
      showOsd(L().osdDns4Copied, 1800);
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
    showOsd(L().osdMagnetCopied, 2200);
  };

  // More / Settings Popover (only actions without a dedicated bar button + zero-impact Magnet download)
  moreBtn.onclick = e => {
    e.stopPropagation();
    const isHidden = el => Boolean(el && window.getComputedStyle(el).display === "none");
    const mMode = DISPLAY_MODES[state.displayModeIdx] || DISPLAY_MODES[0];
    const media = (state.snapshot && state.snapshot.media) || {};
    const items = [
      { header: L().moreHeader },
      {
        label: L().moreResync,
        onClick: async () => {
          const tok = state.snapshot && state.snapshot.token;
          if (!tok) return;
          const res = await fetch("/api/room/" + encodeURIComponent(tok) + "/state", { cache: "no-store" }).catch(() => null);
          const d = res ? await res.json().catch(() => null) : null;
          const nextSnap = (d && d.token) ? d : (d && d.snapshot ? d.snapshot : null);
          if (nextSnap) {
            state.snapshot = nextSnap;
            syncVideoToSnapshot(true);
            showOsd(L().osdSynced, 1100);
          }
        }
      }
    ];

    if (media.magnetUri) {
      items.push({
        label: L().moreDownload,
        badge: L().moreZeroImpact,
        onClick: () => openDownloadWarningModal(media.magnetUri)
      });
    } else if (state.snapshot && state.snapshot.token && !media.isYoutubeSync) {
      const dlUrl = "/api/room/" + encodeURIComponent(state.snapshot.token) + "/download";
      items.push({
        label: L().moreDownloadDirect,
        badge: L().moreDirectBadge,
        onClick: () => {
          const a = document.createElement("a");
          a.href = dlUrl;
          a.download = "";
          a.rel = "noopener noreferrer";
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      });
    }

    // Only expose overflow buttons when hidden on very narrow tiles
    if (isHidden(speedBtn)) {
      items.push({
        label: L().moreSpeed,
        badge: (video.playbackRate || 1) + "x",
        keepOpen: true,
        onClick: () => openSpeedPopover(moreBtn)
      });
    }
    if (isHidden(aspectBtn)) {
      items.push({
        label: L().moreScreen,
        badge: mMode.name,
        keepOpen: true,
        onClick: () => {
          state.displayModeIdx = (state.displayModeIdx + 1) % DISPLAY_MODES.length;
          applyDisplayMode();
          showOsd(L().osdScreen(DISPLAY_MODES[state.displayModeIdx].name), 1200);
          moreBtn.click();
        }
      });
    }
    if (isHidden(statsBtn)) {
      items.push({
        label: L().moreStats,
        badge: L().moreWatching(state.snapshot && state.snapshot.viewers ? state.snapshot.viewers : 1),
        keepOpen: true,
        onClick: () => openStatsCard(moreBtn)
      });
    }

    if (state.isHost) {
      const p2pOn = !(state.snapshot && state.snapshot.p2pEnabled === false);
      items.push({ header: L().moreHostHeader });
      items.push({
        label: p2pOn ? L().moreP2pOn : L().moreP2pOff,
        active: p2pOn,
        onClick: async () => {
          await sendRoomAction("toggle_p2p", { p2pEnabled: !p2pOn });
          showOsd(!p2pOn ? L().osdP2pOn : L().osdP2pOff, 1400);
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
      if (!canControl()) { showOsd(L().osdHostControlled, 1200); return; }
      const base = state.pendingSeekTarget !== null ? state.pendingSeekTarget : currentAbsTime();
      seekToAbs(base - 5, false);
      showOsd("-5s", 700);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (!canControl()) { showOsd(L().osdHostControlled, 1200); return; }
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
        void selectSubtitleTrack("off", true);
      } else if (tracks.length) {
        void selectSubtitleTrack(resolvePreferredSubtitleTrack(true) || tracks[0], true);
      } else {
        subBtn.click();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      video.muted = false;
      desiredVolume = Math.min(1, video.volume + 0.05);
      video.volume = desiredVolume;
      persistVolume(desiredVolume);
      syncVolumeUI();
      showOsd(L().osdVolume(Math.round(desiredVolume * 100)), 900);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      desiredVolume = Math.max(0, video.volume - 0.05);
      video.volume = desiredVolume;
      video.muted = desiredVolume <= 0.001;
      persistVolume(desiredVolume);
      syncVolumeUI();
      showOsd(L().osdVolume(Math.round(desiredVolume * 100)), 900);
    } else if (key === "m") { e.preventDefault(); muteBtn.click(); }
    else if (key === "f") { e.preventDefault(); fsBtn.click(); }
    else if (e.key === "Escape") {
      if (dlWarnModal.classList.contains("open")) closeDownloadWarningModal();
      else if (state.syncModeActive) exitSyncMode();
      else closePopover();
    }
  });

  // Video Events -> Subtitles, Progress, OSC, Stremio-Style Loader & Sync Barrier
  const REBUFFER_RESUME_AHEAD_SEC = 6.0;
  let waitingTimer = null;
  let stallRecoveryTimer = null;
  let stallStartedAtMs = 0;

  function stopStallRecovery() {
    if (stallRecoveryTimer) {
      clearInterval(stallRecoveryTimer);
      stallRecoveryTimer = null;
    }
    stallStartedAtMs = 0;
  }

  function isNearRealEof(localPos, aheadSec) {
    const snapDur = (state.snapshot && state.snapshot.hls && Number(state.snapshot.hls.durationSec)) || 0;
    const pos = Math.max(0, Number(localPos) || 0);
    const ahead = Math.max(0, Number(aheadSec) || 0);
    if (snapDur > 5) {
      return (getStartOffset() + pos + ahead) >= (snapDur - 1.5);
    }
    if (state.directPlayUrl && Number.isFinite(video.duration) && video.duration > 1) {
      return (pos + ahead) >= (video.duration - 0.8);
    }
    return false;
  }

  function sendHostBufferingTick(force) {
    if (!state.isHost || state.epochLoaded <= 0 || isBarrierLocked() || state.seeking || state.sessionEnded) return;
    const now = Date.now();
    if (!force && now - state.lastBufferingTickAtMs < 4000) return;
    state.lastBufferingTickAtMs = now;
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
        buffering: true,
        epoch: state.epochLoaded,
        hostSecret: state.hostSecret
      })
    }).catch(() => {});
  }

  async function requestSelfHealReanchor(_reason) {
    if (state.sessionEnded || isBarrierLocked() || state.seekDebounceTimer !== null || !canControl()) return;
    if (state.directPlayUrl) return;
    const now = Date.now();
    if (now - state.lastAutoReanchorAtMs < 12000) return;
    state.lastAutoReanchorAtMs = now;
    state.consecutiveFragErrors = 0;
    const target = Math.max(0, currentAbsTime());
    state.serverSeeking = true;
    state.rebuffering = false;
    state.rebufferingStartedAtMs = 0;
    try { video.pause(); } catch {}
    showWaitingOverlay(L().connectingPlayback, Math.max(32, state.loadPct || 32), false);
    const res = await sendRoomAction("seek", { timeSec: target, forceReanchor: true });
    state.serverSeeking = false;
    if (!res) {
      void syncStateFromServer(true);
    }
  }

  function enterRebufferState(label) {
    if (state.sessionEnded || isBarrierLocked() || state.seekDebounceTimer !== null) return;
    if (state.snapshot && state.snapshot.paused) return;
    const curT = Number(video.currentTime || 0);
    const ahead = getBufferedAheadAt(curT);
    const nearEof = isNearRealEof(curT, ahead);
    if (nearEof || ahead >= REBUFFER_RESUME_AHEAD_SEC) return;
    state.rebuffering = true;
    state.rebufferingStartedAtMs = Date.now();
    try { if (!video.paused) video.pause(); } catch {}
    showWaitingOverlay(label || L().loadingBuf, 32, false);
    sendHostBufferingTick(true);
    startStallRecovery();
    syncPlayStateUI();
  }

  function maybeFinishRebuffer() {
    if (!state.rebuffering) return false;
    if (state.sessionEnded || isBarrierLocked() || state.seekDebounceTimer !== null) return false;
    if (state.snapshot && state.snapshot.paused) {
      state.rebuffering = false;
      state.rebufferingStartedAtMs = 0;
      clearWaitingCard(false);
      return true;
    }
    const curT = Number(video.currentTime || 0);
    // Jump over tiny fMP4/PTS hole before measuring buffered runway
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        const s = video.buffered.start(i);
        const e = video.buffered.end(i);
        if (s > curT + 0.03 && s - curT <= 3.5 && e - s >= 0.4) {
          video.currentTime = s + 0.05;
          break;
        }
      }
    } catch {}
    const pos = Number(video.currentTime || 0);
    const ahead = getBufferedAheadAt(pos);
    const nearEof = isNearRealEof(pos, ahead);
    const waitedMs = Date.now() - (state.rebufferingStartedAtMs || Date.now());
    const pct = Math.min(96, 32 + Math.min(1, ahead / REBUFFER_RESUME_AHEAD_SEC) * 64);
    const aheadLabel = ahead >= 0.2 ? (" (" + ahead.toFixed(1) + "s / " + REBUFFER_RESUME_AHEAD_SEC.toFixed(0) + "s)") : "";
    updateWaitingProgress(pct, L().loadingBufAhead(aheadLabel));

    const readyByCushion = ahead >= REBUFFER_RESUME_AHEAD_SEC && video.readyState >= 2;
    const readyByTimeoutFallback = waitedMs >= 14000 && ahead >= 3.0 && video.readyState >= 3;
    const readyByDirect = Boolean(state.directPlayUrl) && video.readyState >= 4 && (ahead >= 4.0 || waitedMs >= 5000);
    if (!nearEof && !readyByCushion && !readyByTimeoutFallback && !readyByDirect) {
      return false;
    }

    state.rebuffering = false;
    state.rebufferingStartedAtMs = 0;
    if (state.isHost) {
      // Prevent server clock drift accumulated during stall from seeking host forward into unbuffered edge
      state.hostSuppressSyncUntil = Date.now() + 3000;
      state.lastHostTickEpoch = -1;
    }
    clearWaitingCard(true);
    if (state.snapshot && !state.snapshot.paused && video.paused) {
      void video.play().catch(() => {
        video.muted = true;
        syncVolumeUI();
        void video.play().catch(() => {});
      });
    }
    return true;
  }

  function tryRecoverPlaybackStall() {
    if (state.sessionEnded || state.seekDebounceTimer !== null) return;
    const elapsed = stallStartedAtMs ? (Date.now() - stallStartedAtMs) : 0;
    if (isBarrierLocked()) {
      // Safety net: if serverSeeking was somehow left set without an active fetch or barrier, clear it & resync!
      if (state.serverSeeking && !state.activeBarrier && !(state.snapshot && state.snapshot.syncBarrier) && !state.seekAbortController && elapsed >= 6000) {
        state.serverSeeking = false;
        stallStartedAtMs = Date.now();
        void syncStateFromServer(true);
      }
      return;
    }
    if (state.snapshot && state.snapshot.paused) {
      state.rebuffering = false;
      state.rebufferingStartedAtMs = 0;
      if (video.readyState >= 2) clearWaitingCard(false);
      return;
    }
    if (state.pendingHlsJump !== null && Number.isFinite(video.duration) && video.duration >= state.pendingHlsJump - 0.5) {
      const target = state.pendingHlsJump;
      state.pendingHlsJump = null;
      try { video.currentTime = Math.min(video.duration - 0.1, target); } catch {}
      if (!state.rebuffering) {
        clearWaitingCard(false);
        if (state.snapshot && !state.snapshot.paused && video.paused) {
          void video.play().catch(() => {});
        }
      }
      return;
    }
    if (state.rebuffering && maybeFinishRebuffer()) return;
    if (state.rebuffering && state.isHost) {
      sendHostBufferingTick(false);
    }
    const curT = Number(video.currentTime || 0);
    // 1. If there is a tiny fMP4/PTS buffer hole right ahead of currentTime, jump cleanly over it!
    try {
      for (let i = 0; i < video.buffered.length; i++) {
        const s = video.buffered.start(i);
        const e = video.buffered.end(i);
        if (s > curT + 0.03 && s - curT <= 4.0 && e - s >= 0.3) {
          video.currentTime = s + 0.05;
          if (!state.rebuffering) void video.play().catch(() => {});
          return;
        }
      }
    } catch {}
    // 2. If not in active rebuffer hysteresis and buffer is healthy, unstick overlay & resume playback
    const ahead = getBufferedAheadAt(curT);
    if (!state.rebuffering && ahead >= 2.0 && video.readyState >= 2) {
      clearWaitingCard(false);
      if (video.paused && state.snapshot && !state.snapshot.paused) {
        void video.play().catch(() => {});
      }
      return;
    }
    // 3. Otherwise kick HLS loader (throttled to every 5s so in-flight segments are never aborted!),
    //    reload if manifest never parsed, or re-anchor a fresh epoch if persistently stalled!
    if (elapsed >= 5500 && !state.directPlayUrl && !state.hlsManifestParsed && state.snapshot && state.snapshot.hls && state.snapshot.hls.ready) {
      stallStartedAtMs = Date.now();
      loadHlsForSnapshot(state.snapshot, true);
      return;
    }
    const nowMs = Date.now();
    if (elapsed >= 4500 && state.hls && state.hlsManifestParsed && !state.directPlayUrl && (nowMs - state.lastStallStartLoadAtMs >= 5000)) {
      state.lastStallStartLoadAtMs = nowMs;
      try { state.hls.startLoad(curT); } catch {}
    }
    const rebufElapsed = state.rebufferingStartedAtMs ? (nowMs - state.rebufferingStartedAtMs) : elapsed;
    if (state.rebuffering && rebufElapsed >= 18000 && ahead < 1.0 && !state.directPlayUrl && canControl()) {
      stallStartedAtMs = nowMs;
      void requestSelfHealReanchor("rebuffer_timeout");
      return;
    }
    if (elapsed >= 12000 && !state.rebuffering) {
      stallStartedAtMs = nowMs;
      void syncStateFromServer(true);
    } else if (elapsed >= 10000 && state.rebuffering) {
      stallStartedAtMs = nowMs;
      void syncStateFromServer(false);
    }
  }

  function startStallRecovery() {
    if (stallRecoveryTimer) return;
    stallStartedAtMs = Date.now();
    stallRecoveryTimer = setInterval(() => {
      if (waitingCard.style.display !== "flex" || state.sessionEnded) {
        stopStallRecovery();
        return;
      }
      tryRecoverPlaybackStall();
    }, 1000);
  }

  function clearWaitingCard(force) {
    if (!force && (isBarrierLocked() || state.rebuffering || state.seekDebounceTimer !== null)) return;
    if (force) {
      state.rebuffering = false;
      state.rebufferingStartedAtMs = 0;
    }
    if (waitingTimer) { clearTimeout(waitingTimer); waitingTimer = null; }
    stopStallRecovery();
    waitingCard.style.setProperty("--load-pct", "100%");
    waitingCard.style.display = "none";
    stage.classList.remove("loading-active");
    clearFreezeFrame();
    if (state.pendingSeekTarget === null && !state.activeBarrier) state.serverSeeking = false;
    updateHostLockUI(false);
    syncPlayStateUI();
  }

  function clearSyncBarrierLocal() {
    if (state.activeBarrier && state.activeBarrier.localTimer) {
      clearTimeout(state.activeBarrier.localTimer);
    }
    if (state.activeBarrier && state.activeBarrier.pollTimer) {
      clearInterval(state.activeBarrier.pollTimer);
    }
    state.activeBarrier = null;
  }

  function getBufferedAheadAt(localPos) {
    try {
      const target = Math.max(0, Number(localPos) || 0);
      for (let i = 0; i < video.buffered.length; i++) {
        const s = video.buffered.start(i);
        const e = video.buffered.end(i);
        if (target >= s - 0.6 && target <= e + 0.1) {
          return Math.max(0, e - target);
        }
      }
    } catch {}
    return 0;
  }

  function sendBarrierReadyNow(barrier) {
    if (!barrier || barrier.readySent) return;
    barrier.readySent = true;
    updateWaitingProgress(95, L().barrierReady(Math.max(1, barrier.readyCount || 1), Math.max(1, barrier.totalCount || 1)));
    const token = state.snapshot && state.snapshot.token;
    if (!token) return;
    const headers = { "Content-Type": "application/json" };
    if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
    void fetch("/api/room/" + encodeURIComponent(token) + "/action", {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "seek_ready",
        barrierId: barrier.id,
        viewerId: state.viewerId,
        hostSecret: state.hostSecret
      })
    }).catch(() => {});
  }

  function evaluateSyncBarrierProgress() {
    const b = state.activeBarrier;
    if (!b || b.readySent) return;
    const localTarget = Math.max(0, Number(b.targetSec || 0) - getStartOffset());
    if (Math.abs((video.currentTime || 0) - localTarget) > 1.8 && Number.isFinite(video.duration) && localTarget <= video.duration) {
      try { video.currentTime = localTarget; } catch {}
    }
    const aheadSec = getBufferedAheadAt(localTarget);
    const mb = b.bytesLoaded / (1024 * 1024);
    const secRatio = Math.min(1, aheadSec / 6.0);
    const byteRatio = Math.min(1, b.bytesLoaded / (3.5 * 1024 * 1024));
    const fillPct = Math.min(92, 26 + Math.max(secRatio, byteRatio) * 66);
    const mbText = mb >= 0.05 ? (" · " + mb.toFixed(1) + " MB") : "";
    const secText = aheadSec >= 0.2 ? (" (" + aheadSec.toFixed(1) + "s)") : "";
    updateWaitingProgress(fillPct, L().barrierSeeking(fmtTime(b.targetSec), mbText, secText));

    const nearEof = isNearRealEof(localTarget, aheadSec);
    const hasEnoughBuffer =
      nearEof ||
      aheadSec >= 6.0 ||
      (b.bytesLoaded >= 3.5 * 1024 * 1024 && aheadSec >= 3.5) ||
      (video.readyState >= 4 && aheadSec >= 3.0) ||
      (Boolean(state.directPlayUrl) && video.readyState >= 3);

    if (hasEnoughBuffer) {
      sendBarrierReadyNow(b);
    }
  }

  function armSyncBarrier(barrierInfo) {
    if (!barrierInfo || typeof barrierInfo.id !== "number") return;
    if (state.activeBarrier && state.activeBarrier.id === barrierInfo.id) {
      state.activeBarrier.readyCount = barrierInfo.readyCount || 0;
      state.activeBarrier.totalCount = barrierInfo.totalCount || 1;
      if (state.activeBarrier.readySent) {
        updateWaitingProgress(96, L().barrierSyncing(barrierInfo.readyCount, barrierInfo.totalCount));
      }
      return;
    }
    clearSyncBarrierLocal();
    state.rebuffering = false;
    state.rebufferingStartedAtMs = 0;
    try { video.pause(); } catch {}
    state.serverSeeking = true;
    const b = {
      id: barrierInfo.id,
      targetSec: Number(barrierInfo.targetSec || 0),
      epoch: Number(barrierInfo.epoch || 0),
      readyCount: Number(barrierInfo.readyCount || 0),
      totalCount: Math.max(1, Number(barrierInfo.totalCount || 1)),
      bytesLoaded: 0,
      readySent: false,
      armedAtMs: Date.now(),
      localTimer: null,
      pollTimer: null
    };
    b.localTimer = setTimeout(() => {
      if (state.activeBarrier === b && !b.readySent) {
        sendBarrierReadyNow(b);
      }
    }, 11000);
    b.pollTimer = setInterval(() => {
      if (state.activeBarrier !== b) {
        clearInterval(b.pollTimer);
        return;
      }
      evaluateSyncBarrierProgress();
    }, 220);
    state.activeBarrier = b;
    showWaitingOverlay(L().barrierSeekingInit(fmtTime(b.targetSec)), 26);
    updateHostLockUI(false);
    syncPlayStateUI();
  }

  function releaseSyncBarrierIfAny() {
    if (!state.activeBarrier && !state.serverSeeking) return;
    clearSyncBarrierLocal();
    state.serverSeeking = false;
    state.pendingSeekTarget = null;
    clearWaitingCard(true);
  }

  video.addEventListener("timeupdate", () => {
    if (!state.rebuffering && !video.paused && video.readyState >= 3 && !isBarrierLocked()) clearWaitingCard(false);
    if (!state.seeking && state.pendingSeekTarget === null) updateProgressUI();
    renderCurrentSubtitle();
  });
  video.addEventListener("progress", () => {
    if (!state.seeking && state.pendingSeekTarget === null) updateProgressUI();
    if (state.activeBarrier) evaluateSyncBarrierProgress();
    else if (state.rebuffering) maybeFinishRebuffer();
  });
  video.addEventListener("loadedmetadata", () => {
    reportVideoAspectRatio();
    updateProgressUI();
    renderCurrentSubtitle();
    if (state.activeBarrier) evaluateSyncBarrierProgress();
  });
  video.addEventListener("resize", () => {
    reportVideoAspectRatio();
  });
  video.addEventListener("loadeddata", () => {
    reportVideoAspectRatio();
    if (state.activeBarrier) evaluateSyncBarrierProgress();
  });
  video.addEventListener("play", () => {
    if (state.sessionEnded || isBarrierLocked() || state.rebuffering || (isSeekInProgress() && waitingCard.style.display === "flex")) {
      try { video.pause(); } catch {}
      syncPlayStateUI();
      return;
    }
    syncPlayStateUI();
    revealOsc();
  });
  video.addEventListener("pause", () => { if (waitingTimer) { clearTimeout(waitingTimer); waitingTimer = null; } syncPlayStateUI(); revealOsc(); });
  video.addEventListener("waiting", () => {
    if (state.sessionEnded || isBarrierLocked() || state.rebuffering || waitingTimer) return;
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      if (!video.paused && video.readyState < 3 && !state.rebuffering) {
        enterRebufferState(L().loadingBuf);
      }
    }, 450);
  });
  video.addEventListener("stalled", () => {
    if (state.sessionEnded || isBarrierLocked() || state.rebuffering || waitingTimer) return;
    if (video.paused || (state.snapshot && state.snapshot.paused)) return;
    if (getBufferedAheadAt(video.currentTime || 0) >= 1.2) return;
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      if (!video.paused && !state.rebuffering && getBufferedAheadAt(video.currentTime || 0) < 1.0) {
        enterRebufferState(L().loadingBuf);
      }
    }, 500);
  });
  video.addEventListener("ended", () => {
    if (state.sessionEnded || isBarrierLocked()) return;
    if (state.snapshot && state.snapshot.paused) return;
    const curT = Number(video.currentTime || 0);
    if (!isNearRealEof(curT, 0)) {
      enterRebufferState("Reconectando flujo...");
      void syncStateFromServer(false);
    } else {
      updateNextEpisodePrompt();
      revealOsc();
    }
  });
  video.addEventListener("playing", () => {
    if (state.rebuffering) {
      try { video.pause(); } catch {}
      return;
    }
    if (!isBarrierLocked()) clearWaitingCard(false);
    syncPlayStateUI();
  });
  video.addEventListener("canplay", () => {
    if (state.activeBarrier) {
      evaluateSyncBarrierProgress();
    } else if (state.rebuffering) {
      maybeFinishRebuffer();
    } else {
      clearWaitingCard(false);
    }
  });
  video.addEventListener("seeked", () => {
    if (state.activeBarrier) {
      evaluateSyncBarrierProgress();
    } else if (state.rebuffering) {
      maybeFinishRebuffer();
    } else {
      clearWaitingCard(false);
    }
  });

  // =========================================================================
  // WebRTC P2P Swarm DataChannel (Host Direct Video + Viewer Mesh + HTTP Fallback)
  // =========================================================================
  const BASE_STUN_SERVERS = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" }
  ];

  function getRtcConfig() {
    const iceServers = BASE_STUN_SERVERS.slice();
    const t = state.customTurnConfig;
    if (t && typeof t.urls === "string" && t.urls.trim()) {
      const entry = { urls: t.urls.trim() };
      if (t.username) entry.username = String(t.username);
      if (t.credential) entry.credential = String(t.credential);
      iceServers.push(entry);
    }
    return { iceServers };
  }

  function segmentCacheKey(url) {
    try {
      const u = new URL(url, window.location.origin);
      return u.pathname;
    } catch {
      return String(url || "");
    }
  }

  function clearP2pSegmentCache() {
    state.p2pSegCache.clear();
    state.p2pCacheBytes = 0;
    state.p2pPeers.forEach(p => {
      if (p && p.have) p.have.clear();
    });
    state.p2pPendingReq.forEach(pending => {
      try { pending.resolve(null); } catch {}
    });
    state.p2pPendingReq.clear();
  }

  function cacheSegmentBytes(key, buf) {
    if (!key || !buf || buf.byteLength === 0) return;
    if (buf.byteLength > 24 * 1024 * 1024) return;
    if (state.p2pSegCache.has(key)) {
      const prev = state.p2pSegCache.get(key);
      if (prev) state.p2pCacheBytes = Math.max(0, state.p2pCacheBytes - prev.byteLength);
      state.p2pSegCache.delete(key);
    }
    const MAX_P2P_SEGS = 36;
    const MAX_P2P_BYTES = 110 * 1024 * 1024;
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

  function waitForDcLowBuffer(dc) {
    if (!dc || dc.readyState !== "open") return Promise.resolve(false);
    if (dc.bufferedAmount <= 512 * 1024) return Promise.resolve(true);
    return new Promise(resolve => {
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(t);
        dc.removeEventListener("bufferedamountlow", onLow);
        dc.removeEventListener("close", onClose);
        resolve(ok);
      };
      const onLow = () => finish(true);
      const onClose = () => finish(false);
      const t = setTimeout(() => finish(dc.readyState === "open" && dc.bufferedAmount < 4 * 1024 * 1024), 1200);
      dc.addEventListener("bufferedamountlow", onLow);
      dc.addEventListener("close", onClose);
    });
  }

  function enqueueDcSegmentSend(peer, reqId, key, buf) {
    if (!peer || !peer.dc || peer.dc.readyState !== "open") return;
    peer.sendChain = (peer.sendChain || Promise.resolve()).then(async () => {
      const dc = peer.dc;
      if (!dc || dc.readyState !== "open") return;
      try {
        dc.send(JSON.stringify({ t: "seg", id: reqId, k: key, size: buf.byteLength }));
        const chunkSize = 16384;
        for (let off = 0; off < buf.byteLength; off += chunkSize) {
          if (dc.readyState !== "open") return;
          if (dc.bufferedAmount > 512 * 1024) {
            const ok = await waitForDcLowBuffer(dc);
            if (!ok || dc.readyState !== "open") return;
          }
          dc.send(buf.slice(off, Math.min(buf.byteLength, off + chunkSize)));
        }
      } catch {}
    });
  }

  function sendDcMiss(peer, reqId) {
    if (!peer || !peer.dc || peer.dc.readyState !== "open") return;
    peer.sendChain = (peer.sendChain || Promise.resolve()).then(() => {
      try {
        if (peer.dc && peer.dc.readyState === "open") {
          peer.dc.send(JSON.stringify({ t: "miss", id: reqId }));
        }
      } catch {}
    });
  }

  function setupDataChannel(peerId, dc) {
    const peer = state.p2pPeers.get(peerId);
    if (!peer) return;
    peer.dc = dc;
    peer.sendChain = Promise.resolve();
    dc.binaryType = "arraybuffer";
    try { dc.bufferedAmountLowThreshold = 256 * 1024; } catch {}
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
          } else if (msg.t === "miss" && msg.id) {
            const pending = state.p2pPendingReq.get(msg.id);
            if (pending) {
              state.p2pPendingReq.delete(msg.id);
              pending.resolve(null);
            }
          } else if (msg.t === "get" && msg.k) {
            const cached = state.p2pSegCache.get(msg.k);
            if (cached) {
              enqueueDcSegmentSend(peer, msg.id, msg.k, cached);
            } else if (state.isHost && typeof msg.k === "string" && msg.k.startsWith("/hls/")) {
              // Host serves HLS segments directly from 127.0.0.1 over WebRTC DataChannel (0 video bytes through Cloudflare Tunnel!)
              void fetch(window.location.origin + msg.k, { cache: "no-store" })
                .then(r => (r.ok ? r.arrayBuffer() : null))
                .then(ab => {
                  if (ab && ab.byteLength > 0) {
                    cacheSegmentBytes(msg.k, ab);
                    enqueueDcSegmentSend(peer, msg.id, msg.k, ab);
                  } else {
                    sendDcMiss(peer, msg.id);
                  }
                })
                .catch(() => sendDcMiss(peer, msg.id));
            } else {
              sendDcMiss(peer, msg.id);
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

  async function ensurePeerConnection(peerId, initiator, isHostPeer) {
    if (!peerId || peerId === state.viewerId) return null;
    let existing = state.p2pPeers.get(peerId);
    if (existing) {
      if (isHostPeer) existing.isHost = true;
      return existing;
    }
    const pc = new RTCPeerConnection(getRtcConfig());
    const peer = {
      pc,
      dc: null,
      have: new Set(),
      isHost: Boolean(isHostPeer || (state.hostPeerId && peerId === state.hostPeerId)),
      sendChain: Promise.resolve()
    };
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

  function requestSegmentFromPeer(peer, segKey, timeoutMs) {
    if (!peer || !peer.dc || peer.dc.readyState !== "open") return Promise.resolve(null);
    const reqId = Math.random().toString(36).slice(2, 10);
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        state.p2pPendingReq.delete(reqId);
        resolve(null);
      }, timeoutMs);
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

  async function tryFetchFromP2pPeer(segKey) {
    if (state.isHost) return null;
    if (state.snapshot && state.snapshot.p2pEnabled === false) return null;

    // Priority 1: Another VIEWER peer who already cached this segment (multiplies host upload capacity!)
    const viewerCandidates = [];
    let hostPeer = null;
    for (const [pid, peer] of state.p2pPeers) {
      if (!peer.dc || peer.dc.readyState !== "open") continue;
      if (peer.isHost || (state.hostPeerId && pid === state.hostPeerId)) {
        hostPeer = peer;
      } else if (peer.have.has(segKey)) {
        viewerCandidates.push(peer);
      }
    }

    if (viewerCandidates.length > 0) {
      const idx = (state.p2pRoundRobinIdx++) % viewerCandidates.length;
      const fromViewer = await requestSegmentFromPeer(viewerCandidates[idx], segKey, 1500);
      if (fromViewer && fromViewer.byteLength > 0) return fromViewer;
    }

    // Priority 2: Direct WebRTC DataChannel from HOST (0 video bytes through Cloudflare Tunnel!)
    if (hostPeer) {
      const fromHost = await requestSegmentFromPeer(hostPeer, segKey, 2800);
      if (fromHost && fromHost.byteLength > 0) return fromHost;
    }

    return null;
  }

  function createP2pLoaderClass() {
    const DefaultLoader = window.Hls.DefaultConfig.loader;
    return class P2pFragLoader extends DefaultLoader {
      load(context, config, callbacks) {
        const url = context && context.url ? String(context.url) : "";
        const isSeg = /\.(m4s|mp4|ts)(\?|$)/i.test(url);
        const isInitSeg = /init\.mp4(\?|$)/i.test(url);
        const key = segmentCacheKey(url);
        const trackBarrierBytes = byteLen => {
          if (byteLen > 0 && state.activeBarrier && !state.activeBarrier.readySent) {
            state.activeBarrier.bytesLoaded += byteLen;
            evaluateSyncBarrierProgress();
          } else if (byteLen > 0 && !isInitSeg && !state.rebuffering && waitingCard.style.display === "flex" && !isBarrierLocked()) {
            updateWaitingProgress(Math.min(92, (state.loadPct || 25) + 18));
          }
        };

        if (!isSeg || !state.snapshot || state.snapshot.p2pEnabled === false) {
          const origOk = callbacks.onSuccess;
          callbacks.onSuccess = (response, stats, ctx, networkDetails) => {
            if (isSeg && response && response.data && response.data.byteLength) {
              trackBarrierBytes(response.data.byteLength);
            }
            origOk(response, stats, ctx, networkDetails);
          };
          super.load(context, config, callbacks);
          return;
        }

        const origSuccess = callbacks.onSuccess;
        callbacks.onSuccess = (response, stats, ctx, networkDetails) => {
          if (response && response.data && response.data.byteLength) {
            state.p2pHttpBytes += response.data.byteLength;
            trackBarrierBytes(response.data.byteLength);
            if (state.isHost || state.p2pPeers.size > 0) {
              cacheSegmentBytes(key, response.data.slice(0));
            }
          }
          origSuccess(response, stats, ctx, networkDetails);
        };

        if (state.isHost || state.p2pPeers.size === 0) {
          super.load(context, config, callbacks);
          return;
        }

        tryFetchFromP2pPeer(key).then(buf => {
          if (buf && buf.byteLength > 0) {
            state.p2pSavedBytes += buf.byteLength;
            trackBarrierBytes(buf.byteLength);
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
    showWaitingOverlay(reason || "Códec incompatible · activando H.264 universal...", 30);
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

  video.addEventListener("error", () => {
    const hlsInfo = state.snapshot && state.snapshot.hls;
    if (hlsInfo && hlsInfo.mode !== "transcode-1080p") {
      void requestCompatTranscode("Error de decodificación · cambiando a H.264 universal...");
    }
  });

  // ============================================================================
  // YouTube IFrame Synchronized Player + SponsorBlock (Zero-Restreaming Mode)
  // ============================================================================
  let ytApiLoading = false;
  let ytSyncPlayer = null;
  let ytSyncVideoId = "";
  let ytSyncReady = false;
  let ytSyncTickTimer = null;
  let ytSponsorSegments = [];
  let ytLastHostSentSec = -1;
  let ytSuppressLocalEventsUntil = 0;
  let ytLastAppliedRev = 0;
  let ytLastAutoSeekAtMs = 0;

  function destroyYouTubeSyncPlayer() {
    if (ytSyncTickTimer) { clearInterval(ytSyncTickTimer); ytSyncTickTimer = null; }
    if (ytSyncPlayer) {
      try { ytSyncPlayer.destroy(); } catch {}
      ytSyncPlayer = null;
    }
    ytSyncVideoId = "";
    ytSyncReady = false;
    ytSponsorSegments = [];
    document.getElementById("ytSyncWrap")?.remove();
    stage.classList.remove("yt-sync-mode");
  }

  function loadYouTubeIframeApi(cb) {
    if (window.YT && typeof window.YT.Player === "function") {
      cb();
      return;
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try { if (typeof prev === "function") prev(); } catch {}
      cb();
    };
    if (!ytApiLoading) {
      ytApiLoading = true;
      const sc = document.createElement("script");
      sc.src = "https://www.youtube.com/iframe_api";
      sc.async = true;
      document.head.appendChild(sc);
    }
  }

  async function fetchSponsorBlockSegments(videoId) {
    ytSponsorSegments = [];
    try {
      const r = await fetch(
        "https://sponsor.ajay.app/api/skipSegments?videoID=" + encodeURIComponent(videoId) +
        "&categories=%5B%22sponsor%22%2C%22selfpromo%22%5D",
        { cache: "no-store" }
      );
      if (!r.ok) return;
      const arr = await r.json();
      if (Array.isArray(arr)) {
        ytSponsorSegments = arr
          .map(s => (Array.isArray(s.segment) && s.segment.length === 2 ? [Number(s.segment[0]), Number(s.segment[1])] : null))
          .filter(Boolean);
      }
    } catch {}
  }

  function syncYouTubeToSnapshot(snap, forceJump) {
    if (!ytSyncPlayer || !ytSyncReady || !snap || !snap.media || !snap.media.isYoutubeSync) return;
    const snapRev = Number(snap.revision || 0);
    const revChanged = snapRev > 0 && snapRev !== ytLastAppliedRev;
    if (!forceJump && !revChanged && state.isHost) return;
    if (!forceJump && Date.now() < ytSuppressLocalEventsUntil) return;
    ytLastAppliedRev = snapRev;
    try {
      const target = liveExpectedTime(snap);
      const cur = Number(ytSyncPlayer.getCurrentTime?.() || 0);
      const pState = ytSyncPlayer.getPlayerState?.();
      const targetPaused = Boolean(snap.paused);
      const baseRate = Number(snap.playbackRate || 1);
      const signedDiff = target - cur;
      const drift = Math.abs(signedDiff);
      state.lastLocalDriftMs = Math.round((cur - target) * 1000);

      if (targetPaused && pState === 1) {
        ytSuppressLocalEventsUntil = Date.now() + 900;
        ytSyncPlayer.pauseVideo?.();
      } else if (!targetPaused && pState !== 1 && pState !== 3) {
        ytSuppressLocalEventsUntil = Date.now() + 900;
        ytSyncPlayer.playVideo?.();
      }

      const now = Date.now();
      const canSeekNow = forceJump || revChanged || (now - ytLastAutoSeekAtMs >= 2600);

      if ((forceJump && drift > 0.35) || (revChanged && drift > 0.45) || (drift > 1.25 && canSeekNow)) {
        ytSuppressLocalEventsUntil = now + 1100;
        ytLastAutoSeekAtMs = now;
        if (Math.abs((ytSyncPlayer.getPlaybackRate?.() || 1) - baseRate) > 0.02) {
          ytSyncPlayer.setPlaybackRate?.(baseRate);
        }
        const compensated = Math.max(0, target + (targetPaused ? 0 : 0.16));
        ytSyncPlayer.seekTo?.(compensated, true);
        ytLastHostSentSec = compensated;
      } else if (!targetPaused && pState === 1 && drift > 0.22 && drift <= 1.25) {
        const step = drift > 0.60 ? 0.10 : 0.05;
        const desiredRate = Math.max(0.5, Math.min(2, Math.round((baseRate + (signedDiff > 0 ? step : -step)) * 20) / 20));
        if (Math.abs((ytSyncPlayer.getPlaybackRate?.() || 1) - desiredRate) > 0.01) {
          ytSyncPlayer.setPlaybackRate?.(desiredRate);
        }
        // If YouTube quantized the fractional rate back to baseRate, fall back to a crisp compensated seek
        const appliedRate = Number(ytSyncPlayer.getPlaybackRate?.() || baseRate);
        if (Math.abs(appliedRate - baseRate) < 0.02 && drift > 0.55 && canSeekNow) {
          ytSuppressLocalEventsUntil = now + 1100;
          ytLastAutoSeekAtMs = now;
          const compensated = Math.max(0, target + 0.16);
          ytSyncPlayer.seekTo?.(compensated, true);
          ytLastHostSentSec = compensated;
        }
      } else if (Math.abs((ytSyncPlayer.getPlaybackRate?.() || 1) - baseRate) > 0.02) {
        ytSyncPlayer.setPlaybackRate?.(baseRate);
      }
    } catch {}
  }

  function mountYouTubeSyncForSnapshot(snap) {
    const vid = snap && snap.media && snap.media.youtubeVideoId;
    if (!vid) return;
    stage.classList.add("yt-sync-mode");
    clearWaitingCard(true);
    try { if (!video.paused) video.pause(); } catch {}

    movieTitle.textContent = (snap.media && snap.media.title ? snap.media.title : "YouTube")
      + (snap.media && snap.media.subtitle ? (" - " + snap.media.subtitle) : "");
    if (topBackBtn) {
      topBackBtn.title = state.isHost ? L().topBackYouTubeTitle : L().topBackTitle;
    }
    updateHostLockUI();
    emitPresenceUpdate(true);

    // Do NOT destroy an active or in-flight mount for the same video when SSE snapshots arrive
    if (ytSyncVideoId === vid && (ytSyncPlayer || document.getElementById("ytSyncWrap"))) {
      if (ytSyncPlayer && ytSyncReady) syncYouTubeToSnapshot(snap, false);
      return;
    }

    destroyYouTubeSyncPlayer();
    stage.classList.add("yt-sync-mode");
    ytSyncVideoId = vid;
    void fetchSponsorBlockSegments(vid);

    const wrap = document.createElement("div");
    wrap.id = "ytSyncWrap";
    wrap.className = "yt-sync-wrap";

    // Create the YouTube embed iframe directly so video renders immediately even while iframe_api loads
    const frame = document.createElement("iframe");
    frame.id = "ytSyncFrame";
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen; accelerometer; gyroscope; clipboard-write";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    const startSec = Math.max(0, Math.floor(liveExpectedTime(snap)));
    frame.src = "https://www.youtube.com/embed/" + encodeURIComponent(vid)
      + "?enablejsapi=1&rel=0&modestbranding=1&playsinline=1"
      + "&autoplay=" + (snap.paused ? "0" : "1")
      + (startSec > 1 ? ("&start=" + startSec) : "")
      + "&origin=" + encodeURIComponent(location.origin);
    wrap.appendChild(frame);
    stage.insertBefore(wrap, stage.firstChild);

    loadYouTubeIframeApi(() => {
      if (ytSyncVideoId !== vid || !document.getElementById("ytSyncFrame")) return;
      if (ytSyncPlayer) return;
      ytSyncPlayer = new window.YT.Player("ytSyncFrame", {
        events: {
          onReady: () => {
            ytSyncReady = true;
            syncYouTubeToSnapshot(state.snapshot || snap, true);
          },
          onStateChange: ev => {
            if (!ytSyncPlayer || !ytSyncReady) return;
            if (Date.now() < ytSuppressLocalEventsUntil) return;
            const cur = Number(ytSyncPlayer.getCurrentTime?.() || 0);
            if (canControl()) {
              if (ev.data === 1) {
                ytLastHostSentSec = cur;
                ytSuppressLocalEventsUntil = Date.now() + 2000;
                void sendRoomAction("play", { timeSec: cur });
              } else if (ev.data === 2) {
                ytLastHostSentSec = cur;
                ytSuppressLocalEventsUntil = Date.now() + 2000;
                void sendRoomAction("pause", { timeSec: cur });
              }
            } else if (ev.data === 1 || ev.data === 2) {
              syncYouTubeToSnapshot(state.snapshot, true);
              showOsd(L().osdHostLocked, 1400);
            }
          }
        }
      });

      if (ytSyncTickTimer) clearInterval(ytSyncTickTimer);
      ytSyncTickTimer = setInterval(() => {
        if (!ytSyncPlayer || !ytSyncReady || !state.snapshot || !state.snapshot.media || !state.snapshot.media.isYoutubeSync) return;
        try {
          const cur = Number(ytSyncPlayer.getCurrentTime?.() || 0);
          const pState = ytSyncPlayer.getPlayerState?.();
          // SponsorBlock auto-skip
          if (pState === 1 && ytSponsorSegments.length > 0) {
            for (const [start, end] of ytSponsorSegments) {
              if (cur >= start && cur < end - 0.5) {
                ytSuppressLocalEventsUntil = Date.now() + 1200;
                ytSyncPlayer.seekTo?.(end, true);
                if (canControl()) void sendRoomAction("seek", { timeSec: end });
                showOsd("SponsorBlock", 1200);
                break;
              }
            }
          }
          if (canControl()) {
            if ((pState === 1 || pState === 2) && ytLastHostSentSec >= 0 && Math.abs(cur - ytLastHostSentSec) > 1.8 && Date.now() >= ytSuppressLocalEventsUntil) {
              ytSuppressLocalEventsUntil = Date.now() + 1800;
              void sendRoomAction("seek", { timeSec: cur });
            }
            ytLastHostSentSec = cur;
          } else {
            syncYouTubeToSnapshot(state.snapshot, false);
          }
        } catch {}
      }, 1000);
    });
  }

  function loadHlsForSnapshot(snap, forceReload) {
    if (snap && snap.media && snap.media.isYoutubeSync && snap.media.youtubeVideoId) {
      mountYouTubeSyncForSnapshot(snap);
      return;
    }
    if (ytSyncPlayer) destroyYouTubeSyncPlayer();

    if (!snap || !snap.hls || !snap.hls.ready) {
      showWaitingOverlay((snap && snap.hls && snap.hls.error) || "Preparando flujo de vídeo...", 14);
      return;
    }

    const nextMediaId = (snap.media && snap.media.id) || "";
    if (nextMediaId && state.lastMediaId && nextMediaId !== state.lastMediaId) {
      state.lastMediaId = nextMediaId;
      state.nextEpDismissedId = "";
      state.nextEpLoading = false;
      state.userTouchedSub = false;
      state.activeSubId = "off";
      state.activeEmbeddedSubIndex = null;
      state.subCues = [];
      state.lastCueHtml = "";
      if (subOverlay) subOverlay.style.display = "none";
      nextEpCard?.classList.remove("visible");
    } else if (nextMediaId) {
      state.lastMediaId = nextMediaId;
    }

    movieTitle.textContent = (snap.media && snap.media.title ? snap.media.title : "CinemaCord")
      + (snap.media && snap.media.subtitle ? (" - " + snap.media.subtitle) : "");
    syncLoadingBrand();
    updateHostLockUI();
    updateProgressUI();
    emitPresenceUpdate(true);
    void ensureOpenSubtitlesLoaded();

    const epoch = Number(snap.hls.epoch || 0);
    if (!forceReload && state.epochLoaded === epoch && (state.hls || state.directPlayUrl)) return;
    if (snap.hls.mode !== "transcode-1080p" && snap.hls.videoCodec && !probeBrowserCodecSupport(snap.hls.videoCodec, snap.hls.videoProfile, snap.hls.videoPixFmt)) {
      void requestCompatTranscode("Códec " + String(snap.hls.videoCodec).toUpperCase() + " no soportado · convirtiendo a H.264...");
      return;
    }
    state.epochLoaded = epoch;
    state.epochLoadedAtMs = Date.now();
    state.lastHlsReloadAtMs = Date.now();
    state.pendingHlsJump = null;
    state.hlsManifestParsed = false;
    state.consecutiveFragErrors = 0;
    if (!isBarrierLocked()) {
      showWaitingOverlay(L().connectingPlayback, 22, !forceReload);
    }

    captureFreezeFrame();
    if (state.hls) {
      try { state.hls.destroy(); } catch {}
      state.hls = null;
    }

    const startOffset = Number(snap.hls.startOffsetSec || 0);
    const localExpected = Math.max(0, liveExpectedTime(snap) - startOffset);
    const minAvail = Number(snap.hls.minAvailableSec || startOffset);
    const minLocalPos = minAvail > startOffset + 0.5 ? Math.max(0, (minAvail - startOffset) + 1.0) : 0;
    const safeStartPosition = Math.max(localExpected >= 1.5 ? localExpected : 0, minLocalPos);

    if (snap.hls.directMediaUrl) {
      state.directPlayUrl = snap.hls.directMediaUrl;
      video.src = state.directPlayUrl;
      video.onloadedmetadata = () => {
        if (localExpected > 0.5) {
          try { video.currentTime = localExpected; } catch {}
        }
        state.pendingSeekTarget = null;
        if (state.activeBarrier) {
          evaluateSyncBarrierProgress();
        } else {
          clearWaitingCard(false);
          syncVideoToSnapshot(true);
        }
        tryAutoSelectDefaultSubtitle();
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
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        maxBufferSize: 180 * 1000 * 1000,
        maxBufferHole: 0.6,
        nudgeOffset: 0.25,
        nudgeMaxRetry: 12,
        highBufferWatchdogPeriod: 1.2,
        startFragPrefetch: true,
        fragLoadingTimeOut: 22000,
        fragLoadingMaxRetry: 10,
        fragLoadingRetryDelay: 350,
        manifestLoadingMaxRetry: 10,
        manifestLoadingRetryDelay: 250,
        levelLoadingMaxRetry: 10,
        levelLoadingRetryDelay: 250,
        startPosition: safeStartPosition,
        loader: createP2pLoaderClass()
      });
      state.hls = hls;
      let netRecoveries = 0;
      let mediaRecoveries = 0;
      hls.loadSource(playlistUrl);
      hls.attachMedia(video);
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        state.hlsManifestParsed = true;
        state.pendingSeekTarget = null;
        if (state.activeBarrier) {
          try { video.pause(); } catch {}
          if (localExpected > 0.2) {
            try { video.currentTime = localExpected; } catch {}
          }
          evaluateSyncBarrierProgress();
        } else if (state.snapshot && state.snapshot.paused) {
          // Strictly preserve paused state (e.g. when entering or exiting PiP while paused!)
          try { video.pause(); } catch {}
          if (localExpected > 0.2) {
            try { video.currentTime = localExpected; } catch {}
          }
          updateWaitingProgress(75, L().loadingFrame);
          syncPlayStateUI();
          updateProgressUI();
        } else {
          updateWaitingProgress(65, L().loadingSegments);
          syncVideoToSnapshot(localExpected >= 4.0);
        }
        // Auto-select configured default subtitle if available, or refresh live embedded sub for new epoch
        if (state.activeEmbeddedSubIndex !== null) {
          setTimeout(() => { void refreshActiveEmbeddedSubtitle(); }, 600);
        } else {
          tryAutoSelectDefaultSubtitle();
        }
      });
      hls.on(HlsCtor.Events.FRAG_BUFFERED, () => {
        state.consecutiveFragErrors = 0;
        if (state.activeBarrier) {
          evaluateSyncBarrierProgress();
        } else if (state.rebuffering) {
          maybeFinishRebuffer();
        } else if (waitingCard.style.display === "flex" && !isBarrierLocked() && video.readyState >= 2 && getBufferedAheadAt(video.currentTime || 0) >= 2.0) {
          clearWaitingCard(false);
          syncVideoToSnapshot(false);
        } else if (!isBarrierLocked() && !state.rebuffering && state.snapshot && !state.snapshot.paused && video.paused && video.readyState >= 2) {
          // Ensure entering/exiting PiP while playing resumes seamlessly without pausing!
          syncVideoToSnapshot(false);
        }
      });
      hls.on(HlsCtor.Events.LEVEL_UPDATED, () => {
        if (state.pendingHlsJump !== null) {
          const target = state.pendingHlsJump;
          if (Number.isFinite(video.duration) && video.duration >= target - 0.5) {
            state.pendingHlsJump = null;
            try { video.currentTime = Math.min(video.duration - 0.1, target); } catch {}
            if (state.activeBarrier) {
              evaluateSyncBarrierProgress();
            } else if (state.rebuffering) {
              maybeFinishRebuffer();
            } else {
              clearWaitingCard(false);
              if (state.snapshot && !state.snapshot.paused && video.paused) {
                void video.play().catch(() => {});
              }
            }
          }
        }
      });
      hls.on(HlsCtor.Events.ERROR, (_ev, data) => {
        if (!data) return;
        const detailsStr = String(data.details || "");
        if (!data.fatal && (detailsStr === "bufferStalledError" || detailsStr === "bufferNudgeOnStall")) {
          if (getBufferedAheadAt(video.currentTime || 0) < 1.0 && !state.rebuffering && !isBarrierLocked() && !(state.snapshot && state.snapshot.paused)) {
            enterRebufferState(L().loadingBuf);
          } else {
            tryRecoverPlaybackStall();
          }
          return;
        }
        if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
          const httpCode = Number(data.response && data.response.code) || 0;
          const isFragErr = detailsStr === "fragLoadError" || detailsStr === "fragLoadTimeOut";
          // Explicit 410 Gone means the segment was pruned from RAM -> re-anchor immediately (host) or jump to live (guest)!
          if (isFragErr && httpCode === 410) {
            if (canControl()) {
              void requestSelfHealReanchor("pruned_410");
            } else {
              void syncStateFromServer(true);
            }
            return;
          }
          if (isFragErr && httpCode === 404) {
            state.consecutiveFragErrors = (state.consecutiveFragErrors || 0) + 1;
          }
          // If the host jumped/auto-recovered to a new epoch, old epoch segments/playlists return 404 — check /state for both host and guests
          const nowNetMs = Date.now();
          if (!state.lastNetStateSyncAtMs || nowNetMs - state.lastNetStateSyncAtMs >= 2500) {
            state.lastNetStateSyncAtMs = nowNetMs;
            void syncStateFromServer(!state.isHost);
          }
          if (isFragErr && httpCode === 404 && state.consecutiveFragErrors >= 3 && canControl() && !isBarrierLocked()) {
            void requestSelfHealReanchor("frag_404");
            return;
          }
        }
        if (!data.fatal) return;
        if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
          if (!state.rebuffering && !isBarrierLocked() && !(state.snapshot && state.snapshot.paused)) {
            enterRebufferState("Reconectando flujo...");
          }
          if (netRecoveries < 6) {
            netRecoveries += 1;
            setTimeout(() => {
              if (state.hls !== hls || state.sessionEnded || isBarrierLocked()) return;
              try {
                if (!state.hlsManifestParsed && state.snapshot && state.snapshot.hls && state.snapshot.hls.ready) {
                  loadHlsForSnapshot(state.snapshot, true);
                } else {
                  // Resume at current playback position (never -1, which resets to seg_00000 and hits pruned segments!)
                  const curPos = Math.max(0, Number(video.currentTime || 0));
                  hls.startLoad(curPos);
                }
              } catch {}
            }, 650);
          } else if (canControl()) {
            void requestSelfHealReanchor("fatal_net");
          }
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
    if (snap && snap.media && snap.media.isYoutubeSync && snap.media.youtubeVideoId) {
      syncYouTubeToSnapshot(snap, forceJump);
      return;
    }
    if (!snap || !snap.hls || !snap.hls.ready) return;

    const nowMs = Date.now();
    const baseRate = Number(snap.playbackRate || 1);
    speedBtn.classList.toggle("accent", Math.abs(baseRate - 1) > 0.02);

    if (isBarrierLocked()) {
      try { if (!video.paused) video.pause(); } catch {}
      const targetAbs = state.activeBarrier ? state.activeBarrier.targetSec : liveExpectedTime(snap);
      const localTarget = Math.max(0, targetAbs - getStartOffset());
      if (Number.isFinite(video.duration) && localTarget <= video.duration && Math.abs((video.currentTime || 0) - localTarget) > 0.8) {
        try { video.currentTime = localTarget; } catch {}
      }
      evaluateSyncBarrierProgress();
      syncPlayStateUI();
      updateProgressUI(targetAbs);
      return;
    }

    if (state.rebuffering) {
      if (snap.paused) {
        state.rebuffering = false;
        state.rebufferingStartedAtMs = 0;
        clearWaitingCard(false);
        try { if (!video.paused) video.pause(); } catch {}
        syncPlayStateUI();
        updateProgressUI();
        return;
      }
      if (!state.isHost) {
        const expectedRebuf = liveExpectedTime(snap);
        const curRebuf = currentAbsTime();
        const localRebufTarget = Math.max(0, expectedRebuf - getStartOffset());
        if (forceJump || (expectedRebuf - curRebuf > 10.0 && getBufferedAheadAt(localRebufTarget) >= 2.0)) {
          if (Number.isFinite(video.duration) && localRebufTarget <= video.duration) {
            try { video.currentTime = localRebufTarget; } catch {}
          }
        }
      }
      try { if (!video.paused) video.pause(); } catch {}
      if (!maybeFinishRebuffer()) {
        syncPlayStateUI();
        updateProgressUI();
        return;
      }
    }

    if (state.pendingSeekTarget !== null || (canControl() && nowMs < state.hostSuppressSyncUntil && !forceJump)) {
      if (Math.abs((video.playbackRate || 1) - baseRate) > 0.02) video.playbackRate = baseRate;
      updateProgressUI(state.pendingSeekTarget !== null ? state.pendingSeekTarget : undefined);
      return;
    }

    const expected = liveExpectedTime(snap);
    const cur = currentAbsTime();
    const signedDiff = expected - cur;
    const drift = Math.abs(signedDiff);
    state.lastLocalDriftMs = Math.round((cur - expected) * 1000);
    const localTarget = Math.max(0, expected - getStartOffset());
    const sinceEpochMs = Date.now() - state.epochLoadedAtMs;
    const isInitialSettle = sinceEpochMs < 4000 && localTarget < 5.0 && !forceJump;
    const skipHostForwardEdgeJump = Boolean(state.isHost && !forceJump && signedDiff > 0 && getBufferedAheadAt(localTarget) < 1.5);

    if (!isInitialSettle && !skipHostForwardEdgeJump && ((forceJump && drift > 0.35) || drift > 1.85)) {
      if (Math.abs((video.playbackRate || 1) - baseRate) > 0.01) video.playbackRate = baseRate;
      if (state.hls && !state.directPlayUrl) {
        try {
          if (Number.isFinite(video.duration) && localTarget <= Math.max(0, video.duration - 0.4)) {
            state.pendingHlsJump = null;
            video.currentTime = localTarget;
          } else if (forceJump || Date.now() - state.lastHlsReloadAtMs >= 6500) {
            state.lastHlsReloadAtMs = Date.now();
            state.pendingHlsJump = localTarget;
            if (state.hlsManifestParsed) {
              if (forceJump) {
                try { state.hls.stopLoad(); } catch {}
              }
              state.hls.startLoad(localTarget);
            }
            if (waitingCard.style.display === "flex") startStallRecovery();
          }
        } catch {}
      } else if (Number.isFinite(video.duration) && localTarget <= Math.max(0, video.duration + 0.5)) {
        try { video.currentTime = localTarget; } catch {}
      }
    } else if (!snap.paused && !video.paused && drift > 0.08 && drift <= 1.85) {
      // Proportional smooth PLL catch-up (preservesPitch enabled -> zero audio distortion, aligns to < 80ms)
      const delta = Math.min(0.10, Math.max(0.025, drift * 0.085));
      const nudge = signedDiff > 0
        ? Math.min(2, baseRate * (1 + delta))
        : Math.max(0.5, baseRate * (1 - delta));
      if (Math.abs((video.playbackRate || 1) - nudge) > 0.005) video.playbackRate = nudge;
    } else if (Math.abs((video.playbackRate || 1) - baseRate) > 0.005) {
      video.playbackRate = baseRate;
    }

    if (forceJump && drift <= 0.45 && video.readyState >= 2 && !isBarrierLocked() && !state.rebuffering) {
      clearWaitingCard(false);
    }

    if (snap.paused && !video.paused) {
      try { video.pause(); } catch {}
    } else if (!snap.paused && video.paused) {
      video.play().catch(() => {
        video.muted = true;
        syncVolumeUI();
        video.play().catch(() => {});
        showOsd(L().osdClickSound(Math.round((desiredVolume > 0.01 ? desiredVolume : 0.5) * 100)), 2400);
      });
    }
    syncPlayStateUI();
    updateProgressUI();
  }

  function fetchRoomState(tok) {
    return fetch("/api/room/" + encodeURIComponent(tok) + "/state", { cache: "no-store" });
  }

  function applySyncedSnapshot(snap, forceJump) {
    // If host is mid rapid-seek burst (350ms coalesce window), ignore stale snapshots from earlier clicks
    if (state.seekDebounceTimer !== null && !forceJump) return;
    const nextEpoch = Number((snap.hls && snap.hls.epoch) || 0);
    const prevRev = Number((state.snapshot && state.snapshot.revision) || 0);
    const hadBarrier = Boolean(state.activeBarrier || (state.snapshot && state.snapshot.syncBarrier));
    state.snapshot = snap;
    if (snap.health) updateStreamHealthUI(snap.health);
    if (Array.isArray(snap.viewerList)) {
      state.viewerList = snap.viewerList;
      if (viewerCountText) viewerCountText.textContent = String(Math.max(1, Number(snap.viewers || snap.viewerList.length || 1)));
      if (viewersFloat && viewersFloat.classList.contains("open")) renderViewersFloat();
    }
    state.lastSnapReceivedAtMs = performance.now();
    emitPresenceUpdate(false);

    if (snap.syncBarrier) {
      const isSameBarrierAlreadyArmed = Boolean(
        state.activeBarrier && state.activeBarrier.id === Number(snap.syncBarrier.id)
      );
      armSyncBarrier(snap.syncBarrier);
      updateHostLockUI(true);
      const needReload = !snap.hls || !snap.hls.ready || state.epochLoaded !== nextEpoch || (!state.hls && !state.directPlayUrl);
      if (needReload) {
        loadHlsForSnapshot(snap, true);
      } else if (!isSameBarrierAlreadyArmed) {
        // Only issue an in-epoch HLS seek on a genuinely NEW barrier whose manifest is already parsed!
        // Never call stopLoad()/startLoad() on a duplicate SSE+HTTP delivery of the same barrier 1ms after loadSource()!
        const localTarget = Math.max(0, Number(snap.syncBarrier.targetSec || 0) - getStartOffset());
        if (state.hls && !state.directPlayUrl) {
          if (state.hlsManifestParsed) {
            try {
              state.hls.stopLoad();
              video.currentTime = localTarget;
              state.hls.startLoad(localTarget);
            } catch {}
          }
        } else {
          try { video.currentTime = localTarget; } catch {}
        }
        evaluateSyncBarrierProgress();
      } else {
        evaluateSyncBarrierProgress();
      }
      return;
    }

    if (hadBarrier) {
      releaseSyncBarrierIfAny();
    } else {
      state.serverSeeking = false;
    }
    updateHostLockUI(true);
    tryAutoSelectDefaultSubtitle();
    if (!snap.hls || !snap.hls.ready || state.epochLoaded !== nextEpoch) {
      loadHlsForSnapshot(snap, false);
    } else if (forceJump || hadBarrier || Number(snap.revision || 0) !== prevRev) {
      syncVideoToSnapshot(Boolean(forceJump || hadBarrier));
    }
  }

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
        closedReason = (d && (d.reason || d.error)) || L().sessionEndedDefault;
      } else if (!res.ok) {
        return;
      } else {
        const snap = await res.json().catch(() => null);
        if (!snap) return;
        if (snap.closed) {
          closedReason = snap.reason || L().sessionEndedDefault;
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
      tdText.textContent = L().tdRoomText(state.snapshot.media.title);
    }
    const magnet = state.snapshot && state.snapshot.media && state.snapshot.media.magnetUri;
    if (tdCopyBtn && magnet) {
      tdCopyBtn.style.display = "inline-block";
      tdCopyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(magnet);
          tdCopyBtn.textContent = L().tdCopiedBtn;
        } catch {
          window.prompt(L().tdPrompt, magnet);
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
      + "&name=" + encodeURIComponent(state.viewerName || L().guest)
      + (state.viewerAvatar ? "&avatar=" + encodeURIComponent(state.viewerAvatar) : "")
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
        const d = JSON.parse(ev.data);
        if (d && d.health) updateStreamHealthUI(d.health);
        if (state.isHost) return;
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
          clearSyncBarrierLocal();
          try { video.pause(); } catch {}
          if (d && d.clearCache) {
            clearP2pSegmentCache();
            if (state.hls && !state.directPlayUrl) {
              try { state.hls.stopLoad(); } catch {}
            }
          }
          showWaitingOverlay("Saltando a " + fmtTime(sec) + " · limpiando caché...", 14, true);
          updateHostLockUI(false);
          syncPlayStateUI();
          updateProgressUI(sec);
        }
      } catch {}
    });

    es.addEventListener("barrier", ev => {
      state.lastSseEventAtMs = Date.now();
      try {
        const d = JSON.parse(ev.data);
        if (d && state.activeBarrier && state.activeBarrier.id === Number(d.id)) {
          state.activeBarrier.readyCount = Number(d.readyCount || 0);
          state.activeBarrier.totalCount = Math.max(1, Number(d.totalCount || 1));
          if (state.activeBarrier.readySent) {
            updateWaitingProgress(96, L().barrierSyncing(state.activeBarrier.readyCount, state.activeBarrier.totalCount));
          }
        }
      } catch {}
    });

    es.addEventListener("tick", ev => {
      state.lastSseEventAtMs = Date.now();
      try {
        if (state.isHost || isBarrierLocked()) return;
        const d = JSON.parse(ev.data);
        if (!d) return;
        const isYtMode = Boolean(state.snapshot && state.snapshot.media && state.snapshot.media.isYoutubeSync);
        if (!isYtMode && typeof d.epoch === "number" && d.epoch !== state.epochLoaded) {
          void syncStateFromServer(true);
          return;
        }
        if (!state.snapshot) return;
        state.snapshot.expectedTimeSec = Number(d.expectedTimeSec || 0);
        if (typeof d.serverNowMs === "number" && d.serverNowMs > 0) {
          state.snapshot.serverNowMs = d.serverNowMs;
        }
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
        applySyncedSnapshot(snap, false);
        if (state.activeMenu === "sub") renderOpenSubPopover();
      } catch {}
    });

    es.addEventListener("peers", ev => {
      try {
        const { peers, hostPeerId } = JSON.parse(ev.data);
        if (hostPeerId) state.hostPeerId = hostPeerId;
        for (const pid of (peers || [])) {
          void ensurePeerConnection(pid, state.viewerId < pid, Boolean(hostPeerId && pid === hostPeerId));
        }
      } catch {}
    });

    es.addEventListener("viewers", ev => {
      try {
        const d = JSON.parse(ev.data);
        if (d && Array.isArray(d.viewerList)) {
          state.viewerList = d.viewerList;
        }
        if (d && typeof d.viewers === "number" && state.snapshot) {
          state.snapshot.viewers = d.viewers;
          if (viewerCountText) viewerCountText.textContent = String(Math.max(1, d.viewers));
        }
        if (viewersFloat && viewersFloat.classList.contains("open")) renderViewersFloat();
        emitPresenceUpdate(true);
      } catch {}
    });

    es.addEventListener("peer_join", ev => {
      try {
        const { viewerId: pid, name, avatar, isHost: peerIsHost, viewers, viewerList } = JSON.parse(ev.data);
        if (Array.isArray(viewerList)) state.viewerList = viewerList;
        if (typeof viewers === "number" && state.snapshot) {
          state.snapshot.viewers = viewers;
          if (viewerCountText) viewerCountText.textContent = String(Math.max(1, viewers));
        }
        if (viewersFloat && viewersFloat.classList.contains("open")) renderViewersFloat();
        if (pid && peerIsHost) state.hostPeerId = pid;
        if (pid) void ensurePeerConnection(pid, state.viewerId < pid, Boolean(peerIsHost));
        showHostJoinToast({ viewerId: pid, name, avatar, isHost: Boolean(peerIsHost) });
        emitPresenceUpdate(true);
      } catch {}
    });

    es.addEventListener("peer_leave", ev => {
      try {
        const { viewerId: pid, viewers, viewerList } = JSON.parse(ev.data);
        if (Array.isArray(viewerList)) state.viewerList = viewerList;
        if (typeof viewers === "number" && state.snapshot) {
          state.snapshot.viewers = viewers;
          if (viewerCountText) viewerCountText.textContent = String(Math.max(1, viewers));
        }
        if (viewersFloat && viewersFloat.classList.contains("open")) renderViewersFloat();
        const p = state.p2pPeers.get(pid);
        if (p) {
          try { p.pc.close(); } catch {}
          state.p2pPeers.delete(pid);
        }
        emitPresenceUpdate(true);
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
      let reason = L().sessionEndedDefault;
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
      const isYtMode = Boolean(state.snapshot && state.snapshot.media && state.snapshot.media.isYoutubeSync);
      if (!state.isHost || state.pendingSeekTarget !== null || state.seeking) return;
      if (!isYtMode && state.epochLoaded <= 0) return;
      if (isYtMode && (!ytSyncPlayer || !ytSyncReady)) return;
      if (!isYtMode && waitingCard && waitingCard.style.display === "flex") return;
      const now = Date.now();
      if (!force && now - state.lastHostTickSentAtMs < 2400) return;
      state.lastHostTickSentAtMs = now;
      if (!isYtMode) state.lastHostTickEpoch = state.epochLoaded;
      const curTok = state.snapshot && state.snapshot.token;
      if (!curTok) return;
      const posSec = getActivePlaybackTimeSec();
      const isPausedNow = getActivePlaybackPaused();
      const headers = { "Content-Type": "application/json" };
      if (state.hostSecret) headers["X-Host-Secret"] = state.hostSecret;
      void fetch("/api/room/" + encodeURIComponent(curTok) + "/action", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "host_tick",
          timeSec: posSec,
          paused: isPausedNow,
          epoch: isYtMode ? 0 : state.epochLoaded,
          viewerId: state.viewerId,
          hostSecret: state.hostSecret
        })
      }).catch(() => {});
    };

    const reportViewerSync = force => {
      if (state.isHost || state.sessionEnded || !state.snapshot) return;
      const isYtMode = Boolean(state.snapshot.media && state.snapshot.media.isYoutubeSync);
      if (!isYtMode && (!state.snapshot.hls || !state.snapshot.hls.ready)) return;
      if (isYtMode && (!ytSyncPlayer || !ytSyncReady)) return;
      const now = Date.now();
      if (!force && now - state.lastViewerSyncSentAtMs < 2400) return;
      state.lastViewerSyncSentAtMs = now;
      const curTok = state.snapshot.token;
      if (!curTok) return;
      const posSec = getActivePlaybackTimeSec();
      const expectedSec = liveExpectedTime(state.snapshot);
      const localDriftMs = Math.round((posSec - expectedSec) * 1000);
      state.lastLocalDriftMs = localDriftMs;
      const syncState = getActiveSyncStateLabel(localDriftMs);
      const t0 = performance.now();
      const wall0 = Date.now();
      void fetch("/api/room/" + encodeURIComponent(curTok) + "/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "viewer_sync",
          viewerId: state.viewerId,
          timeSec: posSec,
          rttMs: typeof state.netRttMs === "number" ? Math.round(state.netRttMs) : undefined,
          syncState
        })
      })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!d || typeof d.serverNowMs !== "number") return;
          const rtt = Math.max(1, performance.now() - t0);
          state.netRttMs = Math.round(rtt);
          if (rtt <= state.serverClockBestRttMs * 1.35 || state.serverClockOffsetMs === null) {
            state.serverClockBestRttMs = Math.min(state.serverClockBestRttMs, rtt);
            const est = d.serverNowMs - (wall0 + rtt / 2);
            state.serverClockOffsetMs = state.serverClockOffsetMs === null
              ? est
              : (state.serverClockOffsetMs * 0.75 + est * 0.25);
          }
        })
        .catch(() => {});
    };

    // Initial NTP-style clock calibration (3 quick probes -> ~15ms accuracy) + periodic refresh
    void calibrateServerClock(3);
    clockCalibIntervalId = setInterval(() => {
      if (!state.sessionEnded) void calibrateServerClock(2);
    }, 45000);

    video.addEventListener("playing", () => {
      emitPresenceUpdate(true);
      if (state.isHost && state.snapshot && !state.snapshot.paused && state.lastHostTickEpoch !== state.epochLoaded) {
        void sendHostTick(true);
      } else if (!state.isHost) {
        reportViewerSync(true);
      }
    });
    video.addEventListener("pause", () => { emitPresenceUpdate(true); });
    video.addEventListener("seeked", () => { emitPresenceUpdate(true); if (!state.isHost) reportViewerSync(true); });
    video.addEventListener("loadedmetadata", () => { emitPresenceUpdate(true); });

    // Tight 600ms PLL drift alignment + throttled 2.5s host tick & viewer telemetry (works for HLS, direct & YouTube)
    syncIntervalId = setInterval(() => {
      if (state.sessionEnded || !state.snapshot) return;
      const isYtMode = Boolean(state.snapshot.media && state.snapshot.media.isYoutubeSync);
      if (!isYtMode && (!state.snapshot.hls || !state.snapshot.hls.ready)) return;
      updateStreamHealthUI(null);
      emitPresenceUpdate(false);
      if (state.isHost) {
        if (!getActivePlaybackPaused()) sendHostTick(false);
      } else {
        syncVideoToSnapshot(false);
        reportViewerSync(false);
      }
    }, 600);
    sseWatchIntervalId = setInterval(() => {
      if (state.sessionEnded) return;
      if (!roomEs || roomEs.readyState !== 1 || (Date.now() - state.lastSseEventAtMs > 10000)) {
        void syncStateFromServer(false);
      }
    }, 4000);
  }

  // Boot initial stream
  if (state.snapshot && state.snapshot.health) updateStreamHealthUI(state.snapshot.health);
  updateHostLockUI(false);
  loadHlsForSnapshot(state.snapshot);
})();
