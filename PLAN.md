# CinemaCord — Plan de Arquitectura y Diseño

> Documento de contexto para iniciar el desarrollo de **CinemaCord** dentro de `D:\PROJECTS\SavinCord\CinemaCord`.
> Proyecto hermano de **DiscordP2P** (`D:\PROJECTS\SavinCord\DiscordP2P`), reutilizando su base probada de túneles Cloudflare, reproductor web estilo mpv, transcodificación FFmpeg y Watch Together.

---

## 1. Objetivo del Proyecto
Crear un **Modo Cine integrado en llamadas de voz de Discord** impulsado por el catálogo de **Stremio** del host:
- El **host** (que tiene Stremio instalado) elige una película o episodio desde su catálogo de Stremio dentro de Discord.
- Los **invitados con el plugin** (Vencord / Equicord) ven el cine **incrustado directamente dentro de la vista de llamada de voz de Discord** (al lado de las cámaras, estilo Activity).
- Los **invitados sin el plugin ni Stremio** reciben un enlace en el chat de la llamada y entran al reproductor web sincronizado en **1 clic**, sin instalar Stremio ni addons y sin exponer su IP a torrents.

---

## 2. Arquitectura de Streaming (20+ personas sin tirones, 10 GB y 40 GB 4K)

### A) Pipeline único HLS/fMP4 compartido (1 solo FFmpeg en el host)
- El host lee el stream local de Stremio (`http://127.0.0.1:11470`) una sola vez y ejecuta **un único proceso FFmpeg** compartido para toda la sala.
- Genera segmentos fMP4/HLS cortos (4 segundos) en un ring buffer en RAM:
  - **Fuentes ligeras (≤ 12 Mbps, p. ej. 1080p ~10 GB)**: **remux directo (0% CPU)** cuando el códec es compatible con navegadores.
  - **Fuentes pesadas (p. ej. 4K de 40 GB / 2h)**: **tope automático a 1080p de alta calidad (~6–8 Mbps)** con aceleración por hardware (`NVENC` / `QSV` / `AMF` y fallback `x264`), evitando saturar el túnel o la subida doméstica.
- **Seek fluido**: cuando el host adelanta o retrocede, el FFmpeg único reinicia con fast input seek (`-ss` antes de `-i`) y emite un evento instantáneo por WebSocket/SSE para resincronizar a todos los clientes.

### B) Modo Cine Multilingüe bajo demanda (audio y subtítulos independientes)
- En HLS (`hls.js`), el vídeo y cada pista de audio van en playlists separadas (`#EXT-X-MEDIA:TYPE=AUDIO`) alineadas exactamente al mismo timeline PTS/DTS:
  - **1 única pista de vídeo** compartida por los 20 usuarios.
  - **Pistas de audio bajo demanda**: cada cliente **solo descarga la pista de audio que ha seleccionado** (0 bytes enviados por red para pistas que nadie está usando). Al cambiar de idioma a mitad de película, `hls.js` descarga únicamente el segmento de 4s correspondiente al segundo actual sin desincronización A/V.
  - **Subtítulos independientes**: pistas embebidas del contenedor + addons de subtítulos de Stremio + OpenSubtitles (`.vtt` ligeros ~50 KB), con tamaño, posición y sincronización propios por espectador.

### C) Asistencia P2P entre espectadores (WebRTC Swarm)
- Como todos los espectadores ven exactamente los mismos segmentos de 4s al mismo tiempo, los clientes comparten entre sí los segmentos ya descargados por **WebRTC DataChannels** (estilo `p2p-media-loader`).
- El host solo sube cada segmento 2–3 veces aunque haya 20–30 espectadores en la llamada, eliminando cuellos de botella de subida y minimizando peticiones a través del túnel Cloudflare.

---

## 3. Diseño Visual
- **Estética minimalista oscura** (sin recuadros recargados, tipografía limpia, controles suaves).
- **Paleta de color principal**: **acento azul eléctrico** (`#3b82f6` / `#38bdf8`) para botones activos, barra de progreso, indicadores de sala y foco de carátulas.
- Selector de catálogo de Stremio minimalista con pósters/carátulas y búsqueda rápida para el host.

---

## 4. Distribución e Instaladores
- Plugin compatible con **Vencord** y **Equicord** (siguiendo el mismo sistema Add-on no destructivo `chain-loader.js` de DiscordP2P).
- Instaladores nativos para Windows (`.exe`), macOS (`.pkg`) y Linux (`curl` / `.deb` / `.rpm`).
- Referencia directa de código reutilizable en `D:\PROJECTS\SavinCord\DiscordP2P`:
  - `plugin/nativeServer.ts` (túnel Cloudflare, servidor HTTP, FFmpeg, Watch Together)
  - `plugin/nativeWatchHtml.ts` (reproductor estilo mpv, subtítulos, sincronía)
  - `addon/chain-loader.js` y `addon/build-addon.mjs` (empaquetado no destructivo)
