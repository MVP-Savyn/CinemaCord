#!/bin/bash
set -euo pipefail

# Builds CinemaCord-macOS-Installer.pkg (Apple Silicon & Intel)
# With 3 modes + auto-detection:
#   - Auto (default): preserves existing Vencord / Equicord / DiscordP2P, or installs Vencord if none is found
#   - Optional Vencord: installs/patches Vencord + CinemaCord
#   - Optional Equicord: installs/patches Equicord + CinemaCord
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="${1:-0.3.0}"
ADDON_DIST="${2:-$ROOT_DIR/release-out/addon-dist}"
CLIENTS_DIST="${3:-$ROOT_DIR/release-out/clients-dist}"
OUT_DIR="$ROOT_DIR/release-out/macos"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

if [ ! -f "$ADDON_DIST/addon-native.cjs" ]; then
    echo "Error: addon-dist not found at $ADDON_DIST. Run 'npm run build:addon' first." >&2
    exit 1
fi
if [ ! -f "$CLIENTS_DIST/vencord-dist/patcher.js" ] || [ ! -f "$CLIENTS_DIST/equicord.asar" ]; then
    echo "Error: clients-dist bundles not found at $CLIENTS_DIST. Run 'node addon/fetch-clients.mjs' first." >&2
    exit 1
fi

mkdir -p \
    "$OUT_DIR" \
    "$WORK_DIR/core-root/Library/Application Support/CinemaCord/addon-dist" \
    "$WORK_DIR/core-root/Library/Application Support/CinemaCord/clients/vencord-dist" \
    "$WORK_DIR/core-scripts" \
    "$WORK_DIR/vencord-root/Library/Application Support/CinemaCord" \
    "$WORK_DIR/equicord-root/Library/Application Support/CinemaCord" \
    "$WORK_DIR/resources"

cp -Rf "$ADDON_DIST/"* "$WORK_DIR/core-root/Library/Application Support/CinemaCord/addon-dist/"
if [ -f "$WORK_DIR/core-root/Library/Application Support/CinemaCord/addon-dist/bin/cinemacord-daemon" ]; then
    chmod 755 "$WORK_DIR/core-root/Library/Application Support/CinemaCord/addon-dist/bin/cinemacord-daemon"
fi
cp -Rf "$CLIENTS_DIST/vencord-dist/"* "$WORK_DIR/core-root/Library/Application Support/CinemaCord/clients/vencord-dist/"
cp -f "$CLIENTS_DIST/equicord.asar" "$WORK_DIR/core-root/Library/Application Support/CinemaCord/clients/equicord.asar"
cp -f "$ROOT_DIR/installer/assets/cinemacord.icns" "$WORK_DIR/core-root/Library/Application Support/CinemaCord/cinemacord.icns"
cp -f "$ROOT_DIR/installer/assets/cinemacord.png" "$WORK_DIR/resources/cinemacord.png"
cp "$ROOT_DIR/installer/macos/postinstall" "$WORK_DIR/core-scripts/postinstall"
chmod 755 "$WORK_DIR/core-scripts/postinstall"

printf 'vencord\n' > "$WORK_DIR/vencord-root/Library/Application Support/CinemaCord/.chosen-mode"
printf 'equicord\n' > "$WORK_DIR/equicord-root/Library/Application Support/CinemaCord/.chosen-mode"

cat > "$WORK_DIR/resources/welcome.html" <<'EOF'
<!doctype html><html lang="es"><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:13px;line-height:1.5;color:#222;}</style></head>
<body>
  <h2>Bienvenido a CinemaCord</h2>
  <p>Instala el Modo Cine para llamadas de Discord impulsado por Stremio, HLS/fMP4 y P2P WebRTC.</p>
  <p>En la pantalla de opciones podrás elegir:</p>
  <ul>
    <li><strong>Automático / Solo añadir el plugin</strong> (opción por defecto): conserva tu Vencord, Equicord o DiscordP2P actual; si Discord está limpio, instala Vencord automáticamente.</li>
    <li><strong>Parchear con Vencord</strong>: instala o actualiza Vencord oficial + CinemaCord.</li>
    <li><strong>Parchear con Equicord</strong>: instala o actualiza Equicord oficial + CinemaCord.</li>
  </ul>
