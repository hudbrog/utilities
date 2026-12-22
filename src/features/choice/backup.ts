import { selectionSchema, eventSchema } from "../../sync/protocol";
import { z } from "zod";
import type { ChoiceSubject } from "../../core/choiceSubject";
import type { Learner, PracticeStore } from "./practice";

const count = z.number().int().nonnegative();
const memory = z.object({
  introduced: z.boolean(), stage: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3),
    z.literal(4), z.literal(5), z.literal(6), z.literal(7)]),
  scheduler: z.enum(["fsrs-6", "legacy-stage"]), memoryState: z.enum(["new", "learning", "review", "relearning"]),
  stability: z.number().positive().nullable(), difficulty: z.number().min(1).max(10).nullable(),
  lastReviewAt: count.nullable(), nextDueAt: count.nullable(), updatedAt: count,
  scheduledDays: count, reps: count, lapses: count, successfulReviewCount: count,
  recentFailureCount: count, lifetimeFailureCount: count,
});
const question = z.object({
  cardId: z.string(), instruction: z.string(), text: z.string(), context: z.string().optional(),
  spokenSentence: z.string().optional(), answer: z.string(), options: z.array(z.string()).min(4).max(5), retry: z.boolean(),
}).refine((q) => q.options.includes(q.answer) && new Set(q.options).size === q.options.length);
const learner = z.object({
  id: z.literal("learner"),
  settings: z.object({ selection: selectionSchema.optional(), groups: z.array(z.string()), newPerDay: count.max(50), sessionSize: count.min(1).max(100) }),
  progress: z.record(z.string(), z.object({ introducedDay: z.iso.date(), memory })),
  session: z.object({
    id: z.string().min(1), questions: z.array(question), cursor: count, picked: z.string().nullable(),
    correct: count, mistakes: count,
  }).nullable(),
});
const format = "learning-practice-backup";
const base = z.object({ format: z.literal(format), subject: z.string(), exportedAt: z.iso.datetime(), learner });
const schema = z.discriminatedUnion("version", [
  base.extend({ version: z.literal(1) }),
  base.extend({ version: z.literal(2), attempts: z.array(eventSchema) }),
]);

export async function exportPracticeBackup(store: PracticeStore) {
  return store.transaction("r", store.tables, async () => ({
    format, version: 2 as const, subject: store.subject.id, exportedAt: new Date().toISOString(),
    learner: await store.read(), attempts: await store.attempts.toArray(),
  }));
}

export function inspectPracticeBackup(value: unknown, subject: ChoiceSubject) {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error("Файл не содержит корректной копии этого тренажёра.");
  const backup = result.data;
  if (backup.subject !== subject.id) throw new Error("Копия относится к другому тренажёру.");
  const state: Learner = backup.learner;
  const ids = new Set(subject.cards.map((card) => card.id));
  const s = state.session;
  const current = s?.questions[s.cursor];
  if (Object.keys(state.progress).some((id) => !ids.has(id)) ||
      state.settings.groups.some((id) => !subject.groups.some((group) => group.id === id)) ||
      (s && (s.cursor > s.questions.length || s.questions.some((q) => !ids.has(q.cardId)) ||
        (current && !Object.hasOwn(state.progress, current.cardId)) || (s.picked !== null && !current?.options.includes(s.picked))))) {
    throw new Error("В копии повреждены данные занятия.");
  }
  const attempts = backup.version === 2 ? backup.attempts : [];
  if (new Set(attempts.map(a => a.id)).size !== attempts.length) throw Error("Повторяющиеся ответы в копии.");
  return { ...backup, version: 2 as const, attempts };
}
