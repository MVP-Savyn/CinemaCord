export type PluginLang = "es" | "en";

export const UI_LANG_STORAGE_KEY = "cinemacord_ui_lang";

export function normalizePluginLang(raw?: unknown): PluginLang {
    return String(raw || "").toLowerCase().startsWith("en") ? "en" : "es";
}

export function getInitialPluginLang(): PluginLang {
    try {
        const vcLang = (window as any)?.Vencord?.Settings?.plugins?.CinemaCord?.pluginLanguage
            ?? (window as any)?.Vencord?.Api?.Settings?.Settings?.plugins?.CinemaCord?.pluginLanguage;
        if (vcLang === "en" || vcLang === "es") return vcLang;
    } catch {}
    try {
        const stored = window.localStorage?.getItem(UI_LANG_STORAGE_KEY);
        if (stored === "en" || stored === "es") return stored;
    } catch {}
    return "es";
}

export function savePluginLang(lang: PluginLang) {
    try {
        window.localStorage?.setItem(UI_LANG_STORAGE_KEY, lang);
    } catch {}
}

export const SETTINGS_I18N: Record<PluginLang, {
    pluginDescription: string;
    descriptions: Record<string, string>;
    subDefaultOff: string;
    subDefaultPriority: string;
    subDefaultContainer: string;
    langNone: string;
}> = {
    es: {
        pluginDescription: "Stremio integrado en llamadas de voz de Discord con HLS/fMP4 multilingüe compartido y P2P directo para clientes.",
        descriptions: {
            pluginLanguage: "Idioma de la interfaz de CinemaCord (Español / English)",
            stremioServerUrl: "URL opcional de un servidor Stremio externo (vacío = motor BitTorrent nativo Rust integrado)",
            autoShareLinkInChat: "Publicar automáticamente el enlace 1-clic en el chat de la llamada al iniciar película",
            enableP2pSwarm: "Activar asistencia P2P WebRTC entre espectadores (recomendado para 5+ personas)",
            enableRichPresence: "Mostrar en tu perfil de Discord (Rich Presence) la película/serie, carátula, minuto actual, espectadores y botón para entrar",
            showNetworkHud: "Mostrar indicador discreto de red en el HUD del reproductor (P2P Directo / Relay TURN / Túnel, tráfico, FPS y latencia)",
            defaultSubtitleLanguage: "Idioma por defecto de los subtítulos seleccionados al iniciar (solo se activan cuando están disponibles)",
            languagePriority1: "Idioma de prioridad 1 para audio y subtítulos (si no existe en el archivo, se probará la prioridad 2 y si no el primer idioma del archivo)",
            languagePriority2: "Idioma de prioridad 2 para audio y subtítulos (alternativa si no existe la prioridad 1)",
            disableSubsIfPriority1Audio: "No activar subtítulos automáticamente si el archivo tiene pista de voz en el idioma de prioridad 1",
            turnServerUrl: "Servidor TURN opcional para redes con NAT estricto (ej. turn:openrelay.metered.ca:80 o tu propio coturn). Vacío = solo STUN público gratuito.",
            turnUsername: "Usuario del servidor TURN opcional (si lo requiere)",
            turnCredential: "Contraseña / credencial del servidor TURN opcional (si lo requiere)",
            allowHevcPassthrough: "Remux HEVC/H.265 sin recodificar vídeo (0% CPU vídeo; desactivar si alguien usa Firefox sin soporte HEVC)",
            safeHttpsOnly: "Modo Seguro (Solo HTTPS / Debrid): bloquea automáticamente enlaces P2P (magnet/torrent) y solo permite streams HTTPS directos o archivos locales",
            vpnGuardTorrents: "Guardia VPN para torrents: impide iniciar descargas BitTorrent P2P si no detecta una VPN activa en el sistema o el proxy VPN local",
            hideStremioLegalNotice: "Ocultar el aviso de responsabilidad legal al abrir Stremio"
        },
        subDefaultOff: "Desactivado (no activar automáticamente)",
        subDefaultPriority: "Según prioridad de idiomas (1 → 2)",
        subDefaultContainer: "Predeterminado del archivo de vídeo",
        langNone: "Ninguno"
    },
    en: {
        pluginDescription: "Integrated Stremio & local cinema in Discord voice calls with shared multi-audio HLS/fMP4 and client Direct P2P.",
        descriptions: {
            pluginLanguage: "CinemaCord interface language (Español / English)",
            stremioServerUrl: "Optional external Stremio server URL (empty = built-in native Rust BitTorrent engine)",
            autoShareLinkInChat: "Automatically post the 1-click invite link in the call chat when starting a movie",
            enableP2pSwarm: "Enable WebRTC P2P viewer swarm assistance (recommended for 5+ viewers)",
            enableRichPresence: "Show the movie/series, poster, current time, viewers and join button on your Discord profile (Rich Presence)",
            showNetworkHud: "Show compact network indicator on the player HUD (Direct P2P / TURN Relay / Tunnel, traffic, FPS and latency)",
            defaultSubtitleLanguage: "Default subtitle language selected on start (only enabled when available)",
            languagePriority1: "Priority 1 language for audio and subtitles (falls back to priority 2, then the first track in the file)",
            languagePriority2: "Priority 2 language for audio and subtitles (fallback when priority 1 is unavailable)",
            disableSubsIfPriority1Audio: "Do not auto-enable subtitles when the file already has a voice track in your priority 1 language",
            turnServerUrl: "Optional TURN server for strict NAT networks (e.g. turn:openrelay.metered.ca:80 or your own coturn). Empty = free public STUN only.",
            turnUsername: "Optional TURN server username (if required)",
            turnCredential: "Optional TURN server password / credential (if required)",
            allowHevcPassthrough: "Remux HEVC/H.265 without re-encoding video (0% video CPU; disable if someone uses Firefox without HEVC support)",
            safeHttpsOnly: "Safe Mode (HTTPS / Debrid Only): automatically blocks P2P links (magnet/torrent) and only allows direct HTTPS streams or local files",
            vpnGuardTorrents: "VPN Guard for torrents: prevents starting P2P BitTorrent downloads unless an active system VPN or local VPN proxy is detected",
            hideStremioLegalNotice: "Hide the legal responsibility notice when opening Stremio"
        },
        subDefaultOff: "Off (do not enable automatically)",
        subDefaultPriority: "Follow language priority (1 → 2)",
        subDefaultContainer: "Video file default track",
        langNone: "None"
    }
};

