# Plan Técnico Maestro: ScreenShare P2P de Bajo Consumo y Alta Calidad (Windows → macOS → Linux)

> Documento autocontenido para ejecutar en un nuevo chat sobre la base de **CinemaCord** (`d:\PROJECTS\SavinCord\CinemaCord`).
> Objetivo: superar a Discord en **consumo de CPU/RAM**, **calidad de imagen** (1080p60 / 1440p60 / 4K60, hasta 25 Mbps, texto nítido o gaming fluido), **audio sin degradación** y **estabilidad** (reconexión automática, sin microcortes ni congelaciones), priorizando **Windows** como plataforma principal de desarrollo y pruebas, pero con arquitectura limpia desde el día 1 para **macOS** y **Linux**.

---

## 0. Contexto actual reutilizable en CinemaCord

No empezamos desde cero. El plugin reutilizará directamente piezas ya probadas en `CinemaCord v0.4.0`:

| Componente existente | Ruta | Qué reutilizamos |
| :--- | :--- | :--- |
| Ciclo de vida del sidecar Rust | `daemon/src/main.rs`, `daemon/src/process_guard.rs` | Arranque con `--port 0 --control-port 0 --parent-pid <pid>`, token efímero por env var, Job Object en Windows (cero procesos zombis). |
| Integración visual en Discord | `plugin/index.tsx`, `plugin/styles.css` | Montaje en mosaico nativo en canales de voz, `isPrivateDmCallActive()` (PiP flotante automático sin pisar avatares en DM/grupos), Modo Teatro, PiP arrastrable/redimensionable, sin `popoutBtn` redundante. |
| Comunicación renderer ↔ main | `plugin/native.ts`, `addon/addon-preload.js` | Puente IPC aislado bajo prefijo propio y ventana externa `alwaysOnTop` opcional. |
| Pipeline CI multiplataforma | `.github/workflows/release-installers.yml` | Builds automáticos de Windows (`.exe`), macOS universal (`arm64` + `x86_64` `.pkg`), Linux (`.deb` + `.rpm`) y bundle `.zip`. |
| Estética de telemetría discreta | `watch/player.js`, `watch/player.css` | HUD compacto y activable con métricas en tiempo real (códec, FPS, Mbps, RTT, estado P2P/TURN). |

---

## 1. Dónde pierde Discord y cómo le ganamos

| Cuello de botella en Discord | Nuestra solución |
| :--- | :--- |
| Captura + renderizado acoplados al proceso Electron/Chromium (alto consumo de CPU/RAM). | **v2 nativa en Rust:** captura GPU *zero-copy* fuera de Electron y envío directo por WebRTC nativo. |
| Recompresión y límites artificiales de resolución/FPS/bitrate en SFU (paywall Nitro). | **P2P directo / árbol WebRTC:** el host codifica una sola vez a 1080p60/1440p60/4K (6–25 Mbps según perfil) sin recomprimir en servidores de terceros. |
| Procesamiento agresivo de audio (NS/AGC/AEC) que aplasta música y juegos. | **Audio puro de aplicación/sistema:** captura `WASAPI per-process loopback` (Windows) / `ScreenCaptureKit` (macOS) / `PipeWire` (Linux) en `Opus` estéreo 48 kHz a 128–256 kbps, sin supresión ni AGC. |
| Caídas/congelaciones ante microcortes o `Alt+Tab` en juegos. | **ABR suave + NACK + PLI throttled + watchdog `DXGI_ERROR_DEVICE_REMOVED`:** degrada progresivamente FPS/bitrate antes de congelar y recupera el dispositivo GPU en caliente. |
| Texto borroso al compartir código o navegador. | **Perfiles inteligentes:** `Detalle / Texto` (nítido, 15–30 fps, QP bajo, `contentHint="detail"`), `Juego / Movimiento` (60 fps fluidos, `contentHint="motion"`), `Cine / HDR→SDR` (bitrate alto). |

### Metas cuantificables de rendimiento (referencia en Windows 11, Ryzen 5 5600)

