import { currentTrainerId } from "../../homeIcon";
import index from "../../generated/englishAudio.json";

const english = import.meta.env.MODE !== "russian" && import.meta.env.MODE !== "multiplication" && currentTrainerId() === "english";
const clips: Readonly<Record<string, readonly number[]>> = english ? index.clips : {};
export const englishPacks = english ? index.packs.map((name) => import.meta.env.BASE_URL + "audio/en/" + name) : [];

export function findEnglishClip(text: string) {
  const key = text.trim().toLowerCase();
  if (!Object.hasOwn(clips, key)) return null;
  const [pack, start, length] = clips[key];
  return { url: englishPacks[pack], start, length };
}

export { playRecordedClip as playEnglishClip, unlockRecordedAudio as unlockEnglishAudio } from "./recordedAudio";
