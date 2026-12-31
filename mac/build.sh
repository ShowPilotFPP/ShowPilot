#!/bin/bash
# Builds dist/mac/ShowPilot.pkg from the current commit, for Macs with Apple
# silicon (M1 and later). Run on one, with Xcode's command line tools and
# cmake (brew install cmake).
#   mac/build.sh
# Unsigned unless these are set (see "Signing" in PRIMER.md):
#   MAC_APP_IDENTITY        "Developer ID Application: ..."   the programs inside
#   MAC_INSTALLER_IDENTITY  "Developer ID Installer: ..."     the .pkg
#   MAC_NOTARY_PROFILE      a notarytool keychain profile
set -euo pipefail

# The Node that ships with ShowPilot. Same version as windows/build.ps1.
NODE_VERSION=v22.24.0
MIN_MACOS=13.5          # what Node 22 supports
# Built from source so the licenses are clear (LGPL, no GPL parts). Pinned to exact commits / checksums.
FFMPEG_TAG=n7.1.1;  FFMPEG_SHA=db69d06eeeab4f46da15030a80d539efb4503ca8
OGG_TAG=v1.3.5;     OGG_SHA=e1774cd77f471443541596e09078e78fdc342e4f
VORBIS_TAG=v1.3.7;  VORBIS_SHA=0657aee69dec8508a0011f47f3b69d7538e9d262
LAME_URL=https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz
LAME_SUM=ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e

cd "$(dirname "$0")/.."
[ -f mac/build.sh ] || exit 1
[ "$(uname -sm)" = 'Darwin arm64' ] || { echo '✗ Build this on a Mac with Apple silicon.' >&2; exit 1; }
OUT=$PWD/dist/mac CACHE=${SHOWPILOT_BUILD_CACHE:-$PWD/dist/mac-cache}
ROOT=$OUT/root SP=$OUT/root/Library/ShowPilot APP=$OUT/root/Library/ShowPilot/versions/app
rm -rf "${PWD:?}/dist/mac"; mkdir -p "$APP" "$SP/tools/ffmpeg" "$CACHE" "$OUT/work"
die() { echo "✗ $*" >&2; exit 1; }

