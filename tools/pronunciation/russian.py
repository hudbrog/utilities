"""Generate offline Russian spelling hints from the curriculum using Piper and FFmpeg."""
import argparse
import hashlib
import io
import json
import subprocess
import wave
from itertools import groupby
from pathlib import Path

from piper import PiperVoice

ROOT = Path(__file__).resolve().parents[2]
PACKS = ROOT / "russian/public/audio"
INDEX = ROOT / "src/generated/russianAudio.json"
# Supply the reading used on the card where the speech dictionary needs context.
SPOKEN = {
    "щавель": "щаве́ль",
    "потом": "пото́м",
    "семена": "семена́",
    "шоссе": "шоссэ́",
    "День 8 Марта": "День восьмого марта",
}


def record(voice, word):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        voice.synthesize_wav(SPOKEN.get(word, word), wav)
    return subprocess.run([
        "ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-c:a", "libmp3lame",
        "-b:a", "48k", "-id3v2_version", "0", "-write_xing", "0", "-f", "mp3", "pipe:1",
    ], input=buffer.getvalue(), stdout=subprocess.PIPE, check=True).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Path to ru_RU-denis-medium.onnx")
    args = parser.parse_args()
    voice = PiperVoice.load(args.model)
    words = json.loads((ROOT / "src/subjects/russian-words.json").read_text())["words"]
    PACKS.mkdir(parents=True, exist_ok=True)
    previous = json.loads(INDEX.read_text())["packs"] if INDEX.exists() else []
    names, clips = [], {}
    for grade, cards in groupby(sorted(words, key=lambda w: w["grade"]), key=lambda w: w["grade"]):
        pack = bytearray()
        for card in cards:
            word = card["word"]
            clip = record(voice, word)
            clips[word] = [len(names), len(pack), len(clip)]
            pack.extend(clip)
        digest = hashlib.sha256(pack).hexdigest()[:16]
        name = f"ru-{grade}-{digest}.pack"
        (PACKS / name).write_bytes(pack)
        names.append(name)
        print(f"Grade {grade}: {len(pack):,} bytes", flush=True)
    INDEX.write_text(json.dumps({"packs": names, "clips": clips}, ensure_ascii=False, indent=2) + "\n")
    for name in set(previous) - set(names):
        (PACKS / name).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
