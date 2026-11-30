let context: AudioContext | undefined;
let unlocking: Promise<void> | undefined;
let lastPack: { url: string; bytes: Promise<ArrayBuffer> } | undefined;

function audioContext() {
  if (!context || context.state === "closed") context = new AudioContext();
  return context;
}

// Resume inside the tap itself. Scoring and IndexedDB finish after Safari's user gesture.
export function unlockRecordedAudio() {
  if (typeof AudioContext === "undefined") return;
  const ctx = audioContext();
  if (ctx.state !== "running") {
    unlocking = ctx.resume().catch(() => {});
  }
}

function loadPack(url: string) {
  if (lastPack?.url !== url) {
    const bytes = fetch(url).then((response) => {
      if (!response.ok) throw new Error("recorded-audio-pack-unavailable");
      return response.arrayBuffer();
    }).catch((error: unknown) => {
      if (lastPack?.bytes === bytes) lastPack = undefined;
      throw error;
    });
    lastPack = { url, bytes };
  }
  return lastPack.bytes;
}

export async function playRecordedClip(clip: { url: string; start: number; length: number },
  signal: AbortSignal, onStarted: () => void) {
  const ctx = audioContext();
  if (ctx.state !== "running") await unlocking;
  signal.throwIfAborted();
  if (ctx.state !== "running") throw new Error("recorded-audio-needs-tap");

  const pack = await loadPack(clip.url);
  signal.throwIfAborted();
  if (clip.start + clip.length > pack.byteLength) throw new Error("recorded-audio-pack-truncated");
  const buffer = await ctx.decodeAudioData(pack.slice(clip.start, clip.start + clip.length));
  signal.throwIfAborted();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  try {
    await new Promise<void>((resolve, reject) => {
      const stop = () => { source.stop(); };
      source.onended = () => {
        signal.removeEventListener("abort", stop);
        resolve();
      };
      signal.addEventListener("abort", stop, { once: true });
      try {
        source.start();
        onStarted();
      } catch (error) {
        signal.removeEventListener("abort", stop);
        reject(error);
      }
    });
  } finally {
    source.disconnect();
  }
}
