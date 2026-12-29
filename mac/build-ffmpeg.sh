#!/bin/bash
# ffmpeg for Apple silicon, with MP3 (LAME) and Ogg Vorbis built in.
# Used by build.sh: build-ffmpeg.sh <work folder holding the sources>
set -euxo pipefail
W=$1 P=$1/out J=$(sysctl -n hw.ncpu)
F="-arch arm64 -mmacosx-version-min=$MIN_MACOS"
export MACOSX_DEPLOYMENT_TARGET=$MIN_MACOS
mkdir -p "$P" "$W/b/lame" "$W/b/ffmpeg"

# LAME's list of computers is from 2017 and has no Apple silicon; calling it
# "arm-apple" builds the same plain C code.
(cd "$W/b/lame" && CC=clang CFLAGS="-O2 $F" LDFLAGS="$F" "$W/lame/configure" --build=arm-apple-darwin --host=arm-apple-darwin \
  --prefix="$P" --disable-shared --enable-static --disable-frontend --disable-decoder --disable-gtktest --disable-nasm && make -j"$J" && make install)
for l in ogg vorbis; do
  cmake -S "$W/$l" -B "$W/b/$l" -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET="$MIN_MACOS" \
    -DCMAKE_INSTALL_PREFIX="$P" -DCMAKE_PREFIX_PATH="$P" -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTING=OFF -DINSTALL_DOCS=OFF
  cmake --build "$W/b/$l" -j "$J" --target install
done
(cd "$W/b/ffmpeg" && PKG_CONFIG_LIBDIR="$P/lib/pkgconfig" "$W/ffmpeg/configure" --prefix="$P" --cc=clang \
  --extra-cflags="$F -I$P/include" --extra-ldflags="$F -L$P/lib" --pkg-config-flags=--static \
  --disable-autodetect --disable-doc --disable-ffplay --disable-network --disable-debug --enable-zlib --enable-libmp3lame --enable-libvorbis \
  && make -j"$J" && make install)
