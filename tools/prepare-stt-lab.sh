#!/usr/bin/env bash
# Prepare the standalone experiment AFTER the existing PWA build.
# No runtime CDN dependencies and no changes to package.json or its lockfile.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/dist/stt-lab"
if [ "$#" -gt 0 ]; then out="$1"; fi
target="$out"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
out="$tmp/site"
mkdir -p "$out/vendor" "$out/models"
cp "$root/experiments/stt-lab/index.html" "$out/index.html"
download() {
  printf 'Downloading %s\n' "$1"
  curl --fail --location --silent --show-error --retry 3 --connect-timeout 20 --max-time 300 "$1" -o "$2" || {
    printf 'Download failed: %s\n' "$1" >&2
    return 1
  }
  test -s "$2"
}
# Download actual npm tarballs instead of relying on individual CDN URLs.
# Pack into a temporary directory, without installing dependencies or running package scripts.
pack() {
  local spec="$1" dest="$2" archive
  printf 'Packing %s\n' "$spec" >&2
  mkdir -p "$dest"
  archive="$(npm pack --ignore-scripts --pack-destination "$tmp" --silent "$spec")"
  test -s "$tmp/$archive"
  tar -xzf "$tmp/$archive" --strip-components=1 -C "$dest"
}
copy_asset() {
  local from="$1" to="$2"
  printf 'Copying %s\n' "$from"
  if [ ! -s "$from" ]; then
    printf 'Required asset missing: %s\n' "$from" >&2
    ls -la "$(dirname "$from")" >&2
    return 1
  fi
  cp "$from" "$to"
}
pack "@ricky0123/vad-web@0.0.31" "$tmp/vad"
pack "onnxruntime-web@1.22.0" "$tmp/ort"
pack "vosk-browser@0.0.8" "$tmp/vosk"
for name in bundle.min.js vad.worklet.bundle.min.js silero_vad_v5.onnx; do
  copy_asset "$tmp/vad/dist/$name" "$out/vendor/$name"
done
copy_asset "$tmp/ort/dist/ort.wasm.min.js" "$out/vendor/ort.wasm.min.js"
# Include the WASM-only runtime and its JS bindings. Do not ship the unused WebGPU/JSEP runtime.
for name in ort-wasm-simd-threaded.mjs ort-wasm-simd-threaded.wasm; do
  copy_asset "$tmp/ort/dist/$name" "$out/vendor/$name"
done
copy_asset "$tmp/vosk/dist/vosk.js" "$out/vendor/vosk.js"
# npm archives normally include the package's license. Preserve that exact notice.
copy_license() {
  local src="$1" dest="$2" fallback="$3" license
  license="$(find "$src" -maxdepth 1 -type f -iname 'license*' -print -quit)"
  if [ -n "$license" ]; then
    cp "$license" "$dest"
  else
    download "$fallback" "$dest"
  fi
}
copy_license "$tmp/ort" "$out/vendor/LICENSE-onnxruntime" "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE"
copy_license "$tmp/vosk" "$out/vendor/LICENSE-vosk-browser" "https://raw.githubusercontent.com/ccoreilly/vosk-browser/master/LICENSE"
copy_license "$tmp/vad" "$out/vendor/LICENSE-vad" "https://raw.githubusercontent.com/ricky0123/vad/master/LICENSE"
download "https://raw.githubusercontent.com/snakers4/silero-vad/master/LICENSE" "$out/vendor/LICENSE-silero"
for name in vosk-model-small-en-us-0.15 vosk-model-small-ru-0.22; do
  download "https://alphacephei.com/vosk/models/$name.zip" "$tmp/$name.zip"
  unzip -q "$tmp/$name.zip" -d "$tmp"
  test -s "$tmp/$name/am/final.mdl"
  test -s "$tmp/$name/conf/model.conf"
  test -s "$tmp/$name/graph/HCLr.fst"
  test -s "$tmp/$name/graph/Gr.fst"
  tar -C "$tmp" -czf "$out/models/$name.tar.gz" "$name"
  tar -tzf "$out/models/$name.tar.gz" > "$tmp/$name.list"
  grep -Fx "$name/am/final.mdl" "$tmp/$name.list" >/dev/null
done
mkdir -p "$target"
cp -a "$out/." "$target/"
printf 'STT Lab prepared at %s\n' "$target"
du -sh "$target"
