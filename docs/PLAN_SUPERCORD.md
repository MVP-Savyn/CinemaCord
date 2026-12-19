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
| **Redirect de `github.com/{o}/{r}/releases/latest` → `releases/tag/vX.Y.Z`** | **Ilimitado** (sin API REST ni archivos extra) | **Canal principal.** `HEAD`/`GET` sin seguir redirect lee el tag más reciente (`Location: .../tag/v0.4.1`) en milisegundos. No requiere subir archivos extra. |
| **GitHub API `/repos/{o}/{r}/releases/latest` con `ETag`** | 60 req/h por IP (`304 Not Modified` **no gasta cuota**) | **Fallback opcional**, p. ej. para mostrar notas de versión o buscar el primer `.zip` de la release. |

#### Flujo 100% automático por etiqueta (GitHub Topic `supercord-plugin`)
Cero edición de JSON incluso para **plugins completamente nuevos**, sin servidores externos y sin tokens:

1. **En cualquier repo tuyo que sea un plugin** (`CinemaCord`, `ScreenShare`, o uno nuevo que crees mañana), simplemente:
   - Añade el **Topic** `supercord-plugin` en GitHub (Ajustes del repo → *Topics*, 1 clic).
   - Escribe la descripción en el propio repo de GitHub (SuperCord la usará directamente en la tarjeta).
   - Publica una **Release** con tag `v*` y el `.zip` del plugin (por convención `<Repo>-Addon.zip` o `*-Addon.zip`).
2. **Descubrimiento automático en SuperCord:**
   - Una sola petición cada 6 h (o al pulsar *Buscar actualizaciones*) a:
     ```text
     https://api.github.com/search/repositories?q=user:MVP-Savyn+topic:supercord-plugin
     ```
     *(Sin token, 1 sola req cada 6 h — muy lejos del límite de 10 req/min de Search API; además se guarda en caché local `catalog-cache.json` para que si alguna vez hay límite o falta red, nunca quede vacío.)*
   - De cada repo obtiene automáticamente: `name`, `full_name`, `description` y `topics` (quitando `supercord-plugin`).
   - *(Opcional: si algún día quieres fijar un orden o añadir un repo de otra cuenta, SuperCord también puede mezclar un `catalog.json` local/remoto como respaldo.)*
3. **Detección de versión y descarga (sin gastar API):**
   - Para cada repo encontrado, hace una petición HTTPS ligera a `https://github.com/{full_name}/releases/latest` sin seguir el redirect `302`, y lee el tag desde `Location` (`.../releases/tag/v0.4.1` → `0.4.1`).
   - Descarga el `.zip` por convención automática:
     1. `<Repo>-Addon.zip` o `*-Addon.zip` (bundle multiplataforma, ej. `CinemaCord-Addon.zip`, `DiscordP2P-Addon.zip`).
     2. Si no existe, busca el zip específico de la plataforma actual: `*-win-x64.zip` / `*-macos-universal.zip` / `*-linux-x64.zip` (ej. `ScreenShareEnhanced-win-x64.zip`).
     3. Como último fallback, consulta `assets` en la API de la release y elige el primer `.zip` compatible.
4. **Actualización atómica y segura en cliente:**
   - Descarga el `.zip` a un temporal y comprueba que sea un archivo `.zip` íntegro por HTTPS.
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
5. **Verificación de descarga:** descarga por HTTPS desde `github.com`, protección anti-*Zip Slip* y validación de integridad del `.zip` antes de extraerlo.
6. **Multi-plataforma (`win32`, `darwin`, `linux`):** rutas estándar de cada OS y selección automática del asset de `catalog.json` según `process.platform` y `process.arch`.
7. **Migración transparente desde CinemaCord actual:** si el usuario ya tiene `%LOCALAPPDATA%\CinemaCord\addon-dist`, al instalar SuperCord lo detecta e importa automáticamente como `plugins/CinemaCord/<version>/` sin perder ajustes ni sesión de YouTube.

---

## 5. Fases de ejecución

### Fase 1 — Loader multi-plugin + Descubrimiento por Topic
- Crear la estructura del loader (`supercord-loader.js`) partiendo de `addon/chain-loader.js` para leer dinámicamente **N plugins** desde `plugins/<id>/<activeVersion>/manifest.json` (con `try/catch`, CSP aditiva, Safe Mode y migración automática desde `CinemaCord` actual).
- Añadir el Topic **`supercord-plugin`** al repo `MVP-Savyn/CinemaCord` en GitHub.
- **Criterio de aceptación:** Discord arranca con Vencord/Equicord intactos, detecta `CinemaCord` automáticamente por el Topic y lo carga desde `SuperCord/plugins/CinemaCord/0.4.0/` sin tocar el `addon-dist` antiguo.

### Fase 2 — Sección nativa «SuperCord» dentro de `Plugins`
- Implementar `manager/renderer.js` + `manager/renderer.css`:
  - Detectar cuándo el usuario abre `Vencord Settings → Plugins`.
  - Renderizar la sección `SuperCord` usando variables nativas, conectada al estado real (`toggle`, `⚙`, `i`) y al buscador.
  - Ocultar las tarjetas duplicadas del grid alfabético **solo** cuando el montaje de la sección `SuperCord` haya tenido éxito.
- **Criterio de aceptación:** en `Plugins`, `CinemaCord` aparece arriba dentro de `SuperCord` (no mezclado entre `CharacterCounter` y `ClearURLs`) y su `toggle`, `⚙` y búsqueda funcionan igual que un plugin nativo.

