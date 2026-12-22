import { createLocalStudyCalendar } from "../domain/scheduler/studyCalendar";
import { db } from "../infrastructure/db/database";
import { loadCurriculumReviewPackage } from "../infrastructure/curriculum/reviewPackage";
import { buildReviewUnits, initializeCurriculumReview, materializeReviewUnit } from "../infrastructure/db/curriculumReviewRepository";
import { normalizeLearnerSettings } from "../infrastructure/db/settingsRepository";
import type { Attempt } from "../infrastructure/db/model";
import { createSync } from "./client";
import { planSchema, type Answer, type Plan, type Snapshot } from "./protocol";
import { build } from "./storage";

const calendar = createLocalStudyCalendar();
const active = async () => (await db.sessions.where("status").equals("active").first())?.id;

// Explicit projection. Speech transcripts, local PIN and adapter diagnostics stay on the phone.
export function englishEvent(a: Attempt): Answer {
  return {
    id: a.id, session: a.sessionId, item: a.conceptId, question: a.questionId,
    at: a.occurredAt, day: a.day ?? calendar.dateKey(a.occurredAt), correct: a.outcome === "correct",
    kind: a.isRemediationRetry ? "retry" : a.kind === "introduction" ? "new" : a.kind === "review" ? "review" : "legacy",
    direction: a.direction, format: a.exerciseType, prompt: a.prompt, picked: a.picked, expected: a.expected,
    helped: a.helped, speechIssue: a.completionReason === "third_stt_mismatch", revision: a.revision, build: a.build,
  };
}

async function reviewUnits() {
  return buildReviewUnits(await loadCurriculumReviewPackage(),
    await db.curriculumReviewDecisions.toArray(),await db.curriculumReviewUnits.toArray());
}

async function snapshot(): Promise<Snapshot> {
  const settings = normalizeLearnerSettings(await db.settings.get("settings"));
  const units = (await db.units.orderBy("number").toArray()).filter(u => u.available !== false && u.conceptIds.length);
  const rules = settings.selection ?? { include: [], exclude: [], suspend: [] };
  const plan = planSchema.parse({
    ...rules, groups: units.filter(u => u.state === "introducing").map(u => u.id),
    newPerDay: settings.dailyNewConceptQuota, sessionSize: settings.sessionQuestionLimit,
    backlog: settings.suppressNewOnBacklog ? settings.backlogThreshold : null,
    overrides: (await db.answerOverrides.toArray()).map(o => ({ id: o.conceptId, en: o.acceptedEn, ru: o.acceptedRu })),
  });
  const now = Date.now();
  const states = new Map((await db.directionStates.toArray()).map(m => [m.key,m]));
  const progress = new Map((await db.conceptProgress.toArray()).map(p => [p.conceptId,p]));
  const groups: Snapshot["groups"] = units.map(u => ({
    id: u.id, label: (u.curriculumTitle ?? "Duolingo") + " · " + (u.titleRu || u.id), items: u.conceptIds,
  }));
  const items = new Map<string,Snapshot["items"][number]>();
  let due = 0;
  for (const c of await db.concepts.toArray()) {
    if (c.retired) continue;
    const t = progress.get(c.id)?.introducedAt;
    const memory = ["en-ru","ru-en"].flatMap(direction => {
      const m = states.get(c.id + ":" + direction);
      if (!m) return [];
      if (m.nextDueAt !== null && m.nextDueAt <= now && !rules.suspend.includes(c.id)) due++;
      return [{ stage: m.stage, direction, due: m.nextDueAt, failures: m.lifetimeFailureCount,
        speechIssue: m.sttProblematic, seen: m.reps ?? 0 }];
    });
    items.set(c.id,{ id: c.id, label: c.en + " — " + c.ru, memory, en: c.acceptedEn, ru: c.acceptedRu,
      introduced: t == null ? undefined : calendar.dateKey(t) });
  }
  // Keep overrides for retired cards on the phone until those cards become eligible again.
  plan.overrides = plan.overrides.filter(o => items.has(o.id));
  // A proposal may be displayed for approval but must never be scheduled until materialized.
  for (const entry of await reviewUnits()) {
    if (entry.approvedAt !== null || units.some(u => u.id === entry.unit.id)) continue;
    const words = entry.words.filter(w => w.status !== "excluded" && !w.proposal.unsuitableReason);
    if (!words.length) continue;
    const { unit } = entry;
    groups.push({ id: unit.id, label: "Duolingo · " + (unit.titleRu || unit.id), fingerprint: unit.reviewFingerprint,
      items: words.map(w => w.proposal.conceptId),
      attention: words.filter(w => w.staleDecision || w.status === "needs_human_review" || w.status === "deferred")
        .map(w => w.proposal.conceptId) });
    for (const w of words) {
      const id = w.proposal.conceptId;
      if (!items.has(id)) items.set(id,{ id, label: w.proposal.en + " — " + w.ru, en: w.acceptedEn, ru: w.acceptedRu, memory: [] });
    }
  }
  return { build, day: calendar.dateKey(now), due, active: await active(), plan, groups, items: [...items.values()],
    flags: (await db.pronunciationFlags.toArray()).map(f => ({ key: f.key, at: f.flaggedAt })) };
}

