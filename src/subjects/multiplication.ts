import type { ChoiceCard, ChoiceSubject } from "../core/choiceSubject";
import { createSeededRandom, shuffleWith, type RandomSource } from "../domain/random";

const factors = Array.from({ length: 10 }, (_, i) => i + 1);
const facts = factors.flatMap((a) => factors.map((b) => ({
  a, b, product: a * b, expression: a + " × " + b,
})));
type Fact = (typeof facts)[number];

function productChoices({ a, b, product }: Fact, random: RandomSource) {
  const nearby = [product + a, product - a, product + b, product - b, product + 1, product - 1];
  const candidates = [...new Set([...shuffleWith(nearby, random), product - 2, product + 2, product + 3])]
    .filter((value) => value > 0 && value <= 100 && value !== product);
  return shuffleWith([product, ...candidates.slice(0, 3)], random).map(String);
}

function expressionChoices(fact: Fact, groups: readonly string[], random: RandomSource) {
  // Eliminate every factorisation of the target, including the reversed pair.
  const distractors = facts.filter((other) => other.product !== fact.product &&
    (other.a === fact.a || groups.includes(String(other.a))));
  const sameRow = shuffleWith(distractors.filter((other) => other.a === fact.a), random);
  const options = [fact.expression];
  const products = new Set([fact.product]);
  for (const other of [sameRow[0], ...shuffleWith(distractors, random)]) {
    if (products.has(other.product)) continue;
    options.push(other.expression);
    products.add(other.product);
    if (options.length === 4) break;
  }
  return shuffleWith(options, random);
}

function productCard(fact: Fact): ChoiceCard {
  return {
    id: fact.a + "x" + fact.b,
    groups: [String(fact.a)],
    question(seed, activeGroups, reviews = 0) {
      const random = createSeededRandom(seed);
      // Start half of each block in each format and alternate at scheduled reviews.
      if ((fact.b + reviews) % 2 === 0) {
        return {
          instruction: "Как получить это число?",
          text: String(fact.product),
          answer: fact.expression,
          options: expressionChoices(fact, activeGroups, random),
        };
      }
      return {
        instruction: "Сколько получится?",
        text: fact.expression,
        answer: String(fact.product),
        options: productChoices(fact, random),
      };
    },
  };
}

export const multiplication: ChoiceSubject = {
  id: "multiplication",
  title: "Таблица умножения",
  defaultGroups: [],
  groups: factors.map((n) => ({ id: String(n), label: "На " + n })),
  cards: facts.map(productCard),
};