| Métrica | Discord (referencia típica 1080p60) | Objetivo v1 (Electron WebRTC HW) | Objetivo v2 (Sidecar Rust Zero-Copy) |
| :--- | :--- | :--- | :--- |
| CPU del host (1080p60) | ~10–18% | ~6–10% | **< 2–3%** |
| RAM adicional | ~300–600 MB | ~150–250 MB | **< 60–100 MB** |
| Latencia vidrio-a-vidrio | ~100–250 ms | ~45–90 ms | **25–60 ms** |
| Bitrate útil 1080p60 / 1440p60 | ~4–8 Mbps (capado) | 8–20 Mbps | **10–25 Mbps (AV1/HEVC/H.264 HW)** |
| Recuperación tras pérdida 5% | Congelación / artefactos largos | < 1.0 s | **< 500 ms** |
| CPU en espectador (decode HW) | ~8–15% | ~4–7% | **< 3–5%** |

---

## 2. Arquitectura desacoplada multiplataforma

Separamos **siempre** el plugin en dos planos:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Discord (Vencord / Equicord) — TypeScript                               │
│  • Selector de ventana/monitor/perfil (Texto / Juego / Cine)            │
│  • Vista nativa: tile en voz | PiP automático en DM | Modo Teatro       │
│  • HUD discreto de stats (encoder HW, FPS, Mbps, RTT, loss, P2P/TURN)   │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Control HTTP/IPC local (token efímero)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Sidecar nativo Rust (screenshare-core o feature en cinemacord-daemon)   │
│                                                                         │
│  [CaptureBackend] ──► [FrameBuffer (GPU handle / zero-copy)]            │
│                            │                                            │
│                            ▼                                            │
│                     [EncoderBackend] (HW: NVENC/AMF/QSV/VT/VA-API)      │
│                            │                                            │
│  [AudioBackend] ────► [OpusEncoder] (48 kHz estéreo, CBR/VBR sin DSP)   │
│                            │                                            │
│                            ▼                                            │
│                      [RtcTransport] (WebRTC SRTP/DTLS)                  │
│                     • Malla (1–3) / Árbol 2 niveles (4+)                │
│                     • TWCC/ABR + NACK + PLI throttled (≥500 ms)         │
│                     • STUN default + TURN opcional                      │
└─────────────────────────────────────────────────────────────────────────┘
```

### Traits clave en Rust (para aislar el código específico de cada SO)

```rust
pub trait CaptureBackend: Send {
    fn list_sources(&self) -> Result<Vec<CaptureSource>>; // Monitores + ventanas + icono/título
    fn start(&mut self, cfg: CaptureConfig) -> Result<()>;
    fn next_frame(&mut self) -> Result<GpuOrCpuFrame>; // Incluye timestamp monotónico QPC/mach/CLOCK_MONOTONIC
    fn stop(&mut self);
}

pub trait AudioCaptureBackend: Send {
    fn start(&mut self, target: AudioTarget) -> Result<()>; // ProcessId (aislado) o Loopback sistema
    fn read_pcm_48k_stereo(&mut self, out: &mut [f32]) -> Result<usize>;
    fn stop(&mut self);
}

