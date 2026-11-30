"""Generate offline Russian spelling hints from the curriculum using Piper and FFmpeg."""
import argparse
import hashlib
import io
import json
import subprocess
import wave
from collections import defaultdict
from pathlib import Path

from piper import PiperVoice

ROOT = Path(__file__).resolve().parents[2]
PACKS = ROOT / "russian/public/audio"
GENERATED = ROOT / "src/generated"
# Supply the reading used on the card where the speech dictionary needs context.
SPOKEN = {
    "щавель": "щаве́ль",
    "потом": "пото́м",
    "семена": "семена́",
    "шоссе": "шоссэ́",
    "День 8 Марта": "День восьмого марта",
    "Мы отмечаем День 8 Марта.": "Мы отмечаем день восьмого марта.",
}


def record(voice, text):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        voice.synthesize_wav(SPOKEN.get(text, text), wav)
    return subprocess.run([
        "ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-c:a", "libmp3lame",
        "-b:a", "48k", "-id3v2_version", "0", "-write_xing", "0", "-f", "mp3", "pipe:1",
    ], input=buffer.getvalue(), stdout=subprocess.PIPE, check=True).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Path to ru_RU-denis-medium.onnx")
    parser.add_argument("--sentences", action="store_true", help="Generate the sentence hints instead of single words")
    args = parser.parse_args()
    voice = PiperVoice.load(args.model)
    words = json.loads((ROOT / "src/subjects/russian-words.json").read_text())["words"]
    PACKS.mkdir(parents=True, exist_ok=True)
    if args.sentences:
        index = GENERATED / "russianSentences.json"
        groups = {"sentences": list(dict.fromkeys(card["context"] for card in words if card.get("context")))}
    else:
        index = GENERATED / "russianAudio.json"
        groups = defaultdict(list)
        for card in words:
            groups[card["grade"]].append(card["word"])
    previous = json.loads(index.read_text())["packs"] if index.exists() else []
    names, clips = [], {}
    for group, texts in groups.items():
        pack = bytearray()
        for text in texts:
            clip = record(voice, text)
            clips[text] = [len(names), len(pack), len(clip)]
            pack.extend(clip)
        digest = hashlib.sha256(pack).hexdigest()[:16]
        name = f"ru-{group}-{digest}.pack"
        (PACKS / name).write_bytes(pack)
        names.append(name)
        print(f"{group}: {len(pack):,} bytes", flush=True)
    index.write_text(json.dumps({"packs": names, "clips": clips}, ensure_ascii=False, indent=2) + "\n")
    for name in set(previous) - set(names):
        (PACKS / name).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