# ---- Node -------------------------------------------------------------
f=node-$NODE_VERSION-darwin-arm64.tar.gz
curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$f" -o "$OUT/work/$f"
want=$(curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" | awk -v f="$f" '$2 == f { print $1 }'); got=$(shasum -a 256 "$OUT/work/$f" | cut -d' ' -f1)
[ -n "$want" ] && [ "$want" = "$got" ] || die "Node checksum mismatch: $got, expected $want"
mkdir "$OUT/work/node"; tar -xzf "$OUT/work/$f" -C "$OUT/work/node" --strip-components=1
mkdir -p "$SP/runtime/bin" "$SP/runtime/lib"
cp "$OUT/work/node/bin/node" "$SP/runtime/bin/"
cp -R "$OUT/work/node/lib/node_modules" "$SP/runtime/lib/"
cp "$OUT/work/node/LICENSE" "$SP/runtime/"
export PATH="$SP/runtime/bin:$PATH"
npm() { "$SP/runtime/bin/node" "$SP/runtime/lib/node_modules/npm/bin/npm-cli.js" "$@"; }

# ---- ffmpeg -----------------------------------------------------------
# Kept between builds in a folder named after everything that goes into it.
key=$(echo "$FFMPEG_SHA $OGG_SHA $VORBIS_SHA $LAME_SUM $MIN_MACOS $(cat mac/build-ffmpeg.sh)" | shasum -a 256 | cut -c1-16)
FF=$CACHE/ffmpeg-$key
if [ ! -f "$FF/SOURCE.txt" ]; then
  W=$OUT/work/ff; mkdir -p "$W" "$FF"
  get() { git clone -q --depth 1 --branch "$2" "https://github.com/$1" "$W/$4"; [ "$(git -C "$W/$4" rev-parse HEAD)" = "$3" ] || die "$1 $2 is not the expected commit"; }
  get FFmpeg/FFmpeg $FFMPEG_TAG $FFMPEG_SHA ffmpeg
  get xiph/ogg $OGG_TAG $OGG_SHA ogg
  get xiph/vorbis $VORBIS_TAG $VORBIS_SHA vorbis
  curl -fsSL "$LAME_URL" -o "$W/lame.tgz"; [ "$(shasum -a 256 "$W/lame.tgz" | cut -d' ' -f1)" = "$LAME_SUM" ] || die 'LAME checksum mismatch'
  mkdir "$W/lame"; tar -xzf "$W/lame.tgz" -C "$W/lame" --strip-components=1
  MIN_MACOS=$MIN_MACOS bash mac/build-ffmpeg.sh "$W" > "$OUT/work/ffmpeg.log" 2>&1 || { tail -60 "$OUT/work/ffmpeg.log"; die 'ffmpeg did not build'; }
  cp "$W/out/bin/ffmpeg" "$W/out/bin/ffprobe" "$FF/"
  cp "$W/ffmpeg/COPYING.LGPLv2.1" "$FF/LICENSE.txt"
  cat > "$FF/SOURCE.txt" <<T
Built unchanged from source by mac/build.sh (https://github.com/ShowPilotFPP/ShowPilot):
  FFmpeg $FFMPEG_TAG  https://github.com/FFmpeg/FFmpeg   (LGPL 2.1 or later)
  LAME 3.100     https://lame.sourceforge.io        (LGPL)
  libogg $OGG_TAG, libvorbis $VORBIS_TAG  https://xiph.org  (BSD)
T
fi
cp "$FF/"{ffmpeg,ffprobe,LICENSE.txt,SOURCE.txt} "$SP/tools/ffmpeg/"

# ---- The app: exactly the committed files, plus its packages ----------
git archive --format=tar HEAD | tar -xf - -C "$APP"
printf '{"sha":"%s"}' "$(git rev-parse HEAD)" > "$APP/.showpilot-build.json"
cp "$APP/windows/launcher.js" "$SP/versions/launcher.js"
(cd "$APP" && npm install --omit=dev --no-audit --no-fund --loglevel=error)
(cd "$APP" && "$SP/runtime/bin/node" -e "new (require('better-sqlite3'))(':memory:').close(); require('bcrypt')")

# ---- ShowPilot in Applications: the icon in the menu bar --------------
A=$ROOT/Applications/ShowPilot.app/Contents
mkdir -p "$A/MacOS" "$A/Resources"
version=$("$SP/runtime/bin/node" -p "require('$APP/package.json').version")
numeric=${version%%-*}
sed "s/@VERSION@/$numeric/" mac/Info.plist > "$A/Info.plist"
xcrun swiftc -O -swift-version 5 -target arm64-apple-macosx$MIN_MACOS mac/manager/main.swift -o "$A/MacOS/ShowPilot"
mkdir "$SP/manager"; cp mac/manager/service "$SP/manager/"; chmod 755 "$SP/manager/service"
iconset=$OUT/work/icon.iconset; mkdir "$iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s mac/icon.png --out "$iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) mac/icon.png --out "$iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$A/Resources/ShowPilot.icns"

mkdir -p "$ROOT/Library/LaunchDaemons" "$ROOT/Library/LaunchAgents"
cp mac/dev.showpilot.server.plist "$ROOT/Library/LaunchDaemons/"
cp mac/dev.showpilot.manager.plist "$ROOT/Library/LaunchAgents/"
cp mac/uninstall.command "$SP/Uninstall ShowPilot.command"
chmod 755 "$SP/Uninstall ShowPilot.command"

# ---- Signing ----------------------------------------------------------
if [ -n "${MAC_APP_IDENTITY:-}" ]; then
  sign() { codesign --force --timestamp --options runtime --sign "$MAC_APP_IDENTITY" "$@"; }
  find "$SP/versions" -name '*.node' -print0 | while IFS= read -r -d '' f; do
    if file -b "$f" | grep -q Mach-O; then sign "$f"; fi
  done
  sign "$SP/tools/ffmpeg/ffmpeg" "$SP/tools/ffmpeg/ffprobe"
  sign --entitlements mac/node.entitlements "$SP/runtime/bin/node"
  sign "$ROOT/Applications/ShowPilot.app"
else
  echo 'Not signed: macOS will warn about this installer.'
  codesign --force --sign - "$SP/tools/ffmpeg/ffmpeg" "$SP/tools/ffmpeg/ffprobe"
  codesign --force --sign - "$ROOT/Applications/ShowPilot.app"
fi

# ---- The installer ----------------------------------------------------
# Not relocatable: otherwise macOS may "update" a copy of ShowPilot.app
# somewhere else on the disk instead of installing this one.
xattr -cr "$ROOT"
pkgbuild --analyze --root "$ROOT" "$OUT/work/components.plist" >/dev/null
PB() { /usr/libexec/PlistBuddy -c "$1" "$OUT/work/components.plist"; }
for ((i = 0; ; i++)); do
  PB "Print :$i" >/dev/null 2>&1 || break
  for k in BundleIsRelocatable BundleIsVersionChecked; do PB "Set :$i:$k false" 2>/dev/null || PB "Add :$i:$k bool false"; done
done
plutil -p "$OUT/work/components.plist"
mkdir "$OUT/work/scripts" "$OUT/work/resources"
sed "s/@NUMERIC@/$numeric/" mac/scripts/preinstall > "$OUT/work/scripts/preinstall"
cp mac/scripts/postinstall "$OUT/work/scripts/"; chmod 755 "$OUT/work/scripts/"*
pkgbuild --root "$ROOT" --component-plist "$OUT/work/components.plist" --scripts "$OUT/work/scripts" \
  --identifier dev.showpilot.server --version "$numeric" --ownership recommended --install-location / "$OUT/work/ShowPilot-core.pkg"
cp LICENSE "$OUT/work/resources/LICENSE.txt"; cp mac/welcome.html mac/done.html "$OUT/work/resources/"
sed -e "s/@VERSION@/$numeric/g" -e "s/@MIN@/$MIN_MACOS/" mac/distribution.xml > "$OUT/work/distribution.xml"
if [ -n "${MAC_INSTALLER_IDENTITY:-}" ]; then sig=(--sign "$MAC_INSTALLER_IDENTITY" --timestamp); else sig=(); fi
productbuild --distribution "$OUT/work/distribution.xml" --resources "$OUT/work/resources" --package-path "$OUT/work" ${sig[@]+"${sig[@]}"} "$OUT/ShowPilot.pkg"
if [ -n "${MAC_NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$OUT/ShowPilot.pkg" --keychain-profile "$MAC_NOTARY_PROFILE" --wait
  xcrun stapler staple "$OUT/ShowPilot.pkg"
fi
echo "ShowPilot $version"; ls -lh "$OUT/ShowPilot.pkg"