async function apply(plan: Plan) {
  const now = Date.now();
  if (plan.approvals.length) {
    const pkg = await loadCurriculumReviewPackage();
    const entries = await reviewUnits();
    for (const approval of plan.approvals) {
      const entry = entries.find(e => e.unit.id === approval.id);
      if (!entry || entry.unit.reviewFingerprint !== approval.fingerprint) throw Error("Блок изменился.");
      if (entry.approvedAt !== null) continue;
      const decisions = entry.words.map(w => ({
        conceptId: w.proposal.conceptId, proposalFingerprint: w.proposal.proposalFingerprint,
        ru: w.ru, acceptedEn: w.acceptedEn, acceptedRu: w.acceptedRu, updatedAt: now,
        status: w.status === "excluded" || !!w.proposal.unsuitableReason || approval.omit.includes(w.proposal.conceptId)
          ? "excluded" as const : w.status === "edited" ? "edited" as const : "approved" as const,
      }));
      await db.curriculumReviewDecisions.bulkPut(decisions);
      const resolved = buildReviewUnits(pkg,decisions,[]).find(e => e.unit.id === approval.id)!;
      await materializeReviewUnit(db,pkg,resolved,now);
    }
  }
  const settings = normalizeLearnerSettings(await db.settings.get("settings"));
  const { include, exclude, suspend } = plan;
  await db.settings.put({ ...settings, selection: { include, exclude, suspend },
    dailyNewConceptQuota: plan.newPerDay, sessionQuestionLimit: plan.sessionSize,
    suppressNewOnBacklog: plan.backlog != null, backlogThreshold: plan.backlog ?? settings.backlogThreshold });
  await db.units.toCollection().modify(u => {
    if (u.available !== false && u.state !== "fully_introduced") u.state = plan.groups.includes(u.id) ? "introducing" : "inactive";
  });
  const known = new Set(plan.overrides.map(o => o.id));
  // Only undo overrides delivered under this binding. A replacement phone can have
  // additional local edits that never appeared in the server's previous plan.
  const binding = await db.sync.get("device");
  const removed = binding?.managedOverrides?.filter(id => !known.has(id)) ?? [];
  await db.answerOverrides.bulkDelete(removed);
  await db.sync.update("device",{ managedOverrides: [...known] });
  await db.answerOverrides.bulkPut(plan.overrides.map(o => ({
    conceptId: o.id, acceptedEn: o.en, acceptedRu: o.ru, updatedAt: now,
  })));
  for (const flag of plan.resolved) {
    if ((await db.pronunciationFlags.get(flag.key))?.flaggedAt === flag.at) await db.pronunciationFlags.delete(flag.key);
  }
}

export const englishSync = createSync({
  db, subject: "english", active, snapshot, apply,
  async prepare() { await initializeCurriculumReview(db); },
  async history(ids) { return (await db.attempts.bulkGet(ids)).map(a => englishEvent(a!)); },
  clearSelection: () => db.settings.update("settings",{ selection: undefined }),
});
