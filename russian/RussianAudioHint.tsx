import { useEffect, useRef, useState } from "react";
import audio from "../src/generated/russianAudio.json";
import sentences from "../src/generated/russianSentences.json";
import { playRecordedClip, unlockRecordedAudio } from "../src/infrastructure/speech/recordedAudio";

const clips: Readonly<Record<string, readonly number[]>> = audio.clips;
const sentenceClips: Readonly<Record<string, readonly number[]>> = sentences.clips;

export function RussianAudioHint({ word, sentence }: { word: string; sentence?: string }) {
  const hasSentence = sentence !== undefined && Object.hasOwn(sentenceClips, sentence);
  const active = useRef<AbortController | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => active.current?.abort(), [word, sentence]);

  async function listen() {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    try {
      unlockRecordedAudio();
      const [pack, start, length] = hasSentence ? sentenceClips[sentence] : clips[word];
      const packs = hasSentence ? sentences.packs : audio.packs;
      const url = new URL("./audio/" + packs[pack], document.baseURI).href;
      await playRecordedClip({ url, start, length }, request.signal, () => setFailed(false));
    } catch {
      if (!request.signal.aborted) setFailed(true);
    }
  }

  return <div className="audio-hint">
    <button type="button" className="link" onClick={() => void listen()}>
      <span aria-hidden="true">🔊</span> {hasSentence ? "Послушать предложение" : "Послушать слово"}
    </button>
    {failed && <p className="error" role="status">Не удалось воспроизвести запись. Нажми ещё раз.</p>}
  </div>;
}
