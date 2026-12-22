// The PWAs and dashboard share these schemas. The Go service mirrors them in parent/protocol.go.
import { z } from "zod";

const id = z.string().min(1).max(1024);
const ids = z.array(id).max(20000);
const text = z.string().max(4096);
const count = z.int().nonnegative();
export const subjects = ["english", "russian", "multiplication"] as const;
export const subjectSchema = z.enum(subjects);
export type Subject = z.infer<typeof subjectSchema>;
export const modeSchema = z.enum(["report", "managed"]);

export const eventSchema = z.object({
  id, session: id, item: id, at: count, day: z.iso.date(), correct: z.boolean(),
  kind: z.enum(["new", "review", "retry", "endless", "legacy"]),
  format: text, direction: z.enum(["en-ru","ru-en"]).optional(),
  prompt: text.optional(), expected: text.optional(), picked: text.optional(),
  helped: z.boolean().optional(), speechIssue: z.boolean().optional(), revision: count.optional(),
  build: text.optional(), question: text.optional(),
});
export type Answer = z.infer<typeof eventSchema>;

export const selectionSchema = z.object({ include: ids, exclude: ids, suspend: ids });
export type Selection = z.infer<typeof selectionSchema>;
export function selected(card: string, inGroup: boolean, selection?: Selection) {
  return (inGroup || !!selection?.include.includes(card)) && !selection?.exclude.includes(card)
    && !selection?.suspend.includes(card);
}

const aliases = z.object({ id, en: z.array(text).max(100), ru: z.array(text).max(100) });
const flag = z.object({ key: id, at: count });
export const planSchema = selectionSchema.extend({
  groups: ids, newPerDay: count.max(50), sessionSize: count.min(1).max(100),
  backlog: count.max(500).nullable().optional(),
  overrides: z.array(aliases).default([]),
  approvals: z.array(z.object({ id, fingerprint: id, omit: ids })).default([]),
  resolved: z.array(flag).default([]),
});
export type Plan = z.infer<typeof planSchema>;
export const publishedSchema = z.object({ revision: count, plan: planSchema });
export type Published = z.infer<typeof publishedSchema>;

const memory = z.object({
  direction: text.optional(), stage: count, failures: count, due: count.nullable(),
  seen: count, speechIssue: z.boolean().optional(),
});
const item = z.object({
  id, label: text, introduced: z.iso.date().optional(), memory: z.array(memory),
  en: z.array(text).optional(), ru: z.array(text).optional(),
});
const group = z.object({
  id, label: text, items: ids, fingerprint: id.optional(), attention: ids.optional(),
});
export const snapshotSchema = z.object({
  build: text, day: z.iso.date(), due: count, active: id.optional(),
  items: z.array(item), groups: z.array(group), plan: planSchema, flags: z.array(flag).default([]),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
export const uploadSchema = z.object({
  subject: subjectSchema, serial: count, applied: count, downloaded: count,
  problem: text.optional(), remaining: count, events: z.array(eventSchema).max(200),
  snapshot: snapshotSchema.optional(),
});
export const receiptSchema = z.object({ serial: count, update: publishedSchema.optional() });
export type Report = {
  subject: Subject; mode: "report" | "managed"; connected: boolean; last: number | null;
  applied: number; downloaded: number; problem?: string; remaining: number;
  snapshot: Snapshot | null; events: Answer[]; current: Published | null; previous: Published | null;
};

export function validatePlan(subject: Subject, plan: Plan, catalogue: Pick<Snapshot, "groups" | "items">) {
  const groups = new Map(catalogue.groups.map(g => [g.id, g]));
  const available = new Set(catalogue.groups.filter(g => !g.fingerprint).flatMap(g => g.items));
  const approves = new Set<string>();
  if (subject === "english" ? plan.sessionSize < 2 || plan.newPerDay > 20 :
      plan.approvals.length || plan.overrides.length || plan.resolved.length) throw Error("Проверьте настройки предмета.");
  for (const a of plan.approvals) {
    const group = groups.get(a.id);
    if (!group || (group.fingerprint && group.fingerprint !== a.fingerprint) || approves.has(a.id))
      throw Error("Состав блока изменился. Проверьте слова ещё раз.");
    approves.add(a.id);
    if (!group.fingerprint) continue; // Already materialized by a previous delivery.
    const kept = group.items.filter(i => !a.omit.includes(i));
    if (!kept.length || a.omit.some(i => !group.items.includes(i))) throw Error("Пустой или неизвестный блок.");
    kept.forEach(i => available.add(i));
  }
  for (const key of plan.groups) {
    const g = groups.get(key);
    if (!g || (g.fingerprint && !approves.has(key))) throw Error("Сначала проверьте и одобрите блок.");
  }
  const rules = [...plan.include,...plan.exclude,...plan.suspend];
  if (new Set(rules).size !== rules.length || [...rules, ...plan.overrides.map(o => o.id)].some(i => !available.has(i)))
    throw Error("Проверьте выбор слов и примеров. Часть из них недоступна.");
}
