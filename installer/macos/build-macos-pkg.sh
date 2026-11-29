#!/bin/bash
set -euo pipefail

# Builds CinemaCord-macOS-Installer.pkg (Apple Silicon & Intel)
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="${1:-0.1.0}"
ADDON_DIST="${2:-$ROOT_DIR/release-out/addon-dist}"
OUT_DIR="$ROOT_DIR/release-out/macos"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

if [ ! -f "$ADDON_DIST/addon-native.cjs" ]; then
    echo "Error: addon-dist not found at $ADDON_DIST. Run 'npm run build:addon' first." >&2
    exit 1
fi

mkdir -p "$OUT_DIR" "$WORK_DIR/root/Library/Application Support/CinemaCord/addon-dist" "$WORK_DIR/scripts" "$WORK_DIR/resources"
cp -Rf "$ADDON_DIST/"* "$WORK_DIR/root/Library/Application Support/CinemaCord/addon-dist/"
cp -f "$ROOT_DIR/installer/assets/cinemacord.png" "$WORK_DIR/resources/cinemacord.png"
cp -f "$ROOT_DIR/installer/assets/cinemacord.icns" "$WORK_DIR/root/Library/Application Support/CinemaCord/cinemacord.icns"
cp "$ROOT_DIR/installer/macos/postinstall" "$WORK_DIR/scripts/postinstall"
chmod 755 "$WORK_DIR/scripts/postinstall"

cat > "$WORK_DIR/resources/welcome.html" <<'EOF'
<!doctype html><html lang="es"><head><meta charset="utf-8"></head>
<body style="font-family:-apple-system,sans-serif;font-size:13px;line-height:1.5;">
  <h2>Bienvenido a CinemaCord</h2>
  <p>Instala el Modo Cine impulsado por Stremio de forma no destructiva sobre Vencord o Equicord.</p>
</body></html>
EOF

cat > "$WORK_DIR/distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>CinemaCord $VERSION</title>
  <background file="cinemacord.png" alignment="bottomleft" scaling="none"/>
  <welcome file="welcome.html" mime-type="text/html"/>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_localSystem="true"/>
  <choices-outline><line choice="default"><line choice="dev.savincord.cinemacord"/></line></choices-outline>
  <choice id="default"/>
  <choice id="dev.savincord.cinemacord" visible="false"><pkg-ref id="dev.savincord.cinemacord"/></choice>
  <pkg-ref id="dev.savincord.cinemacord" version="$VERSION" onConclusion="none">component.pkg</pkg-ref>
</installer-gui-script>
EOF

pkgbuild --root "$WORK_DIR/root" --scripts "$WORK_DIR/scripts" --identifier "dev.savincord.cinemacord" --version "$VERSION" "$WORK_DIR/component.pkg"
productbuild --distribution "$WORK_DIR/distribution.xml" --resources "$WORK_DIR/resources" --package-path "$WORK_DIR" "$OUT_DIR/CinemaCord-macOS-Installer.pkg"
echo "Built: $OUT_DIR/CinemaCord-macOS-Installer.pkg"
