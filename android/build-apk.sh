#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "$(realpath -- "$0")")/.." && pwd)"
ANDROID_DIR="$PROJECT_DIR/android"
BUILD_DIR="$ANDROID_DIR/build"
SDK_DIR="$HOME/Android/Sdk"
BT="$SDK_DIR/build-tools/34.0.0"
PLATFORM="$SDK_DIR/platforms/android-34/android.jar"
ICON_SVG="$PROJECT_DIR/client/public/icon.svg"
KEYSTORE="$ANDROID_DIR/kajet.keystore"
OUT_APK="$(dirname "$PROJECT_DIR")/Kajet.apk"

if [ -f "$ANDROID_DIR/build.env" ]; then set -a; . "$ANDROID_DIR/build.env"; set +a; fi
: "${KAJET_KEYSTORE_PASS:?Ustaw KAJET_KEYSTORE_PASS w android/build.env (wzór: android/build.env.example)}"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/res/mipmap-mdpi" "$BUILD_DIR/res/mipmap-hdpi" \
         "$BUILD_DIR/res/mipmap-xhdpi" "$BUILD_DIR/res/mipmap-xxhdpi" \
         "$BUILD_DIR/res/mipmap-xxxhdpi" "$BUILD_DIR/compiled" "$BUILD_DIR/classes" "$BUILD_DIR/dex"

# Generate crisp launcher icons
rsvg-convert -w 48  -h 48  "$ICON_SVG" -o "$BUILD_DIR/res/mipmap-mdpi/ic_launcher.png"
rsvg-convert -w 72  -h 72  "$ICON_SVG" -o "$BUILD_DIR/res/mipmap-hdpi/ic_launcher.png"
rsvg-convert -w 96  -h 96  "$ICON_SVG" -o "$BUILD_DIR/res/mipmap-xhdpi/ic_launcher.png"
rsvg-convert -w 144 -h 144 "$ICON_SVG" -o "$BUILD_DIR/res/mipmap-xxhdpi/ic_launcher.png"
rsvg-convert -w 192 -h 192 "$ICON_SVG" -o "$BUILD_DIR/res/mipmap-xxxhdpi/ic_launcher.png"

# Default server addresses (can be changed in the app)
mkdir -p "$BUILD_DIR/res/values"
cat > "$BUILD_DIR/res/values/defaults.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="default_wg_url">${KAJET_WG_URL:-http://10.0.0.1:3847}</string>
    <string name="default_lan_url">${KAJET_LAN_URL:-http://192.168.1.10:3847}</string>
</resources>
EOF

# Compile resources
"$BT/aapt2" compile --dir "$BUILD_DIR/res" -o "$BUILD_DIR/compiled/res.zip"
"$BT/aapt2" link \
  -o "$BUILD_DIR/unsigned.apk" \
  -I "$PLATFORM" \
  --manifest "$ANDROID_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  "$BUILD_DIR/compiled/res.zip"

# Compile Java -> classes -> DEX
javac --release 11 \
  -classpath "$PLATFORM" \
  -d "$BUILD_DIR/classes" \
  "$ANDROID_DIR/src/pl/tomasz/kajet/MainActivity.java" \
  "$BUILD_DIR/gen/pl/tomasz/kajet/R.java"

"$BT/d8" --lib "$PLATFORM" --min-api 26 --output "$BUILD_DIR/dex" \
  $(find "$BUILD_DIR/classes" -name "*.class")

# Add classes.dex into APK
(cd "$BUILD_DIR/dex" && zip -q "$BUILD_DIR/unsigned.apk" classes.dex)

# Align APK
"$BT/zipalign" -f 4 "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/aligned.apk"

# Generate persistent signing keystore if missing
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v -keystore "$KEYSTORE" -storepass:env KAJET_KEYSTORE_PASS -keypass:env KAJET_KEYSTORE_PASS \
    -alias kajet -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Kajet, OU=Personal, O=Kajet, L=Poland, C=PL"
fi

# Sign APK
"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias kajet \
  --ks-pass env:KAJET_KEYSTORE_PASS \
  --key-pass env:KAJET_KEYSTORE_PASS \
  --out "$ANDROID_DIR/Kajet.apk" \
  "$BUILD_DIR/aligned.apk"

"$BT/apksigner" verify "$ANDROID_DIR/Kajet.apk"
cp "$ANDROID_DIR/Kajet.apk" "$OUT_APK"
echo "APK BUILT & VERIFIED: $OUT_APK"
