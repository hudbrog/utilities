import type { ChoiceCard, ChoiceSubject } from "../core/choiceSubject";
import { createSeededRandom, shuffleWith } from "../domain/random";

const factors = Array.from({ length: 10 }, (_, index) => index + 1);

function productCard(a: number, b: number): ChoiceCard {
  return {
    id: a + "x" + b,
    groups: [...new Set([String(a), String(b)])],
    question(seed, activeGroups) {
      const random = createSeededRandom(seed);
      const preferred = [a, b].filter((factor) => activeGroups.includes(String(factor)));
      const first = shuffleWith(preferred.length ? preferred : [a, b], random)[0];
      const second = first === a ? b : a;
      const product = a * b;
      const nearby = [product + a, product - a, product + b, product - b, product + 1, product - 1];
      const candidates = [...new Set([...shuffleWith(nearby, random), product - 2, product + 2, product + 3])]
        .filter((value) => value > 0 && value <= 100 && value !== product);
      return {
        instruction: "Сколько получится?",
        text: first + " × " + second,
        answer: String(product),
        options: shuffleWith([product, ...candidates.slice(0, 3)], random).map(String),
      };
    },
  };
}

export const multiplication: ChoiceSubject = {
  id: "multiplication",
  title: "Таблица умножения",
  defaultGroups: ["2"],
  groups: factors.map((n) => ({ id: String(n), label: "На " + n })),
  cards: factors.flatMap((a) => factors.filter((b) => b >= a).map((b) => productCard(a, b))),
};
