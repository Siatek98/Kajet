#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "$(realpath -- "$0")")/.." && pwd)"
WIN_DIR="$PROJECT_DIR/windows"
DIST_DIR="$WIN_DIR/dist/Kajet"
OUT_ZIP="$(dirname "$PROJECT_DIR")/Kajet-Windows.zip"
[ -f "$WIN_DIR/build.env" ] && . "$WIN_DIR/build.env"
KAJET_URL="${KAJET_URL:-http://127.0.0.1:3847}"
ICON_SVG="$PROJECT_DIR/client/public/icon.svg"

rm -rf "$WIN_DIR/dist"
mkdir -p "$DIST_DIR"

# Generate multi-resolution Windows ICO
magick -background none "$ICON_SVG" -define icon:auto-resize=256,128,64,48,32,16 "$DIST_DIR/kajet.ico"

# Cross-compile native Windows 64-bit GUI binary (zero console window)
(cd "$WIN_DIR" && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -ldflags="-H=windowsgui -s -w -X main.defaultURL=$KAJET_URL" -o "$DIST_DIR/Kajet.exe" .)

cat > "$DIST_DIR/kajet-config.json" <<EOF
{
  "url": "$KAJET_URL",
  "width": 1360,
  "height": 860
}
EOF

cp "$WIN_DIR/Zainstaluj-Skrot.ps1" "$WIN_DIR/Zainstaluj-Skrot.bat" "$WIN_DIR/README-Windows.txt" "$DIST_DIR/"

rm -f "$OUT_ZIP"
(cd "$WIN_DIR/dist" && zip -rq "$OUT_ZIP" Kajet)
echo "WINDOWS PACKAGE READY: $OUT_ZIP"
