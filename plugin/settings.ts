import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const LANGUAGE_CHOICES = [
    { label: "Español", value: "Español" },
    { label: "English (Inglés)", value: "English" },
    { label: "Català", value: "Català" },
    { label: "Euskara", value: "Euskara" },
    { label: "Galego", value: "Galego" },
    { label: "Português", value: "Português" },
    { label: "Français", value: "Français" },
    { label: "Deutsch (Alemán)", value: "Deutsch" },
    { label: "Italiano", value: "Italiano" },
    { label: "日本語 (Japonés)", value: "日本語" },
    { label: "한국어 (Coreano)", value: "한국어" },
    { label: "中文 (Chino)", value: "中文" },
    { label: "Русский (Ruso)", value: "Русский" },
    { label: "العربية (Árabe)", value: "العربية" },
    { label: "Nederlands", value: "Nederlands" },
    { label: "Polski", value: "Polski" },
    { label: "Română", value: "Română" },
    { label: "Svenska", value: "Svenska" },
    { label: "Türkçe", value: "Türkçe" },
    { label: "Українська", value: "Українська" },
    { label: "Čeština", value: "Čeština" },
    { label: "Dansk", value: "Dansk" },
    { label: "Ελληνικά", value: "Ελληνικά" },
    { label: "Suomi", value: "Suomi" },
    { label: "עברית", value: "עברית" },
    { label: "Magyar", value: "Magyar" },
    { label: "Norsk", value: "Norsk" },
    { label: "Indonesia", value: "Indonesia" },
    { label: "ไทย", value: "ไทย" },
    { label: "Tiếng Việt", value: "Tiếng Việt" }
] as const;

export const settings = definePluginSettings({
    stremioServerUrl: {
        type: OptionType.STRING,
        description: "URL del motor local de Stremio en el host",
        default: "http://127.0.0.1:11470"
    },
    autoShareLinkInChat: {
        type: OptionType.BOOLEAN,
        description: "Publicar automáticamente el enlace 1-clic en el chat de la llamada al iniciar película",
        default: true
    },
    enableP2pSwarm: {
        type: OptionType.BOOLEAN,
        description: "Activar asistencia P2P WebRTC entre espectadores (recomendado para 5+ personas)",
        default: true
    },
    enableRichPresence: {
        type: OptionType.BOOLEAN,
        description: "Mostrar en tu perfil de Discord (Rich Presence) la película/serie, carátula, minuto actual, espectadores y botón para entrar",
        default: true
    },
    showNetworkHud: {
        type: OptionType.BOOLEAN,
        description: "Mostrar indicador discreto de red en el HUD del reproductor (P2P Directo / Relay TURN / Túnel, tráfico, FPS y latencia)",
        default: false
    },
    defaultSubtitleLanguage: {
        type: OptionType.SELECT,
        description: "Idioma por defecto de los subtítulos seleccionados al iniciar (solo se activan cuando están disponibles)",
        options: [
            { label: "Desactivado (no activar automáticamente)", value: "off", default: true },
            { label: "Según prioridad de idiomas (1 → 2)", value: "priority" },
            { label: "Predeterminado del archivo de vídeo", value: "container" },
            ...LANGUAGE_CHOICES.map(o => ({ label: o.label, value: o.value }))
        ]
    },
    languagePriority1: {
        type: OptionType.SELECT,
        description: "Idioma de prioridad 1 para audio y subtítulos (si no existe en el archivo, se probará la prioridad 2 y si no el primer idioma del archivo)",
        options: [
            { label: "Ninguno", value: "none" },
            ...LANGUAGE_CHOICES.map(o => ({
                label: o.label,
                value: o.value,
                ...(o.value === "Español" ? { default: true } : {})
            }))
        ]
    },
    languagePriority2: {
        type: OptionType.SELECT,
        description: "Idioma de prioridad 2 para audio y subtítulos (alternativa si no existe la prioridad 1)",
        options: [
            { label: "Ninguno", value: "none" },
            ...LANGUAGE_CHOICES.map(o => ({
                label: o.label,
                value: o.value,
                ...(o.value === "English" ? { default: true } : {})
            }))
        ]
    },
    disableSubsIfPriority1Audio: {
        type: OptionType.BOOLEAN,
        description: "No activar subtítulos automáticamente si el archivo tiene pista de voz en el idioma de prioridad 1",
        default: true
    },
    turnServerUrl: {
        type: OptionType.STRING,
        description: "Servidor TURN opcional para redes con NAT estricto (ej. turn:openrelay.metered.ca:80 o tu propio coturn). Vacío = solo STUN público gratuito.",
        default: ""
    },
    turnUsername: {
        type: OptionType.STRING,
        description: "Usuario del servidor TURN opcional (si lo requiere)",
        default: ""
    },
    turnCredential: {
        type: OptionType.STRING,
        description: "Contraseña / credencial del servidor TURN opcional",
        default: ""
    },
    allowHevcPassthrough: {
        type: OptionType.BOOLEAN,
        description: "Remux HEVC/H.265 sin recodificar vídeo (0% CPU vídeo; desactivar si alguien usa Firefox sin soporte HEVC)",
        default: true
    },
    cloudflareTunnelName: {
        type: OptionType.STRING,
        description: "Túnel autenticado de Cloudflare (opcional). Nombre del túnel; CinemaCord lo crea solo si no existe. Requiere 'Iniciar sesión' en Cloudflare.",
        default: ""
    },
    cloudflareHostname: {
        type: OptionType.STRING,
        description: "Dominio público del túnel autenticado (opcional, p. ej. cine.tudominio.com). El dominio debe estar añadido a tu cuenta gratuita de Cloudflare; el DNS se crea automáticamente.",
        default: ""
    }
});