### Fase 3 — Descubridor + Actualizador desde GitHub (1 clic + automático)
- Implementar `manager/main.cjs`:
  - `checkUpdates()` (consulta `api.github.com/search/repositories?q=user:MVP-Savyn+topic:supercord-plugin` cada 6 h con caché local + redirect `releases/latest` por repo).
  - `installOrUpdate(pluginId)` (descarga HTTPS, extracción anti-Zip-Slip en carpeta nueva, validación de integridad del `.zip`, cambio atómico en `state.json`, rollback en fallo).
  - `uninstall(pluginId)` (limpieza segura de archivos y procesos sidecar).
  - Botón `Buscar actualizaciones` y badge `vX → vY` en la tarjeta del plugin.
- **Criterio de aceptación:** al publicar un repo nuevo con el topic `supercord-plugin` (o una release `v0.4.1` de un plugin existente), SuperCord lo detecta solo, aparece en la sección `SuperCord`, y se instala/actualiza en 1 clic sin tocar ningún JSON.

### Fase 4 — Instalador unificado (reutilizando la filosofía de CinemaCord)
El instalador de **SuperCord** hereda literalmente el diseño validado de `installer/CinemaCord.iss` + `installer/windows/install-addon.ps1` (cero rastro en *Aplicaciones de Windows*, `PrivilegesRequired=lowest`, escritura **UTF-8 sin BOM**):
- **Autodetección completa al abrir el instalador:** detecta `Discord` / `DiscordPTB` / `DiscordCanary`, `Vencord` (`vencord.asar`, `desktop.asar`, `dist/patcher.js` ignorando `migrateLegacyToAsar`), `Equicord` (`equicord.asar`, `desktop.asar`, `dist/patcher.js`), `DiscordP2P` y `CinemaCord` previo.
- **4 modos (preseleccionado automáticamente según lo detectado):**
  1. **Con Vencord oficial:** descarga **temporalmente** `VencordInstaller` oficial → lo ejecuta para instalar/reparar Vencord → **borra el instalador temporal** → encadena SuperCord encima.
  2. **Con Equicord:** instala/parchea Equicord + encadena SuperCord.
  3. **Solo añadir SuperCord:** conserva tu Vencord / Equicord / DiscordP2P actual sin sustituirlo.
  4. **Desinstalar por completo:** restaura Discord limpio y elimina todo rastro.
- **Migración transparente:** detecta instalaciones antiguas de `CinemaCord` (`%LOCALAPPDATA%\CinemaCord\addon-dist`) y las importa a `SuperCord/plugins/CinemaCord/<version>/` sin perder ajustes ni sesión de YouTube.
- Multiplataforma: Windows `.exe`, macOS `.pkg`, Linux `install.sh` / `.deb` / `.rpm`.

---

## 5. Blindaje ante actualizaciones de Discord y Vencord/Equicord

Para que **SuperCord siga funcionando siempre** sin romperse cuando Discord o Vencord se actualicen:

1. **Resolución dinámica del patcher en cada arranque:** `supercord-loader.js` no depende de una ruta fija; si Vencord cambia de `dist/patcher.js` a `vencord.asar` (o el usuario cambia entre Vencord y Equicord), re-descubre el destino válido al instante e ignora stubs legacy (`migrateLegacyToAsar`).
2. **Auto-reparación ante actualizaciones de Discord (`app-*` nueva):** cuando Discord se actualiza crea una nueva carpeta `app-<version>\resources\` que puede sobrescribir el shim; el instalador/mantenimiento (y un chequeo ligero en segundo plano al abrir SuperCord) detecta la nueva carpeta `app-*` y re-encadena `supercord-loader.js` automáticamente sobre el Vencord/Equicord vigente.
3. **Inyección de plugins tolerante a cambios de Vencord:** usar varios patrones de anclaje para `PluginMeta` y, si ninguno encaja en una futura build de Vencord, registrar igualmente los plugins directamente en runtime (`Vencord.Plugins.plugins`) sin romper el arranque ni los IPCs.
4. **Sección `SuperCord` en `Plugins` a prueba de cambios DOM:** anclar por estructura/texto (`Search for a plugin...`), nunca por clases CSS hasheadas de Discord. Si un rediseño futuro impide montar la cabecera `SuperCord`, **no se oculta ningún plugin**: todos siguen funcionando y accesibles en el grid normal.
5. **Aislamiento total + Safe Mode:** cada plugin carga dentro de su propio `try/catch`; si Discord falla 2 veces seguidas en `< 15 s` tras el arranque, SuperCord entra en Modo Seguro y deja arrancar Vencord/Equicord puro.

---

## 6. Prompt listo para iniciar en un nuevo chat

> Lee `docs/PLAN_SUPERCORD.md` y `addon/chain-loader.js`. Vamos a construir **SuperCord**: un cargador ligero y no destructivo sobre Vencord/Equicord que añade una **sección «SuperCord» dentro de la propia pestaña de `Plugins`** (sin añadir pestañas extra), descubre automáticamente todos mis repos de GitHub con el topic **`supercord-plugin`** (cero JSON que editar), instala bajo demanda y actualiza vía `releases/latest`.
>
> Empieza diseñando la estructura exacta y ejecutando la **Fase 1** (loader multi-plugin con migración transparente desde CinemaCord actual) y la **Fase 2** (sección nativa `SuperCord` dentro de `Plugins`). Respeta que el plugin siga funcionando aunque Vencord actualice sus clases DOM.
