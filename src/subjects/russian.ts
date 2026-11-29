import { createSeededRandom, shuffleWith } from "../domain/random";
import type { ChoiceSubject } from "../core/choiceSubject";
import curriculum from "./russian-words.json";

// Some supplied distractors are valid in a different meaning or grammatical form.
const contexts: Partial<Record<string, string>> = {
  "петух": "На заборе кукарекает …",
  "русский": "В школе мы учим … язык.",
  "до свидания": "Что говорят при прощании?",
  "скоро": "Поезд приедет …",
  "стакан": "На столе стоит пустой …",
  "яблоко": "На ветке висит одно спелое …",
  "около": "Мы встретились … школы.",
  "потом": "Сначала уроки, … прогулка.",
  "трамвай": "К остановке подъехал один …",
  "шоссе": "Машины едут по широкому …",
  "Новый год": "Как называется праздник 1 января?",
  "С Новым годом!": "Как поздравляют 1 января?",
  "С днём рождения!": "Как поздравляют именинника?",
};

export const russian: ChoiceSubject = {
  id: "russian",
  title: "Словарные слова",
  defaultGroups: ["1"],
  groups: [1, 2, 3, 4].map((grade) => ({ id: String(grade), label: grade + " класс" })),
  cards: curriculum.words.map(({ word, grade, mask, options, answer }) => {
    const [before, between, after] = mask.split("_");
    const fill = (pair: string) => before + pair[0] + between + pair[1] + after;
    return {
      id: word,
      groups: [String(grade)],
      question(seed) {
        return {
          instruction: "Выбери верное написание",
          text: mask,
          context: contexts[word],
          answer: fill(answer),
          options: shuffleWith(options.map(fill), createSeededRandom(seed)),
        };
      },
    };
  }),
};
