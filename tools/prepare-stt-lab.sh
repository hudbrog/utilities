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
  curl --fail --location --silent --show-error --retry 3 --connect-timeout 20 --max-time 300 "$1" -o "$2"
}
cdn="https://cdn.jsdelivr.net/npm"
vad="$cdn/@ricky0123/vad-web@0.0.31"
ort="$cdn/onnxruntime-web@1.22.0"
vosk="$cdn/vosk-browser@0.0.8"
for name in bundle.min.js vad.worklet.bundle.min.js silero_vad_v5.onnx; do
  download "$vad/dist/$name" "$out/vendor/$name"
done
for name in ort.wasm.min.js ort-wasm-simd-threaded.mjs ort-wasm-simd-threaded.wasm; do
  download "$ort/dist/$name" "$out/vendor/$name"
done
download "$vosk/dist/vosk.js" "$out/vendor/vosk.js"
# Keep upstream notices with the distributed assets.
download "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE" "$out/vendor/LICENSE-onnxruntime"
download "$vosk/LICENSE" "$out/vendor/LICENSE-vosk-browser" || download "https://www.apache.org/licenses/LICENSE-2.0.txt" "$out/vendor/LICENSE-vosk-browser"
download "https://raw.githubusercontent.com/ricky0123/vad/master/LICENSE" "$out/vendor/LICENSE-vad"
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
mkdir -p "$(dirname "$target")"
rm -rf "$target"
mv "$out" "$target"
printf 'STT Lab prepared at %s\n' "$target"
du -sh "$target"
