#!/usr/bin/env bash
set -euo pipefail

# Builds CinemaCord-Linux.deb (and .rpm if rpmbuild is available)
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="${1:-0.4.0}"
ADDON_DIST="${2:-$ROOT_DIR/release-out/addon-dist}"
OUT_DIR="$ROOT_DIR/release-out/linux"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

if [ ! -f "$ADDON_DIST/addon-native.cjs" ]; then
    echo "Error: addon-dist not found at $ADDON_DIST" >&2
    exit 1
fi

mkdir -p "$OUT_DIR"
DEB_ROOT="$WORK_DIR/deb"
mkdir -p "$DEB_ROOT/DEBIAN" "$DEB_ROOT/usr/share/cinemacord/addon-dist" "$DEB_ROOT/usr/bin" \
    "$DEB_ROOT/usr/share/icons/hicolor/scalable/apps" \
    "$DEB_ROOT/usr/share/icons/hicolor/256x256/apps" \
    "$DEB_ROOT/usr/share/applications"
cp -Rf "$ADDON_DIST/"* "$DEB_ROOT/usr/share/cinemacord/addon-dist/"
if [ -f "$DEB_ROOT/usr/share/cinemacord/addon-dist/bin/cinemacord-daemon" ]; then
    chmod 755 "$DEB_ROOT/usr/share/cinemacord/addon-dist/bin/cinemacord-daemon"
fi
cp -f "$ROOT_DIR/installer/assets/cinemacord.svg" "$DEB_ROOT/usr/share/icons/hicolor/scalable/apps/cinemacord.svg"
cp -f "$ROOT_DIR/installer/assets/cinemacord.png" "$DEB_ROOT/usr/share/icons/hicolor/256x256/apps/cinemacord.png"
cp -f "$ROOT_DIR/installer/linux/install.sh" "$DEB_ROOT/usr/bin/cinemacord-install"
chmod 755 "$DEB_ROOT/usr/bin/cinemacord-install"

cat > "$DEB_ROOT/usr/share/applications/cinemacord.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=CinemaCord
Comment=Modo Cine integrado en llamadas de voz de Discord con Stremio
Exec=/usr/bin/cinemacord-install
Icon=cinemacord
Terminal=false
Categories=AudioVideo;Network;
EOF

cat > "$DEB_ROOT/DEBIAN/control" <<EOF
Package: cinemacord
Version: $VERSION
Section: net
Priority: optional
Architecture: amd64
Depends: bash, curl
Recommends: ffmpeg, python3
Maintainer: SavinCord <https://github.com/MVP-Savyn/CinemaCord>
Description: CinemaCord - Modo Cine integrado en Discord con Stremio y HLS P2P
 Integracion no destructiva para Discord (Vencord / Equicord) con pipeline HLS/fMP4
 multilingue compartido y asistencia P2P WebRTC.
EOF

cat > "$DEB_ROOT/DEBIAN/postinst" <<'EOF'
#!/usr/bin/env bash
set -e
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
    su - "$SUDO_USER" -c "/usr/bin/cinemacord-install" || true
fi
exit 0
EOF
chmod 755 "$DEB_ROOT/DEBIAN/postinst"

dpkg-deb --build --root-owner-group "$DEB_ROOT" "$OUT_DIR/CinemaCord-Linux.deb"
echo "Built: $OUT_DIR/CinemaCord-Linux.deb"

if command -v rpmbuild >/dev/null 2>&1; then
    RPM_TOP="$WORK_DIR/rpmbuild"
    mkdir -p "$RPM_TOP"/{BUILD,RPMS,SOURCES,SPECS,SRPMS}
    tar -czf "$RPM_TOP/SOURCES/cinemacord-$VERSION.tar.gz" -C "$DEB_ROOT" usr
    cat > "$RPM_TOP/SPECS/cinemacord.spec" <<EOF
%global debug_package %{nil}
%global _enable_debug_package 0
Name:           cinemacord
Version:        $VERSION
Release:        1%{?dist}
Summary:        CinemaCord - Modo Cine integrado en Discord con Stremio y HLS P2P
License:        GPL-3.0-only
BuildArch:      x86_64
Requires:       bash, curl
Source0:        cinemacord-%{version}.tar.gz

%description
Integracion no destructiva para Discord (Vencord / Equicord) con pipeline HLS/fMP4 multilingue y P2P WebRTC.

%prep
%setup -q -c

%install
mkdir -p %{buildroot}
cp -a usr %{buildroot}/

%files
/usr/share/cinemacord/addon-dist/*
/usr/bin/cinemacord-install
/usr/share/icons/hicolor/scalable/apps/cinemacord.svg
/usr/share/icons/hicolor/256x256/apps/cinemacord.png
/usr/share/applications/cinemacord.desktop

%post
if [ -n "\${SUDO_USER:-}" ] && [ "\${SUDO_USER}" != "root" ]; then
    su - "\${SUDO_USER}" -c "/usr/bin/cinemacord-install" || true
fi
EOF
    rpmbuild --define "_topdir $RPM_TOP" -bb "$RPM_TOP/SPECS/cinemacord.spec"
    cp -f "$RPM_TOP/RPMS/x86_64/"*.rpm "$OUT_DIR/CinemaCord-Linux.rpm"
    echo "Built: $OUT_DIR/CinemaCord-Linux.rpm"
fi
