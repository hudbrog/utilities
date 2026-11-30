import { createSeededRandom, shuffleWith } from "../domain/random";
import type { ChoiceSubject } from "../core/choiceSubject";
import curriculum from "./russian-words.json";

// Some supplied distractors are valid in a different meaning or grammatical form.
const contexts: Partial<Record<string, string>> = {
  "петух": "На заборе кукарекает …",
  "русский": "В школе мы учим … язык.",
  "до свидания": "Что говорят при прощании?",
  "стакан": "На столе стоит пустой …",
  "около": "Мы встретились … школы.",
  "потом": "Сначала уроки, … прогулка.",
  "трамвай": "К остановке подъехал один …",
  "шоссе": "Машины едут по широкому …",
  "С днём рождения!": "Как поздравляют именинника?",
};

export const russian: ChoiceSubject = {
  id: "russian",
  title: "Словарные слова",
  defaultGroups: ["1"],
  groups: [1, 2, 3, 4].map((grade) => ({ id: String(grade), label: grade + " класс" })),
  cards: curriculum.words.map(({ word, grade, mask, options, answer, context: sentence }) => {
    function fill(pair: string) {
      let slot = 0;
      return mask.replaceAll("_", () => {
        const letter = pair[slot++];
        return letter === curriculum.emptySlot ? "" : letter;
      });
    }
    // The target can be capitalized at the start of its example sentence.
    const context = sentence
      ? sentence.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "…").replaceAll("….", "…")
      : contexts[word];
    return {
      id: word,
      groups: [String(grade)],
      question(seed) {
        return {
          instruction: "Выбери верное написание",
          text: mask,
          context,
          spokenSentence: sentence,
          answer: fill(answer),
          options: shuffleWith(options.map(fill), createSeededRandom(seed)),
        };
      },
    };
  }),
};
