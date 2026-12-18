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
4. **YouTube Watch Together:** Catálogo integrado dentro de CinemaCord con sesión aislada de una sola cuenta y sincronización compartida en tiempo real.

---

## Sincronización de alta precisión (NTP + PLL)

Para evitar que un espectador vea segundos por delante o por detrás de otro, CinemaCord v0.4.0 implementa un motor de sincronización en cuatro capas entre el sidecar Rust (`daemon/`) y el reproductor (`watch/player.js`):

1. **Calibración de reloj estilo NTP (`GET /api/room/{token}/clock`):**
   - Al entrar en la sala lanza una ráfaga inicial de 3 sondas rápidas (`calibrateServerClock(3)`) y selecciona la muestra con menor RTT para estimar el desfase de reloj frente al servidor (precisión típica de ~15 ms).
   - Recalibra periódicamente con 2 sondas y suavizado exponencial ponderado por RTT (`0.65 / 0.35`, y `0.75 / 0.25` aprovechando los RTT de la telemetría).
2. **Ajuste proporcional suave (PLL) sin distorsión de audio:**
   - Mantiene activo `preservesPitch` (`webkitPreservesPitch` / `mozPreservesPitch`) para corregir el desfase variando ligeramente la velocidad sin alterar el tono de las voces.
   - **Banda muerta (`≤ 80 ms`):** el espectador ya está alineado; no se toca la velocidad.
   - **Corrección proporcional (`80 ms < drift ≤ 1.85 s`):** ajusta `playbackRate` suavemente con `delta = clamp(drift × 0.085, 0.025, 0.10)` (limitado entre `0.5×` y `2.0×`) hasta clavar la posición por debajo de `80 ms`.
   - **Salto directo (`drift > 1.85 s` o `forceJump`):** seek inmediato / `hls.startLoad(localTarget)` para no arrastrar retrasos grandes.
3. **Telemetría de desfase por espectador (`viewer_sync`):**
   - Todos los espectadores reportan su posición, RTT (`rtt_ms`) y estado (`sync_state`) al daemon Rust mediante la acción `viewer_sync`.
   - El servidor calcula el `drift_ms` exacto respecto al reloj de la sala, actualiza el perfil del espectador y difunde el estado por SSE con *throttling* (`last_viewer_sync_bcast_ms`).
   - El panel de espectadores muestra insignias en tiempo real (`✓ Sinc.`, `±0.4s`, `Búfer`).
4. **Coalescing de seeks y modo YouTube:**
   - Los saltos rápidos del host se agrupan en una ventana de `350 ms` para ignorar *snapshots* antiguos.
   - En YouTube Watch Together, el host emite `host_tick` con compensación de latencia para alinear el reproductor embebido igual que el vídeo nativo.

---

## Características principales

- **Integración inteligente según el tipo de llamada:**
  - En **canales de voz de servidor**, se monta como un mosaico nativo dentro del grid de participantes.
  - En **llamadas privadas / DM y grupos pequeños**, el overlay sobre el avatar del usuario está completamente purgado (`isPrivateDmCallActive()`), abriendo automáticamente una vista **Picture-in-Picture** flotante, arrastrable y redimensionable dentro de Discord.
- **Inicio de sesión real y aislado en YouTube:**
  - Sustituye el escaneo masivo de `yt-dlp --cookies-from-browser` por una ventana limpia y dedicada de Chromium usando CDP (`Storage.getCookies` + `Browser.close`), solo para una única cuenta.
  - Reutiliza la ventana caliente (`youtubeWin`) para abrir el catálogo al instante cuando ya existe sesión activa, sin robar el foco antes de tiempo ni importar cookies previas.
  - El botón de retroceder (`<`) en el reproductor de YouTube cierra limpiamente el stream/sala actual y devuelve al usuario al catálogo de forma instantánea (`back-youtube`).
- **Interfaz limpia:** se eliminó el botón redundante de sacar la ventana en la barra superior (`popoutBtn`), conservando únicamente el botón de Picture-in-Picture (`pipBtn`) en la barra inferior.
- **Pipeline adaptativo (`Direct Play / Remux / GPU`):**
  - *Direct Play* sin recodificación cuando el navegador soporta el códec (`0% CPU`).
  - *Remux* `-c:v copy` alineado exactamente a *keyframes*.
  - Transcodificación acelerada por hardware (`NVENC`, `QSV`, `AMF`) con fallback a `libx264`.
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
