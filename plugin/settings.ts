import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    stremioServerUrl: {
        type: OptionType.STRING,
        description: "URL del motor local de Stremio en el host",
        default: "http://127.0.0.1:11470"
    },
    autoManageStremioService: {
        type: OptionType.BOOLEAN,
        description: "Arrancar automáticamente Stremio Service al abrir CinemaCord y cerrarlo al terminar la sala",
        default: true
    },
    autoStartTunnel: {
        type: OptionType.BOOLEAN,
        description: "Iniciar automáticamente el túnel público de Cloudflare al abrir una sala de cine",
        default: true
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
    allowHevcPassthrough: {
        type: OptionType.BOOLEAN,
        description: "Remux HEVC/H.265 sin recodificar vídeo (0% CPU vídeo; desactivar si alguien usa Firefox sin soporte HEVC)",
        default: true
    },
    defaultStreamMode: {
        type: OptionType.STRING,
        description: "Último modo elegido por el host: tunnel o torrent-direct",
        default: "tunnel"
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
