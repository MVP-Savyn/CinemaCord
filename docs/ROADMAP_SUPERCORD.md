# Plan Técnico: CinemaCord Rust Sidecar, SuperCord Store y Plugin ScreenShare P2P

Este documento recoge la arquitectura y el orden óptimo de desarrollo para evolucionar **CinemaCord** hacia un ecosistema modular (**SuperCord**) compatible con **Vencord y Equicord** sin modificar ni romper sus archivos internos.

---

## 1. Orden óptimo de ejecución

1. **Fase 0 — Cierre de CinemaCord v0.2.0 (Actual)**
   - Publicar release limpia `v0.2.0` en `main` (Windows + macOS).
   - Validar en uso real: sustitución de recuadro, Modo Teatro al clicar vídeo, PiP sin bordes/esquinas/popout, Rich Presence, lista de espectadores con avatares y cierre limpio de procesos/conexiones.

2. **Fase 1 — Backend Rust Sidecar para CinemaCord (`cinemacord-daemon`)**
   - Reemplazar el motor Node.js + dependencia externa de **Stremio Service** por un binario nativo en Rust ligero (~10–15 MB, ~20–40 MB RAM).
   - Mantener la UI del plugin (`plugin/index.tsx`) y el reproductor web (`nativeWatchHtml.ts`) en TypeScript/JS (donde Chromium/DOM rinden mejor).

3. **Fase 2 — SuperCord Loader + Catálogo GitHub (Multi-plugin sobre Vencord y Equicord)**
   - Evolucionar `addon/chain-loader.js` en un cargador universal (`SuperCord`) que detecta, instala, aísla y actualiza plugins desde un repositorio/catálogo en GitHub Releases sin tocar el core de Vencord ni Equicord.
   - Migrar CinemaCord para distribuirse como el primer plugin oficial dentro de SuperCord.

4. **Fase 3 — Plugin ScreenShare P2P de Alta Calidad (v1 en Electron WebRTC HW)**
   - Compartir pantalla a 1080p60 / 1440p60 / 4K (10–25 Mbps) sin pasar vídeo ni peticiones falsas por los servidores de Discord.
   - Latencia baja (~25–60 ms) con WebRTC + codificación hardware (NVENC / QuickSync / AMF / VideoToolbox), árbol WebRTC para 5+ espectadores, STUN por defecto + TURN opcional y HUD de red discreto opcional.

5. **Fase 4 — Fusión en Sidecar Rust (ScreenShare Zero-Copy v2)**
   - Integrar captura GPU *zero-copy* (`Windows Graphics Capture` / `DXGI` en Windows y `ScreenCaptureKit` en macOS) + audio aislado por aplicación + WebRTC nativo dentro del mismo sidecar Rust.

---

## 2. Arquitectura de CinemaCord en Rust (Fase 1)

### Qué pasa a Rust y qué se queda en TypeScript
| Capa | Tecnología | Motivo |
| :--- | :--- | :--- |
| UI Discord, modales, PiP, Rich Presence | TypeScript (`plugin/index.tsx`) | Vive en Electron Renderer (DOM/React/Vencord Webpack). |
| Reproductor web + subtítulos + barra | HTML/JS (`nativeWatchHtml.ts`) | Corre en Chromium y navegadores externos/móviles. |
| **Motor de streaming + Torrents + HTTP/SSE** | **Rust (`cinemacord-daemon`)** | **Elimina Stremio Service**, baja RAM a ~30 MB, cero pausas GC y latencia sub-ms. |
| Transcodificación/remux de vídeo | FFmpeg (gestionado por Rust) | Ya usa C + AVX2/NEON + NVENC/VideoToolbox. |

### Stack Rust recomendado
- **Runtime async:** `tokio`
- **Servidor HTTP / Range / HLS / SSE:** `axum` + `hyper` + `tower-http`
- **Motor BitTorrent secuencial integrado:** `librqbit` (descarga secuencial priorizando cabecera + final del archivo para el átomo `moov` de MP4/MKV, y re-priorizando la ventana de piezas instantáneamente al hacer `seek`).
- **Control desde Electron (`plugin/native.ts`):**
  - Arranca `cinemacord-daemon --port 0 --token <random>` como proceso hijo ligado al ciclo de vida de Discord.
  - Lee por `stdout` el puerto efímero asignado (`READY port=XXXXX`).
  - Todas las llamadas de control llevan cabecera `X-CinemaCord-Token` (bloqueando accesos locales no autorizados).
  - Al cerrar sala o salir de Discord (`before-quit`), mata el proceso hijo y borra cachés temporales.
