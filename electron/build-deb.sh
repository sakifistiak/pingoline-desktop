#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PKG_DIR="/tmp/pingoline-deb-build"
VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
OUT_DEB="$ROOT_DIR/src-tauri/target/release/bundle/deb/PingoLine Dialer_${VERSION}_amd64.deb"

rm -rf "$PKG_DIR"
mkdir -p \
  "$PKG_DIR/DEBIAN" \
  "$PKG_DIR/opt/pingoline-dialer/resources/app/electron" \
  "$PKG_DIR/opt/pingoline-dialer/resources/app/src-tauri/icons" \
  "$PKG_DIR/usr/bin" \
  "$PKG_DIR/usr/share/applications" \
  "$PKG_DIR/usr/share/icons/hicolor/128x128/apps" \
  "$PKG_DIR/usr/share/icons/hicolor/32x32/apps"

# Copy Electron runtime
cp -a "$ROOT_DIR/node_modules/electron/dist/." "$PKG_DIR/opt/pingoline-dialer/"

# Copy app bundle (dist + electron main + icons + minimal package.json)
cp -a "$ROOT_DIR/dist" "$PKG_DIR/opt/pingoline-dialer/resources/app/"
cp "$ROOT_DIR"/electron/*.cjs "$PKG_DIR/opt/pingoline-dialer/resources/app/electron/"
cp "$ROOT_DIR/src-tauri/icons/128x128.png" "$PKG_DIR/opt/pingoline-dialer/resources/app/src-tauri/icons/128x128.png"
cat > "$PKG_DIR/opt/pingoline-dialer/resources/app/package.json" << EOF
{
  "name": "pingoline-dialer",
  "version": "${VERSION}",
  "main": "electron/main.cjs"
}
EOF

# Launcher script
cat > "$PKG_DIR/usr/bin/pingoline-desktop" << 'EOF'
#!/usr/bin/env bash
exec /opt/pingoline-dialer/electron --no-sandbox "$@"
EOF
chmod +x "$PKG_DIR/usr/bin/pingoline-desktop"

# Desktop entry & icons
cp "$ROOT_DIR/src-tauri/icons/128x128.png" "$PKG_DIR/usr/share/icons/hicolor/128x128/apps/pingoline-desktop.png"
cp "$ROOT_DIR/src-tauri/icons/32x32.png" "$PKG_DIR/usr/share/icons/hicolor/32x32/apps/pingoline-desktop.png"

cat > "$PKG_DIR/usr/share/applications/PingoLine Dialer.desktop" << 'EOF'
[Desktop Entry]
Categories=Network;Telephony;
Exec=pingoline-desktop
Icon=pingoline-desktop
Name=PingoLine Dialer
Comment=PingoLine Official Cloud PBX Softphone
Terminal=false
Type=Application
StartupWMClass=pingoline-dialer
EOF

# DEBIAN/control
cat > "$PKG_DIR/DEBIAN/control" << EOF
Package: pingo-line-dialer
Version: ${VERSION}
Architecture: amd64
Maintainer: PingoLine <support@pingoline.com>
Depends: pkexec | policykit-1, libgtk-3-0, libnss3, libasound2t64 | libasound2, libxss1, libgbm1
Section: net
Priority: optional
Description: PingoLine Official Cloud PBX Softphone Dialer
 High-performance HD VoIP desktop softphone with full WebRTC support.
EOF

mkdir -p "$(dirname "$OUT_DEB")"
dpkg-deb --build --root-owner-group "$PKG_DIR" "$OUT_DEB"
ls -lh "$OUT_DEB"