</body></html>
EOF

cat > "$WORK_DIR/resources/conclusion.html" <<'EOF'
<!doctype html><html lang="es"><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:13px;line-height:1.5;color:#222;}</style></head>
<body>
  <h2>Instalación completada</h2>
  <p><strong>CinemaCord</strong> se ha instalado correctamente en Discord.</p>
  <p>Si Discord estaba abierto, se reiniciará automáticamente (o ciérralo con <strong>Cmd + Q</strong> y vuelve a abrirlo).</p>
</body></html>
EOF

cat > "$WORK_DIR/distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>CinemaCord $VERSION</title>
  <background file="cinemacord.png" alignment="bottomleft" scaling="none"/>
  <background-darkAqua file="cinemacord.png" alignment="bottomleft" scaling="none"/>
  <welcome file="welcome.html" mime-type="text/html"/>
  <conclusion file="conclusion.html" mime-type="text/html"/>
  <options customize="always" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_localSystem="true"/>
  <choices-outline>
    <line choice="choice_vencord"/>
    <line choice="choice_equicord"/>
    <line choice="choice_core"/>
  </choices-outline>
  <choice id="choice_vencord"
          title="Parchear Discord con Vencord"
          description="Instala o actualiza Vencord oficial junto con CinemaCord (conserva tus ajustes y temas)."
          start_selected="false"
          enabled="!choices.choice_equicord.selected">
    <pkg-ref id="dev.savincord.cinemacord.vencord"/>
  </choice>
  <choice id="choice_equicord"
          title="Parchear Discord con Equicord"
          description="Instala o actualiza Equicord oficial junto con CinemaCord (conserva tus ajustes y temas)."
          start_selected="false"
          enabled="!choices.choice_vencord.selected">
    <pkg-ref id="dev.savincord.cinemacord.equicord"/>
  </choice>
  <choice id="choice_core"
          title="CinemaCord Add-on (Autodetección / Solo añadir plugin)"
          description="Siempre activo: si no marcas Vencord ni Equicord arriba, conserva tu cliente actual intacto (o instala Vencord automáticamente si Discord no tiene mod)."
          start_selected="true"
          enabled="false">
    <pkg-ref id="dev.savincord.cinemacord.core"/>
  </choice>
  <pkg-ref id="dev.savincord.cinemacord.vencord" version="$VERSION" onConclusion="none">mode-vencord.pkg</pkg-ref>
  <pkg-ref id="dev.savincord.cinemacord.equicord" version="$VERSION" onConclusion="none">mode-equicord.pkg</pkg-ref>
  <pkg-ref id="dev.savincord.cinemacord.core" version="$VERSION" onConclusion="none">core.pkg</pkg-ref>
</installer-gui-script>
EOF

pkgbuild --root "$WORK_DIR/vencord-root" --install-location "/" --identifier "dev.savincord.cinemacord.vencord" --version "$VERSION" "$WORK_DIR/mode-vencord.pkg"
pkgbuild --root "$WORK_DIR/equicord-root" --install-location "/" --identifier "dev.savincord.cinemacord.equicord" --version "$VERSION" "$WORK_DIR/mode-equicord.pkg"
pkgbuild --root "$WORK_DIR/core-root" --install-location "/" --scripts "$WORK_DIR/core-scripts" --identifier "dev.savincord.cinemacord.core" --version "$VERSION" "$WORK_DIR/core.pkg"
productbuild --distribution "$WORK_DIR/distribution.xml" --resources "$WORK_DIR/resources" --package-path "$WORK_DIR" "$OUT_DIR/CinemaCord-macOS-Installer.pkg"
echo "Built: $OUT_DIR/CinemaCord-macOS-Installer.pkg"