- **Compilación multiplataforma:** GitHub Actions compila automáticamente `x86_64-pc-windows-msvc`, `aarch64-apple-darwin` y `x86_64-apple-darwin`.

---

## 3. Arquitectura de SuperCord: Detección y gestión de plugins sin romper Vencord/Equicord (Fase 2)

### Principio clave: Cero modificación a Vencord / Equicord
SuperCord **nunca** modifica archivos dentro de `Vencord/`, `Equicord/` ni el `app.asar` de Vencord. Funciona como una capa ligera de encadenamiento (*non-destructive chain-loader*) por encima del cliente ya instalado.

```text
Discord Desktop
  └── app.asar shim (apunta a SuperCord)
        └── supercord-loader.js (Main Process)
              ├── 1. Carga configuración y plugins habilitados de %LOCALAPPDATA%/SuperCord/
              ├── 2. Envuelve los canales IPC de Vencord/Equicord sin reemplazarlos
              └── 3. Ejecuta el patcher original de Vencord o Equicord intacto
```

### Estructura de archivos en disco
```text
%LOCALAPPDATA%/SuperCord/              (macOS: ~/Library/Application Support/SuperCord/)
├── target.json                        # Ruta detectada de Vencord/Equicord (auto-reparable)
├── state.json                         # Plugins habilitados, versiones instaladas, safeModeCount
├── catalog-cache.json                 # Caché local del catalog.json de GitHub
├── supercord-loader.js                # Cargador principal
└── plugins/
    ├── cinemacord/
    │   └── 0.3.0/
    │       ├── manifest.json          # id, name, version, csp, ipcPrefix, permissions, sha256
    │       ├── native.cjs             # Opcional: métodos Main Process
    │       ├── renderer.js            # Opcional: módulo Renderer (Vencord plugin def)
    │       ├── renderer.css           # Opcional: estilos
    │       ├── preload.js             # Opcional: hook preload aislado
    │       └── bin/                   # Opcional: sidecar Rust (cinemacord-daemon.exe)
    └── screenshare-p2p/
        └── 0.1.0/
            └── ...
```

### Catálogo remoto en GitHub (`catalog.json`)
Publicado en un repositorio propio (p. ej. `SavinCord/supercord-catalog` o GitHub Releases):
```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-01T00:00:00Z",
  "plugins": [
    {
      "id": "CinemaCord",
      "name": "CinemaCord",
      "version": "0.3.0",
      "description": "Cine sincronizado con Stremio/archivos locales, P2P y Rich Presence.",
      "minLoaderVersion": "1.0.0",
      "compatibleClients": ["vencord", "equicord"],
      "downloadUrl": "https://github.com/.../releases/download/v0.3.0/cinemacord-bundle.zip",
      "sha256": "<hex-sha256-verificado-antes-de-extraer>",
      "changelog": "..."
    }
  ]
}
```

### Cómo evitar conflictos y NO romper Vencord ni Equicord

1. **Detección dinámica de cliente (Vencord vs Equicord):**
   - Al arrancar, `supercord-loader.js` valida que el `targetPatcher` guardado existe; si el usuario actualizó o cambió de Vencord a Equicord, vuelve a buscar automáticamente en las rutas conocidas (`Equicord/equicord.asar`, `Vencord/dist/patcher.js`, etc.) antes de delegar.
2. **Aislamiento por plugin (`try/catch` + espacios de nombres):**
   - Cada `native.cjs` se carga dentro de un `try/catch` independiente. Sus canales IPC se registran bajo `VencordPluginNative_<PluginId>_<Method>` solo si no existen ya en Vencord/Equicord.
   - En `VencordPreloadGetRendererJs`, cada `renderer.js` se envuelve en su propia IIFE aislada:
     - Antes de registrar `VC.Plugins.plugins[id]`, comprueba si ya existe un plugin con el mismo nombre en Vencord/Equicord (si ya existe un nativo, evita sobrescribirlo y avisa en logs/UI).
     - Registra la entrada en el mapa de metadatos de plugins de Vencord/Equicord solo si falta, para que aparezca nativamente con interruptor ON/OFF y botón de Ajustes.
