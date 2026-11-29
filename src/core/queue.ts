import { createSeededRandom } from "../domain/random";

export function interleave<T>(left: readonly T[], right: readonly T[]): T[] {
  const result: T[] = [];
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (left[index] !== undefined) result.push(left[index]);
    if (right[index] !== undefined) result.push(right[index]);
  }
  return result;
}

export function separateAdjacentConcepts<T extends { conceptId: string }>(questions: readonly T[]): T[] {
  const remaining = [...questions];
  const result: T[] = [];
  while (remaining.length > 0) {
    const previousConceptId = result.at(-1)?.conceptId;
    const differentIndex = previousConceptId === undefined
      ? 0
      : remaining.findIndex(({ conceptId }) => conceptId !== previousConceptId);
    const nextIndex = differentIndex < 0 ? 0 : differentIndex;
    result.push(remaining.splice(nextIndex, 1)[0]);
  }
  return result;
}

export function insertRetry<T>(questions: readonly T[], failedQuestionIndex: number, retry: T, seed: string): T[] {
  if (failedQuestionIndex < 0 || failedQuestionIndex >= questions.length) {
    throw new RangeError("Failed question index is outside the session");
  }
  const random = createSeededRandom(seed);
  const delay = 3 + Math.floor(random() * 3);
  const insertionIndex = Math.min(questions.length, failedQuestionIndex + 1 + delay);
  const result = [...questions];
  result.splice(insertionIndex, 0, retry);
  return result;
}
