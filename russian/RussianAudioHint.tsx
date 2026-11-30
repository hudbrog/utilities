import { useEffect, useRef, useState } from "react";
import audio from "../src/generated/russianAudio.json";
import { playRecordedClip, unlockRecordedAudio } from "../src/infrastructure/speech/recordedAudio";

const clips: Readonly<Record<string, readonly number[]>> = audio.clips;

export function RussianAudioHint({ word }: { word: string }) {
  const active = useRef<AbortController | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => active.current?.abort(), [word]);

  async function listen() {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    try {
      unlockRecordedAudio();
      const [pack, start, length] = clips[word];
      const url = new URL("./audio/" + audio.packs[pack], document.baseURI).href;
      await playRecordedClip({ url, start, length }, request.signal, () => setFailed(false));
    } catch {
      if (!request.signal.aborted) setFailed(true);
    }
  }

  return <div className="audio-hint">
    <button type="button" className="link" onClick={() => void listen()}>
      <span aria-hidden="true">🔊</span> Послушать слово
    </button>
    {failed && <p className="error" role="status">Не удалось воспроизвести слово. Нажми ещё раз.</p>}
  </div>;
}