pub trait EncoderBackend: Send {
    fn capabilities(&self) -> Vec<CodecCapability>; // AV1 / HEVC / H.264 HW + límites de res/fps
    fn configure(&mut self, cfg: EncoderConfig) -> Result<()>;
    fn encode(&mut self, frame: &GpuOrCpuFrame, force_keyframe: bool) -> Result<Vec<EncodedPacket>>;
    fn set_bitrate(&mut self, bps: u32) -> Result<()>; // Reconfiguración dinámica en caliente para ABR
    fn flush(&mut self);
}
```

### Matriz de backends por sistema operativo

| Capa | **Windows (Prioridad 1 — Testeo)** | **macOS (Prioridad 2)** | **Linux (Prioridad 3)** |
| :--- | :--- | :--- | :--- |
| **Captura de vídeo** | `Windows.Graphics.Capture` (WGC, Direct3D11) + fallback `DXGI Desktop Duplication` para GPUs/entornos antiguos. | `ScreenCaptureKit` (macOS 12.3+, `SCStream`, salida directa `CVPixelBuffer` en GPU). | `xdg-desktop-portal` + `PipeWire` (Wayland y X11 moderno); fallback `X11 XComposite/XShm` solo si no hay portal. |
| **Captura de audio** | **Per-process loopback** (`AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS`, Windows 10 20348+ / Win11) para compartir **solo la app/juego** sin eco de Discord; fallback `WASAPI Loopback` excluyendo el PID de Discord si es posible. | Audio nativo de `ScreenCaptureKit` (filtrado por app/PID sin drivers tipo BlackHole). | `PipeWire` audio target node (por app) / `PulseAudio` monitor source (fallback). |
| **Hardware Encode** | `D3D11VA` textura → **Media Foundation Transform (MFT) HW** (`NVENC` / `AMF` / `QSV`) para un solo camino sin redistribuir 3 SDKs distintos. Fallback posterior a NVENC/AMF SDK directo si hace falta exprimir latencia/calidad, y `libx264` ultrafast solo como último recurso. | `VideoToolbox` (`VTCompressionSession`, `H.264` / `HEVC` cero-copia sobre `CVPixelBuffer`). | `VA-API` (Intel/AMD) y `NVENC` (NVIDIA); fallback software `libx264`/`OpenH264`. |
| **Hardware Decode (espectador)** | Electron Chromium WebCodecs/WebRTC HW (`D3D11VA`) en v1; opcional `D3D11VA` nativo si se añade ventana nativa en v2. | `VideoToolbox` HW automático en Chromium/Electron. | `VA-API` / `NVDEC` HW en Chromium (avisar flags si Wayland/GPU los desactiva). |
| **Permisos / OS UX** | Sin popups de permisos especiales. Selector propio con miniaturas en vivo. | Gestión clara de permiso *Screen Recording* (`CGPreflightScreenCaptureAccess`) + botón para abrir Ajustes del sistema. | Invocación limpia del portal del escritorio y persistencia de `restore_token` de PipeWire. |

> **Decisión pragmática sobre el crate WebRTC en Rust:**
> - **v1 (prototipo rápido):** usar el motor WebRTC HW ya integrado en Electron/Chromium (`RTCPeerConnection`), donde el decode HW y los códecs ya funcionan en Windows/macOS/Linux sin compilar `libwebrtc`.
> - **v2 (nativo):** usar **`str0m`** (sans-I/O WebRTC puro en Rust, muy ligero, control total de RTP/TWCC/NACK/PLI y sin overhead de threads extra) o **`webrtc-rs`** (más baterías incluidas, más fácil para prototipar ICE/DTLS/SRTP). Recomendar arrancar con un benchmark rápido de 1 día comparando ambos antes de fijar el transporte definitivo.

---

## 3. Reglas de oro de calidad, estabilidad y red

### 3.1 Perfiles preconfigurados (cero fricción para el usuario)
1. **Automático (recomendado):** detecta el tipo de ventana y ancho de banda; usa **H.264 HW** por máxima compatibilidad o **AV1/HEVC HW** si todos los espectadores lo soportan por hardware.
2. **Juego (Fluidity):** `1080p60` o `1440p60`, `10–20 Mbps`, `contentHint = "motion"`, `degradationPreference = "maintain-framerate"`, GOP `1–2 s` (o keyframe bajo demanda con PLI).
3. **Texto / Código (Sharpness):** `1440p30` o `4K15/30`, `6–14 Mbps`, `contentHint = "detail"`, `degradationPreference = "maintain-resolution"`, submuestreo/QP priorizando nitidez de bordes.
4. **Cine / Vídeo:** `1080p24/30/60`, `8–16 Mbps`, audio `Opus 256 kbps` estéreo (sin filtro de voz).
5. **Ahorro / Móvil:** `720p30`, `2.5–4 Mbps`, `H.264 Baseline/Main` para espectadores con datos o GPU antigua.

### 3.2 Negociación inteligente de códecs
- Al entrar los espectadores, cada uno publica sus códecs **con aceleración por hardware confirmada** (orden de preferencia: `AV1` → `HEVC` → `H.264`).
- El host elige el mejor códec común acelerado por HW para **todos** los espectadores (evita que un solo espectador sin AV1 fuerce software decode y le caliente el portátil).
- Excepción: si en v2 se activa dual-encode HW (solo cuando la GPU tiene múltiples sesiones NVENC/AMF libres), se pueden enviar dos pistas.

### 3.3 Escalado para grupos: Malla → Árbol WebRTC
- **1–3 espectadores:** conexión directa Host → cada espectador (latencia mínima: 25–45 ms).
- **4+ espectadores:** topología en **árbol de 2 niveles** (`Host → 2 nodos puente → hojas`).
  - Los nodos puente reenvían paquetes RTP cifrados/re-empaquetados **sin decodificar ni recodificar** (CPU casi cero).
  - Criterio para elegir puente: mejor `upload Mbps` estimado + menor `RTT` al host + no estar en NAT simétrico estricto / batería baja.
  - **Failover automático:** si un puente se desconecta o supera 8% de pérdida durante 2 s, sus hijos reconectan automáticamente a otro puente o directamente al host en `< 1.5 s`.

### 3.4 Control de congestión y recuperación instantánea
- **Bitrate adaptativo (ABR suave):** usar `TWCC` / `RTCP RR` (`fractionLost`, `jitter`, `RTT`).
  - Si `loss > 3%` durante 2 intervalos: bajar bitrate un `15%` (piso mínimo `1.2 Mbps`).
  - Si `loss < 0.5%` y `RTT` estable durante 6 s: subir bitrate gradualmente un `8%` hasta el techo del perfil.
- **PLI / Keyframes inteligentes:**
  - Keyframe inmediato al unirse un espectador nuevo (para pintar vídeo en `< 300 ms`).
  - Límite de frecuencia (`throttle`): máximo **1 keyframe forzado cada 500 ms** por sala para que un espectador con mala red no dispare tormentas de I-frames que perjudiquen a los demás.
- **Audio independiente del vídeo:** nunca esperar al vídeo ni bloquear el hilo de audio; aplicar **FEC / DTX desactivado** (`useinbandfec=1`, `usedtx=0`, `stereo=1`, `sprop-stereo=1`, `maxaveragebitrate=192000`).

### 3.5 Resiliencia en Windows (los fallos reales que siempre aparecen)
- **Captura de juegos en pantalla completa exclusiva / `Alt+Tab`:** si WGC pierde la superficie o reporta frame negro repetido, conmutar automáticamente a `DXGI Desktop Duplication` y reintentar WGC al volver al escritorio.
- **`DXGI_ERROR_DEVICE_REMOVED` / actualización de driver / cambio de resolución o DPI:** capturar el error en el bucle de render/encode, recrear `ID3D11Device` + sesión MFT sin cerrar la sala ni tirar Discord, y pedir keyframe.
- **Suspensión / reanudación de Windows:** detectar salto de tiempo monotónico (`> 3 s`) o evento de energía → reiniciar captura y señalización ICE (`ICE restart`).
- **Eco de Discord al compartir pantalla completa:** en Windows 10 20348+ / Win11 usar *process loopback* con `PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE` apuntando al PID de Discord cuando se comparte «Toda la pantalla», y `INCLUDE_TARGET_PROCESS_TREE` cuando se comparte «Una ventana concreta». **Eso elimina automáticamente el eco de las voces de tus amigos.**
- **Color HDR → SDR:** detectar monitores con HDR activo (`DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020`) y aplicar tonemapping ligero en shader D3D11 antes del encoder para que la imagen no salga lavada ni quemada.
- **Indicador de cursor:** opción activable/desactivable (`IsCursorCaptureEnabled` en WGC).
- **Señalización y privacidad:** servidores STUN públicos gratuitos por defecto (Google/Cloudflare); **TURN configurable en Ajustes** para NAT simétrico estricto o si el usuario quiere ocultar su IP.

---

## 4. Plan de ejecución paso a paso (Windows primero)

### Fase 1 — Señalización + ScreenShare v1 (Electron WebRTC HW, multiplataforma desde el día 1)
**Meta:** compartir pantalla real dentro de Discord con audio limpio, perfiles de calidad y PiP automático en DM, validando UX y red antes de escribir D3D11/WGC.
- Crear estructura del plugin/módulo (separado o integrable en CinemaCord):
  - `screenshare/signaling` (sala con token efímero, SDP offer/answer, trickle ICE, heartbeat).
  - `plugin/screenshare/` (selector de fuente + perfiles, `RTCPeerConnection` con control de `maxBitrate`, `maxFramerate`, `contentHint`, `degradationPreference`, SDP munging seguro para `Opus` estéreo 192–256 kbps sin NS/AGC/AEC).
- Reutilizar de CinemaCord: montaje en mosaico de voz, `isPrivateDmCallActive()` (PiP flotante automático), Modo Teatro y HUD compacto.
- **Criterio de aceptación:** 1080p60 estable durante 30 min entre 2 PCs en Windows con `< 10% CPU`, audio estéreo limpio sin eco, y cierre total al pulsar X (cero tracks/timers huérfanos).

### Fase 2 — Escalado en grupo (Árbol WebRTC) + ABR + TURN opcional
**Meta:** soportar 5–10 espectadores sin saturar la subida del host.
- Implementar lógica de árbol de 2 niveles (`Host → Puentes → Hojas`) con métricas de `RTT` y `fractionLost`.
- Failover automático si un puente se cierra o degrada.
- Ajustes de STUN/TURN personalizados y badge discreto `P2P Directo` / `Relay TURN`.
- **Criterio de aceptación:** con 5 espectadores simulados (o reales) + `clumsy` metiendo 3–5% de pérdida y 80 ms de jitter en un espectador, los demás siguen fluidos y el afectado se recupera en `< 1 s`.

### Fase 3 — Motor nativo Windows en Rust (Zero-Copy GPU)
**Meta:** bajar el consumo por debajo del **2–3% CPU** y `< 100 MB RAM` con calidad superior a Discord.
- Nuevo crate o módulo `daemon/src/screenshare/` (bajo feature flag `screenshare` para no inflar `cinemacord-daemon` si no se quiere).
- Subtareas en orden estricto:
  1. **Enumeración de fuentes:** monitores (`EnumDisplayMonitors`) + ventanas visibles filtrando system/cloak (`DWMWA_CLOAKED`), con miniaturas.
  2. **Captura WGC (`windows` crate):** sesión `GraphicsCaptureSession` sobre `ID3D11Device` → `ID3D11Texture2D` (zero-copy). Fallback automático a `DXGI Desktop Duplication`.
  3. **Conversión BGRA→NV12 (y tonemap HDR→SDR opcional):** shader/Video Processor D3D11 en GPU (0% CPU).
  4. **Audio per-process loopback (WASAPI):** `INCLUDE` para ventana concreta, `EXCLUDE Discord PID tree` para pantalla completa → `Opus` estéreo 48 kHz.
  5. **Hardware Encoder MFT (D3D11VA):** autodetectar `NVENC` / `AMF` / `QSV` (preferir `AV1`/`HEVC` si está soportado, fallback `H.264`), soporte de bitrate dinámico y `force_keyframe`.
  6. **Watchdog de resiliencia:** manejo de `DXGI_ERROR_DEVICE_REMOVED`, cambio de resolución/DPI, cierre de ventana capturada y reanudación tras suspensión.
  7. **Integración con `RtcTransport`:** enviar paquetes codificados + audio Opus directamente al transporte WebRTC (`str0m` o `webrtc-rs`).
- **Criterio de aceptación (benchmark en Windows 11 / Ryzen 5 5600):**
  - 1080p60 @ 12 Mbps → **CPU total < 3%**, **RAM < 100 MB**, sin *dropped frames* durante 60 min (desktop + juego exigente en paralelo).
  - Compartir pantalla completa **sin eco** de las voces de Discord.
  - Cambio de resolución y `Alt+Tab` de juego sin romper la transmisión.

### Fase 4 — Portabilidad limpia a macOS y Linux
- **macOS:** implementar `ScreenCaptureKit` (`CaptureBackend` + `AudioCaptureBackend` unificados) + `VideoToolbox` (`EncoderBackend`). Añadir guía/botón de permiso de *Screen Recording* y compilar universal `arm64 + x86_64` en GitHub Actions.
- **Linux:** implementar `xdg-desktop-portal` + `PipeWire` (Wayland/X11) + `VA-API`/`NVENC` + fallback X11 `XShm`, integrando la compilación en el runner `ubuntu-latest` de Actions.

### Fase 5 — Pulido UX, telemetría y publicación
- Selector visual con miniaturas en tiempo real, badge del encoder activo (`NVENC AV1`, `AMF H.264`, `QSV HEVC`, `VT`), y botón de **Modo Diagnóstico** (exporta un JSON con tiempos de captura, encode, red y caídas sin incluir datos privados).
- Actualizar `README.md` y docs web (`docs/`), añadir benchmarks reales medidos vs Discord y publicar vía GitHub Actions en tag `v*`.

---

## 5. Matriz de pruebas en Windows (obligatoria antes de cerrar cada fase)

- [ ] **Escritorio + código (VS Code / navegador):** texto pequeño legible sin halo borroso en `Texto / Código`.
- [ ] **Juego 3D 60 fps en borderless y fullscreen exclusivo:** `Alt+Tab` repetido, sin congelarse ni perder audio.
- [ ] **Cero eco de Discord:** compartir pantalla completa mientras otra persona habla en llamada.
- [ ] **Monitor con HDR activo (si aplica):** colores correctos, sin imagen lavada ni sobreexpuesta.
- [ ] **Simulación de red mala (`clumsy`):** 3%–5% packet loss, 60–120 ms latencia, comprobar ABR y recuperación de keyframe sin congelación larga.
- [ ] **DM vs canal de voz:** en DM se abre automáticamente en PiP flotante (nunca sobre el avatar); en canal de voz ocupa mosaico nativo.
- [ ] **Cierre limpio:** cerrar ventana compartida, desconectarse de la llamada o cerrar Discord → 0 procesos sidecar vivos y 0 fugas de RAM/handles (`Process Explorer` / Task Manager).
- [ ] **Soak test (60 min):** CPU, RAM, latencia y temperaturas estables sin *memory leak*.

---

## 6. Riesgos técnicos conocidos y mitigaciones

| Riesgo | Mitigación |
| :--- | :--- |
| Diferencias entre drivers `NVENC` / `AMF` / `QSV` en Media Foundation. | Usar un *probe* al arrancar que testea un frame real (no solo enumera el MFT) y cachea los encoders realmente funcionales; fallback ordenado `AV1 → HEVC → H.264 → SW`. |
| Windows 10 anterior a build 20348 sin `process loopback`. | Comprobar build de Windows al iniciar; si no soporta *per-process loopback*, caer limpiamente a `WASAPI Loopback` estándar con aviso en el selector. |
| Antivirus / SmartScreen marcando un binario nuevo. | Mantener el código firmado cuando sea posible, evitar inyección de DLL en procesos de terceros (**nunca** hookear juegos ni DirectX ajeno) y usar exclusivamente APIs oficiales (`WGC`, `DXGI`, `WASAPI`, `MFT`). |
| Inflado del binario de `cinemacord-daemon`. | Mantener el motor nativo detrás de un *feature flag* Cargo o binario hermano opcional para no penalizar a quien solo use CinemaCord. |
| Complejidad de `str0m`/`webrtc-rs` en Fase 3. | Validar el transporte con un test loopback local (enviar 1080p60 sintetizado → Chrome/Electron) antes de acoplarlo a Discord. |

---

## 7. Prompt listo para iniciar el nuevo chat

Copia y pega esto en un nuevo chat para arrancar con todo el contexto:

> Lee `docs/PLAN_SCREENSHARE_P2P.md` y `docs/ROADMAP_SUPERCORD.md`. Vamos a implementar el plugin de compartir pantalla de bajo consumo y alta calidad/estabilidad empezando por **Windows** (arquitectura limpia multiplataforma para macOS y Linux).
>
> Empieza por hacer un breve diseño de la estructura de carpetas y ejecutar la **Fase 1** (señalización + WebRTC HW v1 con perfiles `Automático / Juego / Texto / Cine / Ahorro`, audio estéreo Opus limpio sin NS/AGC/AEC, e integración con el montaje nativo de CinemaCord: mosaico en voz y PiP automático en DM). Antes de tocar código, dime si hay alguna decisión abierta clave (por ejemplo, si lo hacemos como plugin separado o módulo dentro de CinemaCord y qué servidor de señalización prefieres para pruebas locales/remotas).
