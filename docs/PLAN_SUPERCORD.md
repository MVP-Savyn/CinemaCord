# Plan Maestro: SuperCord — Sección Nativa en Plugins + Actualizaciones desde GitHub

> Objetivo: evolucionar [addon/chain-loader.js](../addon/chain-loader.js) en **SuperCord**, un cargador ligero y no destructivo sobre **Vencord** y **Equicord** cuyo único propósito visible es añadir una **sección dedicada «SuperCord» dentro de la propia pestaña de `Plugins`** (sin añadir pestañas extra ni modificar archivos base de Vencord/Equicord), agrupando todos nuestros plugins (`CinemaCord`, `ScreenShare P2P`, y futuros) con **instalación bajo demanda** y **detección/actualización automática desde GitHub**.

---

## 1. Respuestas clave de arquitectura

### ¿Los plugins del catálogo de Vencord ya están instalados pero desactivados?
**Sí.** Todos los plugins oficiales de Vencord vienen precompilados dentro de su `renderer.js`. Cuando activas o desactivas uno en la pestaña `Plugins`, no descarga nada de internet; simplemente habilita o deshabilita su código en el próximo reinicio/en vivo.

En **SuperCord** haremos algo incluso más limpio para nuestros plugins (que pueden llevar sidecars Rust pesados como `cinemacord-daemon.exe`):
- **Solo los metadatos** (nombre, descripción, versión, icono, tamaño) se consultan desde `catalog.json`.
- **Los archivos/binarios solo se descargan cuando el usuario pulsa `Instalar`**. Así el que solo quiera `CinemaCord` no descarga `ScreenShare` ni viceversa (0 MB de disco y 0 RAM extra).

### ¿Cómo detecta actualizaciones desde GitHub (sin límites ni tokens)?

| Método | Límite sin token | Recomendación |
| :--- | :--- | :--- |
| **`catalog.json` estático + `manifest.json` / `SHA256SUMS.txt` en cada Release** (`github.com/{o}/{r}/releases/latest/download/manifest.json`) | **Ilimitado** (CDN de GitHub Releases, sin API REST) | **Canal principal.** `catalog.json` solo lista qué plugins existen (`id`, `repo`, `description`); cada release publica su propia versión y `sha256`, sin lanzar Actions entre repos. |
| **GitHub API `/repos/{o}/{r}/releases/latest` con `ETag`** | 60 req/h por IP (`304 Not Modified` **no gasta cuota**) | **Fallback opcional**, si un repo aún no sube `manifest.json` / `SHA256SUMS.txt`. |
| **Feed Atom `github.com/{o}/{r}/releases.atom`** | Sin cuota de API REST | Alternativa extra ligera para detectar tags nuevos sin JSON. |

#### Flujo simple y fiable (sin Actions entre repos)
1. **En el repo central (`SuperCord/catalog.json`)** solo se guarda la lista fija de plugins (casi nunca se edita; solo al crear un plugin nuevo):
   ```json
   {
     "schemaVersion": 1,
     "plugins": [
       {
         "id": "CinemaCord",
         "name": "CinemaCord",
         "repo": "MVP-Savyn/CinemaCord",
         "description": "Cine sincronizado con Stremio, YouTube aislado, archivos locales y NTP+PLL.",
         "tags": ["Media", "WatchTogether"],
         "manifestUrl": "https://github.com/MVP-Savyn/CinemaCord/releases/latest/download/manifest.json"
       }
     ]
   }
   ```
2. **En cada release (`v*`) de cada plugin**, la propia release incluye directamente sus archivos + un pequeño **`manifest.json`** (y/o **`SHA256SUMS.txt`**) generado junto con el build:
   ```json
   {
     "id": "CinemaCord",
     "version": "0.4.0",
     "assets": {
       "win32-x64": { "url": "https://github.com/MVP-Savyn/CinemaCord/releases/download/v0.4.0/CinemaCord-Addon.zip", "sha256": "..." },
       "darwin-universal": { "url": "...", "sha256": "..." },
       "linux-x64": { "url": "...", "sha256": "..." }
     },
     "notesUrl": "https://github.com/MVP-Savyn/CinemaCord/releases/tag/v0.4.0"
   }
   ```
   Si no se quiere `manifest.json`, basta con subir `SHA256SUMS.txt` + el `.zip` en la misma release: **cero tokens entre repos, cero `repository_dispatch`, cero Actions extra que puedan fallar**.