3. **Fusión aditiva de CSP (Content-Security-Policy):**
   - Cada plugin declara sus dominios permitidos en `manifest.json` o `globalThis.__SUPERCORD_CSP__`.
   - El hook `onHeadersReceived` únicamente **añade** (nunca borra ni reemplaza) directivas a la cabecera CSP existente de Discord/Vencord.
4. **Actualizaciones atómicas y Rollback automático:**
   - Al descargar una nueva versión de un plugin:
     1. Verifica el hash `SHA-256` del paquete descargado.
     2. Extrae en una carpeta nueva `plugins/<id>/<newVersion>/` (sin pisar la versión anterior).
     3. Marca `<newVersion>` como activa en `state.json`.
     4. Si al reiniciar falla `require()` o el registro del plugin, vuelve automáticamente a `<previousVersion>`.
5. **Safe Mode (anticrash):**
   - Si Discord se cierra inesperadamente 2 veces seguidas en menos de 15 segundos tras el arranque, `supercord-loader.js` entra en **Modo Seguro** (salta la carga de plugins externos y deja arrancar Vencord/Equicord puro con un aviso para desactivar el plugin conflictivo).
6. **Interfaz «SuperCord» dentro de Discord:**
   - Un mini-plugin integrado en el propio loader (`SuperCordManager`) añade una sección en Ajustes de Discord que consulta `catalog.json` cada 6 horas (o al pulsar *Buscar actualizaciones*), muestra plugins instalados vs disponibles y permite **Instalar / Actualizar / Desinstalar** en 1 clic sin volver a ejecutar ningún instalador `.exe`/`.pkg`.

---

## 4. Plan del siguiente plugin: ScreenShare P2P Alta Calidad (Fase 3 y 4)

### Objetivo
Compartir pantalla a **1080p60 / 1440p60 / 4K (10–25 Mbps)** con baja latencia (~25–60 ms) **sin pasar vídeo ni peticiones falsificadas por los servidores de Discord**, minimizando el uso de CPU/GPU.

### Diseño técnico
1. **Protocolo de transporte (WebRTC en tiempo real, NO HLS):**
   - `RTCPeerConnection` con pista de vídeo hardware (`AV1` / `HEVC` / `H.264` HW) + audio del sistema/ventana (`Opus` estéreo 128–256 kbps, sin supresión de ruido ni AGC para audio limpio de juegos/música).
   - Ajuste de bitrate máximo mediante `RTCRtpSender.setParameters({ encodings: [{ maxBitrate, maxFramerate }] })` + `contentHint` seleccionable (`motion` para videojuegos 60fps, `detail` para texto/código nítido).
2. **Escalado para 5+ espectadores (Árbol / Cascada WebRTC):**
   - De 1 a 3 espectadores: malla directa desde el host (mínima latencia, 20–40 ms).
   - A partir de 4+ espectadores: topología en árbol de 2 niveles (`Host → 2 nodos puente → resto de espectadores`), reenviando media sin recodificar (~15–40 ms extra por salto). Si un nodo puente se desconecta, sus hijos reconectan automáticamente al host o a otro puente en ~1–2 s.
3. **Conectividad NAT (STUN + TURN opcionales):**
   - **Por defecto:** servidores STUN públicos gratuitos (Google/Cloudflare STUN — 0 € y sin cuenta; resuelven ~80–85% de redes residenciales).
   - **Opcional en Ajustes:**
     - Soporte para añadir un servidor **TURN propio o comunitario** (URL `turn:...`, usuario y credencial) para redes con NAT simétrico estricto o si el usuario desea ocultar su IP incluso en P2P.
     - Interruptor opcional para mostrar un **indicador discreto en el HUD** del reproductor (`P2P Directo` / `Relay TURN`, `Mbps`, `FPS`, `ms` de latencia), apagable para mantener una vista limpia.
4. **Integración en Discord:**
   - Reutiliza el mismo sistema de montaje validado en CinemaCord: sustitución de tu recuadro (o recuadro separado si tienes cámara), clic para expandir a Modo Teatro, PiP sin bordes bloqueado a relación de aspecto + ventana externa `alwaysOnTop`, y cierre limpio instantáneo al pulsar **X**.
5. **Evolución a Rust (Fase 4):**
   - Cuando la v1 en Electron WebRTC HW esté validada, mover la captura al sidecar Rust con captura GPU *zero-copy* (`Windows Graphics Capture` / `DXGI` en Windows + `ScreenCaptureKit` en macOS + audio aislado por aplicación) para bajar el uso de CPU por debajo del 2%.
