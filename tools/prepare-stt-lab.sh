#!/usr/bin/env bash
# Prepare the standalone experiment AFTER the existing PWA build.
# No runtime CDN dependencies and no changes to package.json or its lockfile.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
# Fail PR builds on standalone logic regressions before large downloads.
node "$root/tools/test-stt-lab.mjs"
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
for name in bundle.min.js vad.worklet.bundle.min.js; do
  copy_asset "$tmp/vad/dist/$name" "$out/vendor/$name"
done
copy_asset "$tmp/ort/dist/ort.wasm.min.js" "$out/vendor/ort.wasm.min.js"
# Include the WASM-only runtime and its JS bindings. Do not ship the unused WebGPU/JSEP runtime.
for name in ort-wasm-simd-threaded.mjs ort-wasm-simd-threaded.wasm; do
  copy_asset "$tmp/ort/dist/$name" "$out/vendor/$name"
done
copy_asset "$tmp/vosk/dist/vosk.js" "$out/vendor/vosk.js"
# Use the exact upstream Silero 6.2.1 weights tested by the native benchmark,
# not whichever v6 revision the browser package happens to bundle.
download "https://raw.githubusercontent.com/snakers4/silero-vad/v6.2.1/src/silero_vad/data/silero_vad.onnx" "$out/vendor/silero_vad_v6.onnx" || {
  printf 'Trying the pinned PyPI wheel for Silero 6.2.1\n'
  python3 -m pip download --no-deps --only-binary=:all: --dest "$tmp" silero-vad==6.2.1
  wheel="$(find "$tmp" -maxdepth 1 -name 'silero_vad-6.2.1-*.whl' -print -quit)"
  test -n "$wheel"
  unzip -p "$wheel" silero_vad/data/silero_vad.onnx > "$out/vendor/silero_vad_v6.onnx"
}
test "$(wc -c < "$out/vendor/silero_vad_v6.onnx")" -gt 2000000
sha256sum "$out/vendor/silero_vad_v6.onnx"
# License texts and upstream Vosk notices are checked into the repo, not fetched
# from mutable or unavailable raw.githubusercontent.com URLs at build time.
copy_asset "$root/experiments/stt-lab/THIRD_PARTY_LICENSES.txt" "$out/THIRD_PARTY_LICENSES.txt"
# Also preserve all license/notice files actually supplied with each pinned package,
# including ONNX Runtime's third-party notices when present.
for package in vad ort vosk; do
  while IFS= read -r -d '' notice; do
    relative="$(realpath --relative-to="$tmp/$package" "$notice")"
    dest="$out/vendor/licenses/$package/$relative"
    mkdir -p "$(dirname "$dest")"
    cp "$notice" "$dest"
  done < <(find "$tmp/$package" -type f \( -iname 'license*' -o -iname 'notice*' -o -iname 'copying*' -o -iname 'thirdpartynotices*' -o -iname 'third-party-notices*' \) -print0)
done
for name in vosk-model-en-us-0.22-lgraph; do
  download "https://alphacephei.com/vosk/models/$name.zip" "$tmp/$name.zip"
  unzip -q "$tmp/$name.zip" -d "$tmp"
  for required in am/final.mdl conf/model.conf graph/HCLr.fst graph/Gr.fst; do
    if [ ! -s "$tmp/$name/$required" ]; then
      printf 'Missing required Vosk model file: %s/%s\n' "$name" "$required" >&2
      find "$tmp/$name" -maxdepth 3 -type f -print >&2
      exit 1
    fi
  done
  tar -C "$tmp" -czf "$out/models/$name.tar.gz" "$name"
  tar -tzf "$out/models/$name.tar.gz" > "$tmp/$name.list"
  grep -Fx "$name/am/final.mdl" "$tmp/$name.list" >/dev/null
done
mkdir -p "$target"
cp -a "$out/." "$target/"
printf 'STT Lab prepared at %s\n' "$target"
du -sh "$target"
