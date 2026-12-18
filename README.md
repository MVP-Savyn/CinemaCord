# CinemaCord

Add-on no destructivo para **Vencord** y **Equicord** que integra **Stremio** y reproducción de archivos locales directamente dentro de las llamadas de voz de Discord, con audio/subtítulos sincronizados, OpenSubtitles y encadenado automático.

- **Web y guía interactiva (GitHub Pages):** https://mvp-savyn.github.io/CinemaCord/
- **Documentación técnica:** https://mvp-savyn.github.io/CinemaCord/docs.html
- **Última versión (Releases):** https://github.com/MVP-Savyn/CinemaCord/releases/latest

---

## Descarga e instalación

Todos los enlaces apuntan siempre a la última release publicada:

| Plataforma | Instalador / Método | Descarga directa |
| --- | --- | --- |
| **Windows** | Instalador gráfico `.exe` (Inno Setup 6) | [CinemaCord-Installer.exe](https://github.com/MVP-Savyn/CinemaCord/releases/latest/download/CinemaCord-Installer.exe) |
| **macOS** | Paquete `.pkg` Universal (Apple Silicon & Intel) | [CinemaCord-macOS-Installer.pkg](https://github.com/MVP-Savyn/CinemaCord/releases/latest/download/CinemaCord-macOS-Installer.pkg) |
| **Linux (Universal)** | Script unificado (Debian, Arch, Fedora, Flatpak) | [install.sh](https://mvp-savyn.github.io/CinemaCord/install.sh) |
| **Linux (.deb / .rpm)** | Paquetes nativos | [CinemaCord-Linux.deb](https://github.com/MVP-Savyn/CinemaCord/releases/latest/download/CinemaCord-Linux.deb) · [CinemaCord-Linux.rpm](https://github.com/MVP-Savyn/CinemaCord/releases/latest/download/CinemaCord-Linux.rpm) |
| **Portable** | Bundle del add-on (`.zip`) | [CinemaCord-Addon.zip](https://github.com/MVP-Savyn/CinemaCord/releases/latest/download/CinemaCord-Addon.zip) |

Instalación en un comando en Linux:

```bash
curl -fsSL https://mvp-savyn.github.io/CinemaCord/install.sh | bash
```

Los instaladores detectan Discord / PTB / Canary y encadenan `CinemaCord` sobre tu instalación existente de **Vencord**, **Equicord** o **DiscordP2P** sin modificar sus archivos base.

---

## Modos de reproducción

1. **Archivo local (El mejor):** Selecciona o arrastra un vídeo (`MKV`, `MP4`, `AVI`, etc.) directamente sobre la llamada de voz en Discord para reproducirlo al instante mediante Túnel Cloudflare y OpenSubtitles automático.
2. **Stremio · Túnel Cloudflare (Más segura):** Retransmite desde tu PC; compatible con clientes de PC, navegador web y móvil Android sin instalar plugins.
3. **Stremio · P2P directo (Más rápida):** Comparte la información del torrent y eventos de sincronización; cada espectador con CinemaCord en PC descarga el torrent directamente y carga sus propios OpenSubtitles.

---

## Características principales

- **Mosaico nativo en llamada:** Aparece como un participante más dentro del grid de la llamada, con opción de maximizar o modo **PiP** arrastrable/redimensionable.
- **Pipeline adaptativo (`Direct Play / Remux / GPU`):**
  - *Direct Play* sin recodificación cuando el navegador soporta el códec (`0% CPU`).
  - *Remux* `-c:v copy` alineado exactamente a *keyframes*.
  - Transcodificación acelerada por hardware (`NVENC`, `QSV`, `AMF`) con fallback a `libx264`.
- **Sincronización Watch Together:** Play/pause, velocidad y saltos sincronizados mediante SSE/HTTP entre el host y todos los espectadores.
- **Subtítulos avanzados:** Detección automática por hash de 64 bits de OpenSubtitles v3, ajuste de desfase (`±0.1s`), tamaño y posición en tiempo real.

---

## Uso legal de Stremio y aviso de responsabilidad

CinemaCord **no incluye ni preinstala addons de terceros**. De fábrica solo se conecta con la interfaz web oficial de Stremio y sus endpoints públicos de metadatos y subtítulos (`Cinemeta` y `OpenSubtitles v3`).

Para utilizar la integración de Stremio dentro de los límites legales:
- **Contenido en Dominio Público / Creative Commons:** addons de **Internet Archive / Public Domain Movies**, **PeerTube** o películas libres (p. ej. proyectos de Blender Foundation) servidos por HTTPS o torrent legal.
- **Tu propio servidor multimedia personal:** addons puente hacia tu biblioteca privada en **Jellyfin**, **Plex** o **Emby**.
- **Canales abiertos y gratuitos autorizados:** emisiones libres en abierto (TDT pública / FAST gratuitos / NASA TV) que sirvan streams HLS/HTTPS directos.
- **Controles de seguridad integrados:** en los ajustes del plugin puedes activar **Modo Seguro (Solo HTTPS / Debrid)** para bloquear automáticamente enlaces P2P (`magnet:` / `.torrent`), y **Guardia VPN para torrents** para impedir descargas P2P sin una VPN activa.

> **Aviso:** Cada usuario es único responsable de los addons externos que instale en su cuenta de Stremio y del cumplimiento de la legislación sobre derechos de autor vigente en su país al reproducir o compartir contenido.

---

## Compilación desde el código fuente

Requiere **Node.js 20+**:

```bash
npm install
npm run typecheck
npm run build:addon
```

Esto genera el bundle listo en `release-out/addon-dist/`. Para empaquetar en Windows (Inno Setup 6):

```bash
npm run build:win
```

Los instaladores de macOS (`installer/macos/build-macos-pkg.sh`), Linux (`installer/linux/build-linux-pkgs.sh`) y Windows se compilan automáticamente en cada tag `v*` mediante [`.github/workflows/release-installers.yml`](.github/workflows/release-installers.yml).
