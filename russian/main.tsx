import { createRoot } from "react-dom/client";
import { ChoiceApp } from "../src/features/choice/ChoiceApp";
import { createRussianStore } from "../src/subjects/russianStore";
import { RussianAudioHint } from "./RussianAudioHint";
import words from "../src/generated/russianAudio.json";
import sentences from "../src/generated/russianSentences.json";

const offlineAssets = [...words.packs, ...sentences.packs].map((name) => new URL("./audio/" + name, document.baseURI).href);
const store = createRussianStore();
createRoot(document.getElementById("root")!).render(<ChoiceApp store={store} offlineAssets={offlineAssets} AudioHint={RussianAudioHint} />);
