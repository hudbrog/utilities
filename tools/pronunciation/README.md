# Generating English recordings

Run from the repository root with Python 3.12 and FFmpeg (with libmp3lame).
The CPU build is sufficient. The model and voice weights stay on the build machine.

```sh
python3 -m venv .curriculum/kokoro-env
. .curriculum/kokoro-env/bin/activate
pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
pip install 'kokoro-onnx==0.4.9' 'misaki[en]==0.9.4' 'transformers<5' 'spacy>=3.8,<3.9'
pip install https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
assets=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
curl -fL "$assets/kokoro-v1.0.onnx" -o .curriculum/kokoro.onnx
curl -fL "$assets/voices-v1.0.bin" -o .curriculum/voices.bin
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 python tools/pronunciation/generate.py \
  --model .curriculum/kokoro.onnx --voices .curriculum/voices.bin
pnpm build && pnpm build:verify
```

The generator reads canonical English from Duolingo and every course in
`src/domain/curriculum/bundled.json`, deduplicates
case and surrounding whitespace, and renders each missing word with the US
Misaki pronunciation dictionary. Set an entry in `PHONES` for a sense-specific
pronunciation (e.g. *live* meaning «жить»), or in `SPOKEN` for an expansion.
For selected short words in `SECOND_TAKE`, the generator records two readings
and keeps the second one to improve final consonants. Listen to the changed
recordings before shipping.

Each pack contains independent 24 kHz mono MP3 clips. Its index stores the pack
number, byte offset and length for each word. Existing packs supply unchanged clips
on the next run. Duolingo and Academy Stars keep their original 16 hash buckets.
Words unique to the additional courses use four more buckets.
Commit `public/audio/en/` and `src/generated/englishAudio.json` together.

## Russian spelling hints

Run the following from the repository root with FFmpeg available. Keep the
voice model and its adjacent configuration file in the same directory.

```sh
python3 -m venv .curriculum/piper-env
. .curriculum/piper-env/bin/activate
pip install 'piper-tts==1.8.0'
model=ru_RU-denis-medium.onnx
base=https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/denis/medium
curl -fL "$base/$model" -o ".curriculum/$model"
curl -fL "$base/$model.json" -o ".curriculum/$model.json"
python tools/pronunciation/russian.py ".curriculum/$model"
python tools/pronunciation/russian.py --sentences ".curriculum/$model"
pnpm build && pnpm build:verify
```

The two commands generate word and sentence packs independently. Each index uses
the exact word or sentence as its lookup key. Adjust `SPOKEN` for stress or
dates. Commit the packs under `russian/public/audio/` together with the
corresponding index in `src/generated/`.
