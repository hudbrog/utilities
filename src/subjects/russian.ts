import { createSeededRandom, shuffleWith } from "../domain/random";
import type { ChoiceSubject } from "../core/choiceSubject";
import words from "./russian-words.json";

function stressOptions(word: string) {
  const plain = word.replace("\u0301", "");
  return Array.from(plain).flatMap((letter, index) =>
    "аеёиоуыэюя".includes(letter)
      ? [plain.slice(0, index + 1) + "\u0301" + plain.slice(index + 1)]
      : [],
  );
}

export const russian: ChoiceSubject = {
  id: "russian",
  title: "Словарные слова",
  defaultGroups: ["first", "stress"],
  groups: [
    { id: "first", label: "Первые 16 слов" },
    { id: "second", label: "Ещё 16 слов" },
    { id: "stress", label: "Слова с ударением" },
  ],
  cards: words.map(([id, stressed, ...misspellings], index) => {
    const spelling = misspellings.length > 0;
    const answer = spelling ? stressed.replace("\u0301", "") : stressed;
    return {
      id,
      groups: [spelling ? (index < 16 ? "first" : "second") : "stress"],
      question(seed) {
        const options = spelling ? [answer, ...misspellings] : stressOptions(stressed);
        return {
          instruction: spelling ? "Как пишется слово?" : "Где ударение?",
          recording: "audio/" + id + ".mp3",
          answer,
          options: shuffleWith(options, createSeededRandom(seed)),
        };
      },
    };
  }),
};
