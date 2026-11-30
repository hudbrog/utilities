import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { newReviewState } from "../core/review";
import { currentQuestion, type PracticeQuestion, type PracticeSession } from "../features/choice/practice";
import { exportPracticeBackup, inspectPracticeBackup } from "../features/choice/backup";
import { russian } from "./russian";
import { createRussianStore } from "./russianStore";

const oldQuestion: PracticeQuestion = {
  cardId: "весело", instruction: "Выбери верное написание", text: "вес_л_", answer: "весело",
  options: ["весяло", "веселе", "весело", "весяле"], retry: false,
};
const newChoices = ["весило", "весяло", "весело", "весела"].sort();

async function saveOldLesson(store: ReturnType<typeof createRussianStore>) {
  const state = await store.read();
  const card = russian.cards.find((c) => c.id === "пенал")!;
  const unchanged = { ...card.question("previous", []), cardId: card.id, retry: false };
  const session: PracticeSession = {
    id: "original-session", cursor: 0, picked: null, correct: 0, mistakes: 0,
    questions: [oldQuestion, unchanged],
  };
  const learner = { ...state, session, progress: { "весело": { introducedDay: "2026-11-29", memory: newReviewState(123) } } };
  await store.table("learners").put(learner);
  return learner;
}

describe("saved Russian spelling prompts", () => {
  it.each(["resume", "restore"] as const)("refreshes unanswered choices and hints on %s", async (action) => {
    const store = createRussianStore();
    try {
      const original = await saveOldLesson(store);
      const updated = action === "resume" ? await store.start()
        : await store.restore(inspectPracticeBackup(await exportPracticeBackup(store), russian).learner);
      const q = currentQuestion(updated)!;
      expect([...q.options].sort()).toEqual(newChoices);
      expect(q.context).toBe("Дети … играют во дворе.");
      expect(q.spokenSentence).toBe("Дети весело играют во дворе.");
      expect(updated.session).toMatchObject({ cursor: 0, picked: null, correct: 0, mistakes: 0 });
      expect(updated.progress).toEqual(original.progress);
      expect(updated.settings).toEqual(original.settings);
      expect(updated.session!.questions[1]).toEqual(original.session.questions[1]);
      expect(await store.read()).toEqual(updated);
      expect(await store.start()).toEqual(updated);
      // A stale tab cannot submit an option that the refreshed card no longer offers.
      expect(await store.answer(updated.session!.id, 0, "весяле")).toEqual(updated);
      expect((await store.answer(updated.session!.id, 0, "весело")).session!.correct).toBe(1);
    } finally { await store.delete(); }
  });

  it("preserves a revealed old answer and its grade but refreshes the queued retry", async () => {
    const store = createRussianStore();
    try {
      const original = await saveOldLesson(store);
      const scored = await store.answer(original.session.id, 0, "весяле");
      const resumed = await store.start();
      const session = resumed.session!;
      expect(session).toMatchObject({ id: original.session.id, cursor: 0, picked: "весяле", mistakes: 1, correct: 0 });
      expect(currentQuestion(resumed)).toEqual(oldQuestion);
      expect(resumed.progress).toEqual(scored.progress);
      expect(session.questions.map((q) => [q.cardId, q.retry])).toEqual(scored.session!.questions.map((q) => [q.cardId, q.retry]));
      const retry = session.questions.find((q) => q.retry)!;
      expect([...retry.options].sort()).toEqual(newChoices);
      await store.advance(session.id, 0);
      const next = await store.start();
      expect(next.session!.questions[0]).toEqual(oldQuestion);
      expect(next.progress["весело"].memory).toEqual(scored.progress["весело"].memory);
    } finally { await store.delete(); }
  });
});
