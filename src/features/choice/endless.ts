import type { ChoiceSubject } from "../../core/choiceSubject";
import { createSeededRandom, shuffleWith } from "../../domain/random";

// Keep only the current lap. Its number switches each fact to the opposite
// question format without reading or advancing the scheduled review count.
export function endlessRound(subject: ChoiceSubject, groups: readonly string[], seed: string,
  round: number, lastCardId?: string) {
  const cards = subject.cards.filter((card) => card.groups.some((group) => groups.includes(group)));
  const order = shuffleWith(cards, createSeededRandom(seed));
  if (order.length > 1 && order[0].id === lastCardId) {
    [order[0], order[1]] = [order[1], order[0]];
  }
  return order.map((card) => ({
    ...card.question(seed + ":" + card.id, groups, round),
    cardId: card.id,
  }));
}