3. **Al comprobar actualizaciones**, SuperCord descarga únicamente ese `manifest.json` (unos pocos bytes desde el CDN de GitHub Releases, sin límite de API), compara `version` con la instalada y solo baja el `.zip` si hay versión nueva.
4. **Actualización atómica y segura en cliente:**
   - Descarga el `.zip` a un temporal y verifica `SHA-256` contra el `manifest.json` / `SHA256SUMS.txt` de la release (si no coincide, aborta sin tocar nada).
   - Extrae en `plugins/<id>/<newVersion>/` (mantiene la versión anterior intacta hasta confirmar arranque correcto).
   - Cambia `activeVersion` en `state.json`.
   - Muestra un botón discreto **`Reiniciar Discord`** (o aplica al siguiente reinicio).
   - Si al reiniciar falla `require()` o el registro del plugin, **rollback automático** a `<previousVersion>` + aviso claro.

---

## 2. Diseño visual exacto (dentro de la pestaña `Plugins`)

Nada de pestañas nuevas en la barra lateral ni pantallas recargadas. Dentro de **Vencord Settings → Plugins**, justo **entre la tarjeta `Manage plugin UI elements` / `Filters` y el grid alfabético `Plugins`**:

```text
┌──────────────────────────────────────────────────────────────────────┐
│ SuperCord  ·  2 instalados  ·  1 actualización    [Buscar] [v0.1.0]  │
├─────────────────────────────────┬────────────────────────────────────┤
│ CinemaCord  [v0.4.0 → v0.4.1]   │ ScreenShare P2P  [No instalado]    │
│ Stremio, YouTube y locales…     │ Pantalla 1440p60 P2P bajo consumo… │
│          [Actualizar] [⚙] [●─] │                     [Instalar] [i] │
└─────────────────────────────────┴────────────────────────────────────┘
Filters
[ Search for a plugin...                                               ]
Plugins
(Los plugins gestionados por SuperCord se ocultan del grid alfabético
 para no duplicarse, salvo si fallara el anclaje del DOM.)
```

- Reutiliza las **variables CSS nativas de Discord/Vencord** (`--background-secondary`, `--background-tertiary`, `--brand-experiment`, `--text-normal`, `--text-muted`, `--button-filled-brand-background`) para encajar 100% con cualquier tema (oscuro, claro, personalizado).
- Los botones **`⚙` (Ajustes)**, **`i` (Info)** y el **interruptor ON/OFF** invocan las funciones nativas de Vencord/Equicord para que cada plugin siga funcionando como uno nativo.
- Si el usuario usa el buscador (`Search for a plugin...`), la sección `SuperCord` también filtra sus tarjetas en vivo.
- **Fallback a prueba de actualizaciones de Discord/Vencord:** si un cambio futuro de Discord rompe el selector DOM donde se monta la cabecera `SuperCord`, los plugins siguen apareciendo con normalidad en el grid alfabético (nunca se vuelven invisibles ni inaccesibles).

---

## 3. Estructura de archivos en disco (aislada y sin tocar Vencord/Equicord)

```text
%LOCALAPPDATA%/SuperCord/          (macOS: ~/Library/Application Support/SuperCord/ · Linux: ~/.local/share/SuperCord/)
├── target.json                    # Ruta auto-detectada de Vencord / Equicord
├── state.json                     # Plugins instalados, activeVersion, previousVersion, enabled, safeModeCount
├── catalog-cache.json             # Último catalog.json + timestamp + ETag
├── supercord-loader.js            # Evolución directa de addon/chain-loader.js
├── manager/
│   ├── main.cjs                   # IPC: checkUpdates, installPlugin, updatePlugin, uninstallPlugin, restart
│   ├── renderer.js                # Monta la sección «SuperCord» dentro de la vista Plugins
│   └── renderer.css               # Estilos mínimos usando variables CSS de Discord/Vencord
└── plugins/
    └── CinemaCord/
        └── 0.4.0/
            ├── manifest.json      # id, name, version, ipcPrefix, csp, entrypoints, bin
            ├── addon-native.cjs
            ├── addon-renderer.js
            ├── addon-renderer.css
            ├── addon-preload.js
            └── bin/
```

---

## 4. Aislamiento, seguridad y compatibilidad

