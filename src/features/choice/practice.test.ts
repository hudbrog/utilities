import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { russian } from "../../subjects/russian";
import { multiplication } from "../../subjects/multiplication";
import { currentQuestion, PracticeStore, workload } from "./practice";

describe("subject curricula", () => {
  it("produces four or five unique choices and exactly one correct answer", () => {
    for (const subject of [russian, multiplication]) {
      expect(new Set(subject.cards.map((card) => card.id)).size).toBe(subject.cards.length);
      for (const card of subject.cards) {
        for (const seed of ["first", "review", "retry"]) {
          const q = card.question(seed, []);
          expect(q.options.length).toBeGreaterThanOrEqual(4);
          expect(q.options.length).toBeLessThanOrEqual(5);
          expect(new Set(q.options).size).toBe(q.options.length);
          expect(q.options.filter((a) => a === q.answer)).toHaveLength(1);
        }
      }
    }
  });

  it("uses a recording as the only Russian prompt and varies only stress on a stress card", () => {
    for (const card of russian.cards) {
      const q = card.question("question", []);
      expect(q.text).toBeUndefined();
      expect(q.recording).toBeTruthy();
      if (card.groups.includes("stress")) {
        expect(new Set(q.options.map((text) => text.replace("\u0301", ""))).size).toBe(1);
        expect(q.options.every((text) => text.includes("\u0301"))).toBe(true);
      }
    }
  });

  it("covers every ordered product with one shared identity for the reverse", () => {
    expect(multiplication.cards).toHaveLength(55);
    for (let a = 1; a <= 10; a++) {
      const row = multiplication.cards.filter((card) => card.groups.includes(String(a)));
      expect(row).toHaveLength(10);
      for (let b = 1; b <= 10; b++) {
        const q = row.map((card) => card.question("row", [String(a)])).find((q) => q.text === a + " × " + b);
        expect(q?.answer).toBe(String(a * b));
      }
    }
  });
});

describe("persisted study", () => {
  it("resumes exactly, grades once across tabs, and does not reschedule a practice retry", async () => {
    const db = new PracticeStore(multiplication);
    const db2 = new PracticeStore(multiplication);
    try {
      const now = new Date(2026, 10, 29, 14).getTime();
      const state = await db.start(now);
      const s = state.session!;
      const q = currentQuestion(state)!;
      expect(Object.keys(state.progress)).toEqual([q.cardId]);
      const wrong = q.options.find((value) => value !== q.answer)!;
      await Promise.all([db.answer(s.id, 0, wrong, now), db2.answer(s.id, 0, wrong, now)]);
      let updated = await db2.start(now);
      expect(updated.session?.picked).toBe(wrong);
      expect(updated.session?.questions).toHaveLength(s.questions.length + 1);
      expect(updated.progress[q.cardId].memory.reps).toBe(1);
      while (currentQuestion(updated)) {
        const cursor = updated.session!.cursor;
        const answer = currentQuestion(updated)!.answer;
        if (updated.session!.picked === null) await db.answer(s.id, cursor, answer, now);
        updated = await db.advance(s.id, cursor, now);
      }
      expect(updated.session).toMatchObject({ correct: 4, mistakes: 1 });
      expect(updated.progress[q.cardId].memory).toEqual((await db2.read()).progress[q.cardId].memory);
      expect(updated.progress[q.cardId].memory.reps).toBe(1);
      expect(workload(multiplication, updated, now).size).toBe(0);
      await db.configure({ groups: [], newPerDay: 0 });
      expect(workload(multiplication, await db2.read(), now + 86400000)).toMatchObject({ due: 5, available: 0 });
    } finally {
      db2.close();
      await db.delete();
    }
  });
});
