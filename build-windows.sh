#!/usr/bin/env bash
# Makes a portable Windows version of Bolo! Hindi to share:  ~/Downloads/Bolo-Hindi-Windows.zip
# People just unzip it and double-click "Start Bolo Hindi" — nothing to install.
set -euo pipefail
SRC="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)/src"
PYVER="3.12.8"
CACHE="$HOME/.cache/bolo-build"
PYZIP="$CACHE/python-$PYVER-embed-amd64.zip"
OUTZIP="$HOME/Downloads/Bolo-Hindi-Windows.zip"
mkdir -p "$CACHE" "$HOME/Downloads"

if [ ! -s "$PYZIP" ]; then
  echo "==> Downloading portable Python for Windows (one time only)…"
  curl -fL --retry 3 -o "$PYZIP.part" "https://www.python.org/ftp/python/$PYVER/python-$PYVER-embed-amd64.zip"
  mv "$PYZIP.part" "$PYZIP"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/Bolo Hindi"
mkdir -p "$APP/python" "$APP/bolo"
echo "==> Putting the app together…"
python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$PYZIP" "$APP/python"
cp -r "$SRC/app" "$SRC/bolo.py" "$SRC/icon.png" "$APP/bolo/"

# launcher (Windows line endings)
printf '@echo off\r\nstart "" "%%~dp0python\\pythonw.exe" "%%~dp0bolo\\bolo.py"\r\n' > "$APP/Start Bolo Hindi.bat"

cat > "$WORK/readme.txt" <<'TXT'
Bolo! Hindi — learn Hindi, one week at a time
=============================================

HOW TO START
1. Unzip this whole folder somewhere (for example your Desktop or Documents).
   Don't run it from inside the zip.
2. Open the "Bolo Hindi" folder and double-click "Start Bolo Hindi".
3. The app opens in its own window. That's it — nothing to install.

If Windows shows a blue "Windows protected your PC" box:
   click "More info", then "Run anyway". (It shows this for any app that
   isn't from the Microsoft Store.)

GOOD TO KNOW
- Needs internet for the Hindi voice and translations. Words you've heard
  once are saved, so they play offline after that.
- Your progress is saved automatically on your computer.
- To make a desktop shortcut: right-click "Start Bolo Hindi" ->
  Show more options -> Send to -> Desktop (create shortcut).
- To uninstall: just delete the folder.
TXT
sed 's/$/\r/' "$WORK/readme.txt" > "$APP/README.txt"

echo "==> Making the zip…"
rm -f "$OUTZIP"
( cd "$WORK" && python3 -c "
import os, zipfile
with zipfile.ZipFile('$OUTZIP', 'w', zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk('Bolo Hindi'):
        for f in files:
            p = os.path.join(root, f); z.write(p, p)
" )
echo "✅ Done: $OUTZIP ($(du -h "$OUTZIP" | cut -f1))"
echo "   Share that zip. People unzip it and double-click 'Start Bolo Hindi'."
