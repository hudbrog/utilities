"""Build the bundled Russian dictation clips. Requires piper-tts and ffmpeg."""
import argparse
import io
import json
import subprocess
import wave
from pathlib import Path

from piper import PiperVoice

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument("model", type=Path, help="Path to ru_RU-denis-medium.onnx")
args = parser.parse_args()
voice = PiperVoice.load(args.model)
destination = ROOT / "russian/public/audio"
destination.mkdir(parents=True, exist_ok=True)
words = json.loads((ROOT / "src/subjects/russian-words.json").read_text())
for word_id, accented, *_ in words:
    word = accented.replace("\u0301", "")
    # Catch dictionary/model changes that would teach a different stress.
    phones = voice.phonemize(word)[0]
    vowels = "aeiouyɑɔɐəɛɪʌɵ"
    stressed_syllable = sum(p in vowels for p in phones[:phones.index("ˈ")]) + 1
    intended = sum(c in "аеёиоуыэюя" for c in accented.split("\u0301")[0])
    if stressed_syllable != intended:
        raise ValueError(f"Unexpected pronunciation for {accented}: {phones}")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        voice.synthesize_wav(word, wav)
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", "pipe:0",
        "-codec:a", "libmp3lame", "-b:a", "64k", str(destination / (word_id + ".mp3")),
    ], input=buffer.getvalue(), check=True)