1. **Cero modificación al core de Vencord / Equicord:** sigue usando exactamente el patrón de *non-destructive chain-loader* ya validado en `addon/chain-loader.js` (`VencordGetPluginIpcMethodMap`, `VencordPreloadGetRendererJs`, `VencordGetRendererCss`, fusión aditiva de CSP).
2. **Carga aislada por plugin:** cada `native.cjs` y `renderer.js` corre dentro de su propio `try/catch`; si un plugin falla, los demás y Vencord arrancan intactos.
3. **Detección de colisión:** antes de registrar un plugin en `Vencord.Plugins.plugins`, comprueba si ya existe uno con el mismo `id` para no pisarlo.
4. **Safe Mode anticrash:** si Discord se cierra inesperadamente 2 veces seguidas en `< 15 s` durante el arranque, `supercord-loader.js` salta los plugins externos y deja arrancar Vencord/Equicord puro con una notificación para desactivar el plugin culpable.
5. **Verificación de integridad:** todo `.zip` descargado desde GitHub se valida por `SHA-256` antes de extraerlo y se protegen rutas contra *Zip Slip*.
6. **Multi-plataforma (`win32`, `darwin`, `linux`):** rutas estándar de cada OS y selección automática del asset de `catalog.json` según `process.platform` y `process.arch`.
7. **Migración transparente desde CinemaCord actual:** si el usuario ya tiene `%LOCALAPPDATA%\CinemaCord\addon-dist`, al instalar SuperCord lo detecta e importa automáticamente como `plugins/CinemaCord/<version>/` sin perder ajustes ni sesión de YouTube.

---

## 5. Fases de ejecución

### Fase 1 — Repo + Esquema `catalog.json` + Loader multi-plugin
- Crear la estructura del loader (`supercord-loader.js`) partiendo de `addon/chain-loader.js` para leer dinámicamente **N plugins** desde `plugins/<id>/<activeVersion>/manifest.json` (con `try/catch`, CSP aditiva, Safe Mode y migración automática desde `CinemaCord` actual).
- Publicar `catalog.json` inicial (GitHub Pages o Raw en `MVP-Savyn/SuperCord`) con `CinemaCord v0.4.0`.
- **Criterio de aceptación:** Discord arranca con Vencord/Equicord intactos y carga `CinemaCord` desde `SuperCord/plugins/CinemaCord/0.4.0/` sin tocar el `addon-dist` antiguo.

### Fase 2 — Sección nativa «SuperCord» dentro de `Plugins`
- Implementar `manager/renderer.js` + `manager/renderer.css`:
  - Detectar cuándo el usuario abre `Vencord Settings → Plugins`.
  - Renderizar la sección `SuperCord` usando variables nativas, conectada al estado real (`toggle`, `⚙`, `i`) y al buscador.
  - Ocultar las tarjetas duplicadas del grid alfabético **solo** cuando el montaje de la sección `SuperCord` haya tenido éxito.
- **Criterio de aceptación:** en `Plugins`, `CinemaCord` aparece arriba dentro de `SuperCord` (no mezclado entre `CharacterCounter` y `ClearURLs`) y su `toggle`, `⚙` y búsqueda funcionan igual que un plugin nativo.

### Fase 3 — Actualizador desde GitHub (1 clic + automático)
- Implementar `manager/main.cjs`:
  - `checkUpdates()` (consulta `catalog.json` cada 6 h con `ETag`/`If-None-Match` y fallback opcional a `releases/latest`).
  - `installOrUpdate(pluginId)` (descarga HTTPS, validación `SHA-256`, extracción anti-Zip-Slip en carpeta nueva, cambio atómico en `state.json`, rollback en fallo).
  - `uninstall(pluginId)` (limpieza segura de archivos y procesos sidecar).
  - Botón `Buscar actualizaciones` y badge `vX → vY` en la tarjeta del plugin.
- **Criterio de aceptación:** al publicar una versión de prueba `v0.4.1` en `catalog.json`, aparece el botón `Actualizar`, descarga/verifica/cambia versión sin perder configuración y hace rollback si se corrompe un entrypoint.

### Fase 4 — Publicación de `manifest.json` / `SHA256SUMS.txt` + Instalador unificado
- En el job `publish-release` de cada plugin, generar `SHA256SUMS.txt` y `manifest.json` localmente en el propio workflow y subirlos a la **misma release** (sin `repository_dispatch` ni tokens entre repos).
- Crear instalador ligero de `SuperCord` (Windows `.exe`, macOS `.pkg`, Linux `install.sh` / `.deb` / `.rpm`) que encadena sobre Vencord/Equicord y migra instalaciones previas de CinemaCord.

---

## 6. Prompt listo para iniciar en un nuevo chat

> Lee `docs/PLAN_SUPERCORD.md` y `addon/chain-loader.js`. Vamos a construir **SuperCord**: un cargador ligero y no destructivo sobre Vencord/Equicord que añade una **sección «SuperCord» dentro de la propia pestaña de `Plugins`** (sin añadir pestañas extra), con todos nuestros plugins, instalación bajo demanda y detección/actualización automática desde GitHub (`catalog.json` + `SHA-256` + rollback).
>
> Empieza diseñando la estructura exacta y ejecutando la **Fase 1** (loader multi-plugin con migración transparente desde CinemaCord actual) y la **Fase 2** (sección nativa `SuperCord` dentro de `Plugins`). Respeta que el plugin siga funcionando aunque Vencord actualice sus clases DOM.