export const PLUGIN_STRINGS = {
    es: {
        guest: "Invitado",
        resize: "Redimensionar",
        showtimeTitle: "¡Empieza el cine!",
        sourceSection: "Fuente del contenido",
        stremioCardTitle: "Stremio (ventana integrada)",
        stremioCardBadge: "Catálogo online",
        stremioCardDesc: "Busca películas y series en Stremio Web. Se compartirá en la llamada por túnel Cloudflare.",
        localCardTitle: "Archivo local",
        localCardBadge: "Tu PC",
        localCardDesc: "Selecciona un vídeo de tu ordenador. Los espectadores lo verán por túnel Cloudflare.",
        activeHostSection: "Transmisión actual",
        activeViewerSection: "Sala actual",
        activeHostSub: "Termina la transmisión actual antes de iniciar otra nueva.",
        activeViewerSub: "Sal de la sala actual antes de iniciar una transmisión.",
        stopHostBtn: "Terminar transmisión",
        leaveRoomBtn: "Salir de la sala",
        closingBtn: "Cerrando…",
        toastSessionEnded: "Transmisión terminada · ya puedes iniciar otra.",
        toastLocalUnavailable: "CinemaCord: función nativa de archivo local no disponible.",
        toastPickerUnavailable: "CinemaCord: selector nativo no disponible.",
        toastLocalShareErr: "No se pudo compartir ese archivo local.",
        toastErrorPrefix: "Error en CinemaCord: ",
        toastDropPathErr: "CinemaCord: no se pudo leer la ruta del archivo. Usa 'Elegir archivo...' tras reiniciar Discord.",
        toastTunnelConnecting: "CinemaCord: conectando por túnel Cloudflare…",
        toastP2pConnected: "CinemaCord: conectado por P2P directo (torrent)",
        toastInviteSent: (title: string) => `Invitación enviada al chat (${title})`,
        toastLinkCopied: "Enlace de cine copiado al portapapeles (pégalo en el chat)",
        chatJoinLinkText: "¡Únete a ver!",
        chatPillTunnel: "Unirse al Modo Cine en llamada",
        chatPillP2p: "Unirse por P2P directo (aviso)",
        tileJoinBtn: "Unirse",
        tileJoinP2pBtn: "Ver aviso y unir",
        tileP2pBadge: "P2P directo (sin túnel)",
        voiceBtnTooltip: "CinemaCord — ¡Empieza el cine! (clic der. introducir URL)",
        chatBtnTooltip: "CinemaCord — ¡Empieza el cine! (clic der. introducir URL)",
        rpcViewersOne: "Viendo 1 persona",
        rpcViewersMany: (n: number) => `Viendo ${n} personas`,
        rpcPausedSuffix: " · En pausa",
        rpcJoinBtn: "Entrar a CinemaCord",
        connModalTitle: "¿Cómo quieres conectarte?",
        connModalHostLine: (title: string, host: string) => `«${title}» — host: ${host}`,
        connModalHint: "Túnel Cloudflare funciona en cualquier dispositivo y mantiene tu IP oculta. P2P directo descarga el torrent con el motor integrado de CinemaCord para ahorrar subida al host.",
        connTunnelTitle: "Túnel Cloudflare",
        connTunnelBadge: "Recomendado",
        connTunnelDesc: "El vídeo pasa por Cloudflare desde el host. Funciona en PC, Mac, web y móvil; tu IP no se expone.",
        connP2pTitle: "P2P directo (cliente)",
        connP2pBadge: "Torrent P2P",
        connP2pDesc: "Tu equipo descarga el torrent directamente con el motor Rust integrado de CinemaCord, sin consumir la subida del host.",
        p2pWarnTitle: "🧲 Aviso: Conexión en P2P directo (Torrent)",
        p2pWarnDesc: (title: string, host: string) =>
            `Has elegido P2P directo para «${title}» (host: ${host}). Tu equipo se conectará directamente al enjambre BitTorrent usando el motor nativo de CinemaCord sin pasar el vídeo por el túnel del host. Tu IP será visible en ese torrent.`,
        p2pConfirmBtn: "Conectarme al torrent",
        p2pConnectingBtn: "Conectando torrent…",
        p2pFallbackErr: "No se pudo conectar al torrent.",
        p2pConnectorUnavailable: "Conector Torrent Directo no disponible en esta build.",
        p2pStartErr: "No se pudo iniciar la reproducción local del torrent.",
        cancel: "Cancelar",
        urlModalTitle: "Abrir sala o stream por URL",
        urlModalDesc: "Pega un enlace de sala (/cinema/...) para unirte en la llamada, o una URL directa de vídeo / magnet para emitir como host.",
        urlModalPlaceholder: "https://.../cinema/...  o  C:\\Videos\\peli.mkv  o  magnet:?xt=...",
        urlPickFileBtn: "Elegir archivo...",
        urlOpenBtn: "Abrir",
        urlLoadingBtn: "Cargando...",
        urlExternalStreamTitle: "Stream externo",
        urlErrEmpty: "Introduce una URL o ruta de archivo válida.",
        urlErrNativeUnavailable: "Función nativa no disponible.",
        urlErrOpenFailed: "No se pudo abrir esa ruta o URL.",
        urlErrInvalidScheme: "Usa https://, magnet:?xt=... o una ruta local (C:\\...).",
        peekInvalidLink: "El enlace de sala no es válido.",
        peekSessionEnded: "Esa sesión ya terminó. Pide al host que comparta un enlace nuevo.",
        peekLinkExpired: "Ese enlace ya caducó o el túnel del host se cerró.",
        peekHttpErr: (status: number) => `No se pudo conectar a esa sala (HTTP ${status}).`,
        peekNotActive: "Ese enlace ya no corresponde a una sala activa de CinemaCord.",
        peekExpiredHttp: (status: number) => `Ese enlace ya caducó (HTTP ${status}).`,
        peekUnreachable: "No se pudo conectar a esa sala (el enlace probablemente ya caducó).",
        peekUnavailableFallback: "Esa sesión ya no está disponible. Pide al host que comparta un enlace nuevo.",
        // YouTube Watch Together
        youtubeModalTitle: "YouTube Watch Together",
        youtubeCardTitle: "YouTube",
        youtubeCardBadge: "Sin anuncios",
        youtubeCardDesc: "Buscar o pegar URL de YouTube",
        youtubeSearchPlaceholder: "Buscar en YouTube o pegar URL...",
        youtubeLoading: "Buscando...",
        youtubeNoResults: "Sin resultados",
        youtubeStarted: "¡YouTube iniciado! Reproduciendo en la llamada.",
        youtubeErrorLive: "Los directos de YouTube no son compatibles.",
        youtubeErrorExtract: "No se pudo obtener el vídeo. Intenta con otro enlace.",
        youtubeErrorRetry: "Reintentando... (intento {n}/4)",
        youtubeErrorPrivate: "El vídeo es privado, eliminado o restringido por edad.",
        stremioLegalTitle: "Aviso de uso responsable — Stremio",
        stremioLegalBody: "CinemaCord solo conecta con Stremio Web y metadatos oficiales (Cinemeta / OpenSubtitles) sin incluir addons de terceros. Úsalo únicamente con contenido libre de derechos (Dominio Público / Archive.org / Creative Commons), tus propios servidores multimedia (Jellyfin / Plex / Emby) o canales gratuitos autorizados. Eres responsable de los addons que añadas y de respetar la legislación de tu país.",
        stremioLegalContinue: "Continuar",
        stremioLegalDontShow: "No mostrar de nuevo"
    },
    en: {
        guest: "Guest",
        resize: "Resize",
        showtimeTitle: "Showtime!",
        sourceSection: "Content source",
        stremioCardTitle: "Stremio (built-in window)",
        stremioCardBadge: "Online catalog",
        stremioCardDesc: "Browse movies and shows in Stremio Web. Shared in the call via Cloudflare Tunnel.",
        localCardTitle: "Local file",
        localCardBadge: "Your PC",
        localCardDesc: "Pick a video from your computer. Viewers will watch via Cloudflare Tunnel.",
        activeHostSection: "Current stream",
        activeViewerSection: "Current room",
        activeHostSub: "End the current stream before starting a new one.",
        activeViewerSub: "Leave the current room before starting a stream.",
        stopHostBtn: "End stream",
        leaveRoomBtn: "Leave room",
        closingBtn: "Closing…",
        toastSessionEnded: "Stream ended · you can start a new one now.",
        toastLocalUnavailable: "CinemaCord: native local file feature is unavailable.",
        toastPickerUnavailable: "CinemaCord: native file picker is unavailable.",
        toastLocalShareErr: "Could not share that local file.",
        toastErrorPrefix: "CinemaCord error: ",
        toastDropPathErr: "CinemaCord: could not read the file path. Use 'Pick file...' after restarting Discord.",
        toastTunnelConnecting: "CinemaCord: connecting via Cloudflare Tunnel…",
        toastP2pConnected: "CinemaCord: connected via Direct P2P (torrent)",
        toastInviteSent: (title: string) => `Invite sent to chat (${title})`,
        toastLinkCopied: "Cinema link copied to clipboard (paste it in chat)",
        chatJoinLinkText: "Join to watch!",
        chatPillTunnel: "Join Cinema Mode in call",
        chatPillP2p: "Join via Direct P2P (notice)",
        tileJoinBtn: "Join",
        tileJoinP2pBtn: "View notice & join",
        tileP2pBadge: "Direct P2P (no tunnel)",
        voiceBtnTooltip: "CinemaCord — Showtime! (right-click to enter URL)",
        chatBtnTooltip: "CinemaCord — Showtime! (right-click to enter URL)",
        rpcViewersOne: "1 person watching",
        rpcViewersMany: (n: number) => `${n} people watching`,
        rpcPausedSuffix: " · Paused",
        rpcJoinBtn: "Join CinemaCord",
        connModalTitle: "How do you want to connect?",
        connModalHostLine: (title: string, host: string) => `“${title}” — host: ${host}`,
        connModalHint: "Cloudflare Tunnel works on any device and keeps your IP hidden. Direct P2P downloads the torrent with CinemaCord's built-in engine to save the host's upload bandwidth.",
        connTunnelTitle: "Cloudflare Tunnel",
        connTunnelBadge: "Recommended",
        connTunnelDesc: "Video streams from the host through Cloudflare. Works on PC, Mac, web and mobile; your IP stays private.",
        connP2pTitle: "Direct P2P (client)",
        connP2pBadge: "P2P Torrent",
        connP2pDesc: "Your PC downloads the torrent directly using CinemaCord's built-in Rust engine without using the host's upload.",
        p2pWarnTitle: "🧲 Notice: Direct P2P Connection (Torrent)",
        p2pWarnDesc: (title: string, host: string) =>
            `You chose Direct P2P for “${title}” (host: ${host}). Your PC will connect directly to the BitTorrent swarm using CinemaCord's native engine without routing video through the host tunnel. Your IP will be visible in that torrent.`,
        p2pConfirmBtn: "Connect to torrent",
        p2pConnectingBtn: "Connecting to torrent…",
        p2pFallbackErr: "Could not connect to the torrent.",
        p2pConnectorUnavailable: "Direct Torrent connector is unavailable in this build.",
        p2pStartErr: "Could not start local torrent playback.",
        cancel: "Cancel",
        urlModalTitle: "Open room or stream by URL",
        urlModalDesc: "Paste a room link (/cinema/...) to join in the call, or a direct video URL / magnet link to stream as host.",
        urlModalPlaceholder: "https://.../cinema/...  or  C:\\Videos\\movie.mkv  or  magnet:?xt=...",
        urlPickFileBtn: "Pick file...",
        urlOpenBtn: "Open",
        urlLoadingBtn: "Loading...",
        urlExternalStreamTitle: "External stream",
        urlErrEmpty: "Enter a valid URL or file path.",
        urlErrNativeUnavailable: "Native feature unavailable.",
        urlErrOpenFailed: "Could not open that path or URL.",
        urlErrInvalidScheme: "Use https://, magnet:?xt=... or a local path (C:\\...).",
        peekInvalidLink: "The room link is not valid.",
        peekSessionEnded: "That session has ended. Ask the host to share a new link.",
        peekLinkExpired: "That link has expired or the host tunnel closed.",
        peekHttpErr: (status: number) => `Could not connect to that room (HTTP ${status}).`,
        peekNotActive: "That link no longer points to an active CinemaCord room.",
        peekExpiredHttp: (status: number) => `That link has expired (HTTP ${status}).`,
        peekUnreachable: "Could not connect to that room (the link has probably expired).",
        peekUnavailableFallback: "That session is no longer available. Ask the host to share a new link.",
        // YouTube Watch Together
        youtubeModalTitle: "YouTube Watch Together",
        youtubeCardTitle: "YouTube",
        youtubeCardBadge: "Ad-free",
        youtubeCardDesc: "Search or paste YouTube URL",
        youtubeSearchPlaceholder: "Search YouTube or paste URL...",
        youtubeLoading: "Searching...",
        youtubeNoResults: "No results",
        youtubeStarted: "YouTube started! Playing in the call.",
        youtubeErrorLive: "YouTube live streams are not supported.",
        youtubeErrorExtract: "Could not fetch video. Try another link.",
        youtubeErrorRetry: "Retrying... (attempt {n}/4)",
        youtubeErrorPrivate: "Video is private, deleted, or age-restricted.",
        stremioLegalTitle: "Responsible Use Notice — Stremio",
        stremioLegalBody: "CinemaCord only connects to Stremio Web and official metadata (Cinemeta / OpenSubtitles) without bundling any third-party addons. Use it exclusively with public-domain / Creative Commons content (e.g. Archive.org), your own personal media server (Jellyfin / Plex / Emby), or authorized free streams. You are solely responsible for any addons you install and for complying with local copyright laws.",
        stremioLegalContinue: "Continue",
        stremioLegalDontShow: "Don't show again"
    }
} as const;
