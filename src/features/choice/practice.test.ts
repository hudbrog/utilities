import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import curriculum from "../../subjects/russian-words.json";
import { createRussianStore } from "../../subjects/russianStore";
import { newReviewState } from "../../core/review";
import { russian } from "../../subjects/russian";
import { multiplication } from "../../subjects/multiplication";
import { currentQuestion, PracticeStore, workload } from "./practice";
import { exportPracticeBackup, inspectPracticeBackup } from "./backup";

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

  it("renders all four filled spellings for every two-blank prompt in the supplied grades", () => {
    const cards = new Map(russian.cards.map((card) => [card.id, card]));
    expect(cards.size).toBe(curriculum.words.length);
    expect(russian.groups.map((group) => group.id)).toEqual(["1", "2", "3", "4"]);
    for (const { word, grade, mask, options, answer, context } of curriculum.words) {
      const card = cards.get(word)!;
      expect(card.groups).toEqual([String(grade)]);
      const q = card.question("seed", []);
      const parts = mask.split("_");
      expect(parts).toHaveLength(3);
      expect(options).toHaveLength(4);
      expect(options.every((pair) => /^[а-яё-]{2}$/iu.test(pair))).toBe(true);
      expect(options).toContain(answer);
      expect(q.text).toBe(mask);
      expect(q.answer).toBe(word);
      const expected = options.map(([first, second]) =>
        parts[0] + (first === "-" ? "" : first) + parts[1] + (second === "-" ? "" : second) + parts[2]);
      expect([...q.options].sort()).toEqual(expected.sort());
      expect(q.spokenSentence).toBe(context);
      if (context) {
        expect(q.context).toContain("…");
        expect(q.context!.toLowerCase()).not.toContain(word.toLowerCase());
      }
    }
  });

  it("supports omissions in distractors and in the correct spelling", () => {
    const question = (word: string) => russian.cards.find((card) => card.id === word)!.question("seed", []);
    expect(question("пассажир")).toMatchObject({
      text: "п_с_ажир", answer: "пассажир",
      options: expect.arrayContaining(["пасажир", "пассажир", "посажир", "поссажир"]),
    });
    expect(question("пенал")).toMatchObject({
      text: "п_нал_", answer: "пенал", context: "В портфеле лежит …",
      options: expect.arrayContaining(["пенал", "пеналь", "пинал", "пиналь"]),
    });
  });

  it("disambiguates two valid inflections without changing the supplied choices", () => {
    const question = russian.cards.find((card) => card.id === "трамвай")!.question("seed", []);
    expect(question.context).toContain("один");
    expect(question.options).toContain("трамваи");
    expect(question.answer).toBe("трамвай");
  });
});

describe("persisted study", () => {
  it("upgrades an interrupted Russian dictation session to the new curriculum", async () => {
    const now = Date.now();
    const preview = new Dexie("learning-practice-russian");
    preview.version(1).stores({ learners: "id" });
    const oldState = { id: "learner" };
    const memory = newReviewState(now);
    const progress = { memory, introducedDay: "2026-11-28" };
    await preview.table("learners").put({
      ...oldState, settings: { groups: ["first", "stress"], newPerDay: 3, sessionSize: 10 },
      progress: { sparrow: progress, pencil: { ...progress, memory: { ...memory, reps: 2, nextDueAt: now + 86400000 } } },
      session: { id: "old", cursor: 0, picked: null, correct: 0, mistakes: 0, questions: [
        { cardId: "sparrow", recording: "audio/sparrow.mp3", answer: "воробей", options: [], retry: false },
      ] },
    });
    preview.close();
    const store = createRussianStore();
    try {
      const state = await store.read();
      expect(state.session).toBeNull();
      expect(state.settings).toEqual({ groups: ["1"], newPerDay: 3, sessionSize: 10 });
      expect(state.progress["карандаш"].memory).toMatchObject({ reps: 2, nextDueAt: now + 86400000 });
      expect(workload(russian, state, now).due).toBe(1);
      const question = currentQuestion(await store.start(now))!;
      expect(question).toMatchObject({ cardId: "воробей", text: "в_р_бей", answer: "воробей" });
      expect(question.options).toHaveLength(4);
    } finally {
      await store.delete();
    }
  });

  it("resumes exactly, grades once across tabs, and does not reschedule a practice retry", async () => {
    const db = new PracticeStore(multiplication);
    const db2 = new PracticeStore(multiplication);
    try {
      const now = new Date(2026, 10, 29, 14).getTime();
      await db.configure({ groups: ["2"] });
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

describe("subject backups", () => {
  it("restores a scored session atomically, validates the subject and rejects broken references", async () => {
    const store = new PracticeStore(multiplication);
    try {
      await store.configure({ groups: ["6"] });
      const { session } = await store.start();
      await store.answer(session!.id, 0, session!.questions[0].answer);
      const backup = await exportPracticeBackup(store);
      const decoded = inspectPracticeBackup(JSON.parse(JSON.stringify(backup)), multiplication);
      expect(() => inspectPracticeBackup(backup, russian)).toThrow("другому тренажёру");
      const broken = structuredClone(backup);
      broken.learner.progress = {};
      expect(() => inspectPracticeBackup(broken, multiplication)).toThrow();
      await store.advance(session!.id, 0);
      const restored = await store.restore(decoded.learner);
      expect(restored.progress).toEqual(backup.learner.progress);
      expect(restored.session).toEqual({ ...backup.learner.session, id: expect.any(String) });
      expect(restored.session!.id).not.toBe(session!.id);
      expect(await store.advance(session!.id, 0)).toEqual(restored);
    } finally { await store.delete(); }
  });
});
