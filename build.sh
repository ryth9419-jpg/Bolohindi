#!/usr/bin/env bash
# Builds Bolo! Hindi into ~/AppImages and adds it to your app menu.
set -euo pipefail
SRC="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)/src"
OUT="$HOME/AppImages"
NAME="Bolo-Hindi-x86_64.AppImage"
TOOLDIR="$HOME/.cache/bolo-build"
TOOL="$TOOLDIR/appimagetool"
mkdir -p "$OUT" "$TOOLDIR"

if [ ! -x "$TOOL" ]; then
  echo "==> Downloading appimagetool (one time only)…"
  curl -fL --retry 3 -o "$TOOL.part" \
    "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"
  mv "$TOOL.part" "$TOOL"
  chmod +x "$TOOL"
fi

RUNTIME="$TOOLDIR/runtime-x86_64"
if [ ! -s "$RUNTIME" ]; then
  echo "==> Downloading AppImage runtime (one time only)…"
  curl -fL --retry 3 -o "$RUNTIME.part" \
    "https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64"
  mv "$RUNTIME.part" "$RUNTIME"
fi

BUILD="$(mktemp -d)"
trap 'rm -rf "$BUILD"' EXIT
APPDIR="$BUILD/BoloHindi.AppDir"
mkdir -p "$APPDIR/usr/share/bolo-hindi"
cp -r "$SRC/app" "$SRC/bolo.py" "$SRC/icon.png" "$APPDIR/usr/share/bolo-hindi/"
cp "$SRC/icon.png" "$APPDIR/bolo-hindi.png"
cp "$SRC/icon.png" "$APPDIR/.DirIcon"
cp "$SRC/bolo-hindi.desktop" "$APPDIR/"
cp "$SRC/AppRun" "$APPDIR/AppRun"
chmod +x "$APPDIR/AppRun" "$APPDIR/usr/share/bolo-hindi/bolo.py"

echo "==> Building AppImage…"
rm -f "$OUT/$NAME"
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$TOOL" -n --runtime-file "$RUNTIME" "$APPDIR" "$OUT/$NAME" >/dev/null
chmod +x "$OUT/$NAME"

echo "==> Adding to your app menu…"
# remove any older/duplicate "Bolo! Hindi" menu entries (e.g. from Gear Lever or old builds)
for f in "$HOME/.local/share/applications/"*.desktop; do
  [ -e "$f" ] || continue
  [ "$(basename "$f")" = "bolo-hindi.desktop" ] && continue
  if grep -qiE '^Name=Bolo!? ?Hindi' "$f" 2>/dev/null || grep -qiE '^Exec=.*bolo[_-]hindi' "$f" 2>/dev/null; then
    gio trash "$f" 2>/dev/null || rm -f "$f"
    echo "   Removed duplicate menu entry: $(basename "$f")"
  fi
done
# remove old Bolo AppImages with other names (keeps this build)
for f in "$OUT"/bolo_hindi*.appimage "$OUT"/bolo-hindi*.appimage "$OUT"/Bolo_Hindi*.AppImage; do
  [ -e "$f" ] && [ "$f" != "$OUT/$NAME" ] && { gio trash "$f" 2>/dev/null || rm -f "$f"; echo "   Removed old copy: $(basename "$f")"; }
done
ICONDIR="$HOME/.local/share/icons/hicolor/256x256/apps"
mkdir -p "$ICONDIR" "$HOME/.local/share/applications"
cp "$SRC/icon.png" "$ICONDIR/bolo-hindi.png"
cat > "$HOME/.local/share/applications/bolo-hindi.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Bolo! Hindi
Comment=Learn Hindi step by step over a year
Exec="$OUT/$NAME"
Icon=bolo-hindi
Categories=Education;Languages;
Terminal=false
StartupWMClass=bolo-hindi
Actions=browser;

[Desktop Action browser]
Name=Open in web browser
Exec="$OUT/$NAME" --browser
DESK
update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
gtk-update-icon-cache -q "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true

echo "✅ Done: $OUT/$NAME"
echo "   Open 'Bolo! Hindi' from your app menu."
