#!/usr/bin/env bash
# Checks what build.sh made and packages it as the zip the desktop app downloads: components.json's `ffmpeg` target
# (desktop/src-tauri/src/studio_local/components.json). See README.md beside this file.
#
#   scripts/ffmpeg/package.sh <build-out> <darwin-arm64|win32-x64> <dist-dir>
#
#   → <dist>/studio-ffmpeg-<target>.zip     every entry under studio-ffmpeg-<target>/:
#        ffmpeg, ffprobe (.exe on Windows), LICENSE.LGPL-2.1.txt, NOTICE.md, source/…, SHA256SUMS (of the files above)
#   → <dist>/studio-ffmpeg-<target>.txt     the archive's and each binary's SHA-256 and size, and the unpacked size
#
# It refuses a build whose programs do not run, lack the system's H.264 encoder (h264_videotoolbox / h264_mf), say
# they are GPL or non-free, or (macOS) link anything but the system's libraries or carry no valid signature, or
# (Windows) need a DLL that is not Windows' own. Run on the machine that built it.
set -euo pipefail

build="$(cd "${1:?usage: package.sh <build-out> <darwin-arm64|win32-x64> <dist-dir>}" && pwd)"
target="${2:?usage: package.sh <build-out> <darwin-arm64|win32-x64> <dist-dir>}"
dist="$(mkdir -p "${3:?usage: package.sh <build-out> <darwin-arm64|win32-x64> <dist-dir>}" && cd "$3" && pwd)"
case "$target" in
  darwin-arm64) exe=""; encoder=h264_videotoolbox ;;
  win32-x64) exe=".exe"; encoder=h264_mf ;;
  *) echo "package.sh: the target is darwin-arm64 or win32-x64, not $target" >&2; exit 1 ;;
esac
prefix="studio-ffmpeg-$target"
ffmpeg="$build/bin/ffmpeg$exe"
ffprobe="$build/bin/ffprobe$exe"
fail() { echo "package.sh: $*" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
size() { wc -c < "$1" | tr -d ' '; }

# ---- the programs run, and are what they say ---------------------------------------------------------------------------
[ -f "$ffmpeg" ] && [ -f "$ffprobe" ] || fail "no bin/ffmpeg$exe and bin/ffprobe$exe in $build"
echo "== -version"
# Each program's output is read whole before it is searched: a grep -q or head that stops early would end the program
# with SIGPIPE, and pipefail would read that as a failure.
version="$("$ffmpeg" -hide_banner -version)"; printf '%s\n' "$version" | sed -n 1p
version="$("$ffprobe" -hide_banner -version)"; printf '%s\n' "$version" | sed -n 1p
echo "== -encoders (the system's H.264 encoder: $encoder)"
encoders="$("$ffmpeg" -hide_banner -encoders 2>/dev/null)"
printf '%s\n' "$encoders" | grep -E " (h264_|aac)" || true
printf '%s\n' "$encoders" | grep -qw "$encoder" || fail "ffmpeg has no $encoder"
echo "== -buildconf"
buildconf="$("$ffmpeg" -hide_banner -buildconf 2>&1)"
printf '%s\n' "$buildconf"
case "$buildconf" in *enable-gpl*|*enable-nonfree*|*libx264*|*libx265*|*libfdk*) fail "the build says it is GPL or non-free" ;; esac
licence="$("$ffmpeg" -hide_banner -L 2>&1)"
printf '%s\n' "$licence" | grep -q "Lesser General Public License" || fail "ffmpeg -L does not say LGPL"
echo "== a second of test picture through the filters"
"$ffmpeg" -hide_banner -v error -f lavfi -i "testsrc2=size=320x240:rate=30:d=1" -vf "scale=160:120,format=yuv420p" -f null - || fail "ffmpeg does not run a filter graph"
"$ffprobe" -hide_banner -v error -f lavfi -i "testsrc2=size=64x64:rate=1:d=1" -show_entries stream=codec_name,width -of csv=p=0 || fail "ffprobe does not run"

