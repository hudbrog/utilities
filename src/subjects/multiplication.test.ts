import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { currentQuestion, workload } from "../features/choice/practice";
import { newReviewState } from "../core/review";
import { multiplication } from "./multiplication";
import { createMultiplicationStore } from "./multiplicationStore";

const rows = multiplication.groups.map(({ id }) => id);
const cards = new Map(multiplication.cards.map((card) => [card.id, card]));

function evaluate(expression: string) {
  const [a, b] = expression.split(" × ").map(Number);
  return a * b;
}

describe("multiplication blocks", () => {
  it("assigns all 100 ordered facts to a single block each, with two complementary formats", () => {
    expect(rows).toHaveLength(10);
    expect(cards.size).toBe(100);
    for (let a = 1; a <= 10; a++) {
      for (let b = 1; b <= 10; b++) {
        const card = cards.get(a + "x" + b)!;
        expect(card.groups).toEqual([String(a)]);
        const expression = a + " × " + b;
        const product = a * b;
        for (const groups of [[], [String(a)], rows]) {
          for (const seed of ["start", "next", "retry"]) {
            const first = card.question(seed, groups, 0);
            const second = card.question(seed, groups, 1);
            const direct = first.text === expression ? first : second;
            const reverse = direct === first ? second : first;
            expect(direct.text).toBe(expression);
            expect(direct.answer).toBe(String(product));
            expect(direct.options).toHaveLength(4);
            expect(new Set(direct.options.map(Number)).size).toBe(4);
            expect(direct.options).toContain(direct.answer);
            expect(reverse.text).toBe(String(product));
            expect(reverse.answer).toBe(expression);
            expect(reverse.options).toHaveLength(4);
            expect(reverse.options.filter((option) => evaluate(option) === product)).toEqual([expression]);
            expect(new Set(reverse.options.map(evaluate)).size).toBe(4);
            for (const option of reverse.options) {
              expect(option).toMatch(/^(?:10|[1-9]) × (?:10|[1-9])$/);
              expect([String(a), ...groups]).toContain(option.split(" × ")[0]);
            }
          }
        }
      }
    }
  });

  it("introduces an enabled row only and tracks the reversed fact independently", async () => {
    const db = createMultiplicationStore();
    try {
      const now = new Date(2026, 10, 29, 13).getTime();
      expect(workload(multiplication, await db.read(), now).size).toBe(0);
      await db.configure({ groups: ["6"], newPerDay: 20, sessionSize: 10 });
      let state = await db.start(now);
      const row6 = state.session!;
      expect(row6.questions).toHaveLength(10);
      expect(row6.questions.every((q) => q.cardId.startsWith("6x"))).toBe(true);
      expect(row6.questions.filter((q) => q.text.includes(" × "))).toHaveLength(5);
      while (currentQuestion(state)) {
        const cursor = state.session!.cursor;
        await db.answer(row6.id, cursor, currentQuestion(state)!.answer, now);
        state = await db.advance(row6.id, cursor, now);
      }
      const dueAt = state.progress["6x7"].memory.nextDueAt!;
      expect(state.progress["7x6"]).toBeUndefined();
      await db.configure({ groups: ["7"] });
      state = await db.start(now);
      const row7 = state.session!;
      expect(row7.questions.every((q) => q.cardId.startsWith("7x"))).toBe(true);
      while (currentQuestion(state)) {
        const q = currentQuestion(state)!;
        const cursor = state.session!.cursor;
        const answer = q.cardId === "7x6" && !q.retry ? q.options.find((v) => v !== q.answer)! : q.answer;
        await db.answer(row7.id, cursor, answer, now);
        state = await db.advance(row7.id, cursor, now);
      }
      expect(state.progress["7x6"].memory).toMatchObject({ reps: 1, lifetimeFailureCount: 1 });
      expect(state.progress["6x7"].memory).toMatchObject({ reps: 1, lifetimeFailureCount: 0, nextDueAt: dueAt });
      await db.configure({ groups: [], sessionSize: 30 });
      const review = (await db.start(dueAt)).session!.questions.find((q) => q.cardId === "6x7")!;
      expect(review).toMatchObject({ text: "42", answer: "6 × 7" });
    } finally {
      await db.delete();
    }
  });

  it("resumes the preview's displayed orientation and migrates each shared record once", async () => {
    const preview = new Dexie("learning-practice-multiplication");
    preview.version(1).stores({ learners: "id" });
    const now = Date.now();
    const state = { id: "learner", settings: { groups: ["7"], newPerDay: 5, sessionSize: 15 } };
    const progress = { memory: newReviewState(now), introducedDay: "2026-11-29" };
    const q = { cardId: "6x7", retry: false, text: "7 × 6", answer: "42",
      options: ["41", "42", "43", "48"], instruction: "Сколько получится?" };
    await preview.table("learners").put({ ...state,
      progress: { "6x7": progress, "3x7": progress, "2x2": progress },
      session: { id: "preview", cursor: 0, correct: 0, mistakes: 0, picked: null, questions: [q] },
    });
    preview.close();
    const upgraded = createMultiplicationStore();
    try {
      const saved = await upgraded.start(now);
      expect(currentQuestion(saved)).toEqual({ ...q, cardId: "7x6" });
      expect(Object.keys(saved.progress).sort()).toEqual(["2x2", "7x3", "7x6"]);
      expect(saved.settings.groups).toEqual(["7"]);
      const scored = await upgraded.answer("preview", 0, "42", now);
      expect(scored.progress["7x6"].memory.reps).toBe(1);
      expect(scored.progress["6x7"]).toBeUndefined();
    } finally {
      await upgraded.delete();
    }
  });
});