case "$target" in
  darwin-arm64)
    echo "== architecture, libraries, signature"
    for b in "$ffmpeg" "$ffprobe"; do
      archs="$(lipo -archs "$b")"; [ "$archs" = arm64 ] || fail "$(basename "$b") is $archs, not arm64"
      libs="$(otool -L "$b" | tail -n +2 | awk '{print $1}')"
      printf '%s\n' "$libs"
      bad="$(printf '%s\n' "$libs" | grep -vE '^(/usr/lib/|/System/Library/)' || true)"
      [ -z "$bad" ] || fail "$(basename "$b") links $bad"
      codesign --verify --strict "$b" || fail "$(basename "$b") has no valid signature"
      codesign -dv "$b" 2>&1 | grep -E '^(Signature|Identifier)=' || true
    done ;;
  win32-x64)
    echo "== DLLs"
    for b in "$ffmpeg" "$ffprobe"; do
      dlls="$(objdump -p "$b" | sed -n 's/^[[:space:]]*DLL Name: //p' | tr -d '\r')"
      printf '%s\n' "$dlls"
      # Windows' own DLLs only: nothing from MinGW (libwinpthread, libgcc, libstdc++, zlib1) beside the .exe.
      bad="$(printf '%s\n' "$dlls" | grep -iE '^(lib|zlib|av|sw|post)' || true)"
      [ -z "$bad" ] || fail "$(basename "$b") needs $bad"
    done ;;
esac

# The system encoder itself: reported, not required (a CI runner is a virtual machine; the app probes its own computer
# with the runner's encoder-probe.ts before any export).
echo "== $encoder on this machine (informative)"
if "$ffmpeg" -hide_banner -v error -f lavfi -i "testsrc2=size=640x360:rate=30:d=1" -c:v "$encoder" -f null - 2>&1; then
  echo "$encoder encoded a second here"
else
  echo "$encoder did not encode here (not a failure: see above)"
fi

# ---- the archive ------------------------------------------------------------------------------------------------------
for f in LICENSE.LGPL-2.1.txt NOTICE.md source/build.sh source/configure.txt; do [ -f "$build/$f" ] || fail "no $f in $build"; done
tarball="$(cd "$build/source" && ls ffmpeg-*.tar.xz 2>/dev/null | head -1)"
[ -n "$tarball" ] || fail "no source/ffmpeg-*.tar.xz in $build"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
root="$stage/$prefix"
mkdir -p "$root/source"
cp "$ffmpeg" "$ffprobe" "$build/LICENSE.LGPL-2.1.txt" "$build/NOTICE.md" "$root/"
cp "$build/source/$tarball" "$build/source/build.sh" "$build/source/configure.txt" "$root/source/"
chmod 0755 "$root/ffmpeg$exe" "$root/ffprobe$exe"
files=("ffmpeg$exe" "ffprobe$exe" LICENSE.LGPL-2.1.txt NOTICE.md "source/$tarball" source/build.sh source/configure.txt)
( cd "$root" && for f in "${files[@]}"; do echo "$(sha256 "$f")  $f"; done > SHA256SUMS )
zip_out="$dist/$prefix.zip"
rm -f "$zip_out"
# -X: no extra attributes; -D: no folder entries; deflate (the app's unzip reads stored and deflated entries only).
( cd "$stage" && zip -q -X -D -r -9 "$zip_out" "$prefix" )

unpacked=0
for f in "${files[@]}" SHA256SUMS; do unpacked=$((unpacked + $(size "$root/$f"))); done
report="$dist/$prefix.txt"
{
  echo "target         $target"
  echo "archive        $prefix.zip"
  echo "sha256         $(sha256 "$zip_out")"
  echo "size           $(size "$zip_out")"
  echo "unpackedBytes  $unpacked"
  echo "ffmpeg$exe  sha256 $(sha256 "$root/ffmpeg$exe")  size $(size "$root/ffmpeg$exe")"
  echo "ffprobe$exe  sha256 $(sha256 "$root/ffprobe$exe")  size $(size "$root/ffprobe$exe")"
  echo "source         $tarball"
  echo
  echo "SHA256SUMS in the archive:"
  cat "$root/SHA256SUMS"
} > "$report"
echo "== $prefix.zip"
cat "$report"
