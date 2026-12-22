import { selectionSchema } from "../../sync/protocol";
import { disconnect } from "../../sync/storage";
import { z } from "zod";

import { unitDefinitionSchema, conceptDefinitionSchema, curriculumBundleSchema } from "../../domain/curriculum/schema";
import { normalizeDirectionState } from "../../domain/scheduler/scheduler";
import type { EnglishSrsDatabase } from "./database";
import type { MutableBackupPayload } from "./model";
import { recoverUnfinishedIntroductions } from "./sessionRepository";

const direction = z.enum(["en-ru", "ru-en"]);
const exerciseType = z.enum(["mc_text", "stt_text", "mc_audio", "stt_audio"]);
const settingsSchema = z.object({
  id: z.literal("settings"), dailyNewConceptQuota: z.number().int().nonnegative(),
  backlogThreshold: z.number().int().nonnegative(), suppressNewOnBacklog: z.boolean(),
  sessionQuestionLimit: z.number().int().min(2).max(100).default(15),
  listeningAudioRatio: z.number().min(0).max(1), englishLocale: z.enum(["en-US", "en-GB"]),
  selection: selectionSchema.optional(),
  parentPinHash: z.string().optional(),
});
const installedUnitSchema = unitDefinitionSchema.extend({
  state: z.enum(["inactive", "introducing", "fully_introduced"]),
  curriculumId: z.string().optional(), curriculumTitle: z.string().optional(), available: z.boolean().optional(),
});
const conceptProgressSchema = z.object({
  conceptId: z.string().min(1), introducedAt: z.number().nullable(), introducedFromUnitId: z.string(),
  skipped: z.boolean(), retired: z.boolean(),
});
const legacyDirectionStateSchema = z.object({
  key: z.string().min(1), conceptId: z.string().min(1), direction, introduced: z.boolean(),
  stage: z.number().int().min(0).max(7), nextDueAt: z.number().nullable(), successfulSpokenRecall: z.boolean(),
  recentFailureCount: z.number().int().nonnegative(), lifetimeFailureCount: z.number().int().nonnegative(),
  sttApparentFailureCount: z.number().int().nonnegative(), sttMcConfirmationCount: z.number().int().nonnegative(),
  sttProblematic: z.boolean(), updatedAt: z.number(),
});
const directionStateSchema = legacyDirectionStateSchema.extend({
  scheduler: z.enum(["legacy-stage", "fsrs-6"]),
  memoryState: z.enum(["new", "learning", "review", "relearning"]),
  stability: z.number().positive().nullable(), difficulty: z.number().min(1).max(10).nullable(),
  lastReviewAt: z.number().nullable(), scheduledDays: z.number().int().nonnegative(),
  reps: z.number().int().nonnegative(), lapses: z.number().int().nonnegative(),
  successfulReviewCount: z.number().int().nonnegative(),
});
const legacyAttemptSchema = z.object({
  id: z.string().min(1), conceptId: z.string().min(1), direction, exerciseType,
  occurredAt: z.number(), outcome: z.enum(["correct", "incorrect"]),
  completionReason: z.enum(["answer", "third_stt_mismatch"]),
  sttAttemptCount: z.number().int().nonnegative(), sttTranscripts: z.array(z.array(z.string())),
  sttAdapterStatus: z.string().optional(), stageBefore: z.number().int().min(0).max(7),
  stageAfter: z.number().int().min(0).max(7), isRemediationRetry: z.boolean(),
  sessionId: z.string().min(1), questionId: z.string().min(1),
});
const attemptSchema = legacyAttemptSchema.extend({
  day: z.iso.date().optional(), kind: z.enum(["introduction","review","remediation"]).optional(),
  picked: z.string().optional(), helped: z.boolean().optional(), prompt: z.string().optional(),
  expected: z.string().optional(), revision: z.int().nonnegative().optional(), build: z.string().optional(),
  completionMode: z.enum(["multiple-choice", "speech"]), schedulerVersion: z.literal("fsrs-6").optional(),
  rating: z.enum(["again", "hard", "good"]).optional(),
  stabilityBefore: z.number().positive().nullable().optional(), difficultyBefore: z.number().min(1).max(10).nullable().optional(),
  retrievabilityBefore: z.number().min(0).max(1).nullable().optional(),
  stabilityAfter: z.number().positive().nullable().optional(), difficultyAfter: z.number().min(1).max(10).nullable().optional(),
  scheduledDaysAfter: z.number().int().nonnegative().optional(),
});
const answerOverrideSchema = z.object({
  conceptId: z.string().min(1), acceptedEn: z.array(z.string()), acceptedRu: z.array(z.string()), updatedAt: z.number(),
});
const dailyLedgerSchema = z.object({
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), utcOffsetMinutes: z.number().int(),
  introducedConceptIds: z.array(z.string()), quotaConsumed: z.number().int().nonnegative(),
  questionsCompleted: z.number().int().nonnegative(), immediateMistakes: z.number().int().nonnegative(), updatedAt: z.number(),
});
const reviewDecisionSchema = z.object({
  conceptId: z.string().min(1), proposalFingerprint: z.string().min(1),
  status: z.enum(["approved", "edited", "excluded", "deferred"]), ru: z.string().min(1),
  acceptedEn: z.array(z.string()), acceptedRu: z.array(z.string()), updatedAt: z.number(),
});
const reviewUnitSchema = z.object({
  unitId: z.string().min(1), reviewFingerprint: z.string().min(1), approvedAt: z.number(),
});
const legacyPayloadSchema = z.object({
  settings: z.array(settingsSchema), unitStates: z.array(installedUnitSchema),
  conceptProgress: z.array(conceptProgressSchema), directionStates: z.array(legacyDirectionStateSchema),
  attempts: z.array(legacyAttemptSchema), answerOverrides: z.array(answerOverrideSchema), dailyLedgers: z.array(dailyLedgerSchema),
});
const versionTwoPayloadSchema = legacyPayloadSchema.extend({
  curriculumReviewDecisions: z.array(reviewDecisionSchema), curriculumReviewUnits: z.array(reviewUnitSchema),
});
const versionThreePayloadSchema = versionTwoPayloadSchema.extend({
  directionStates: z.array(directionStateSchema), attempts: z.array(attemptSchema),
});

const payloadSchema = versionThreePayloadSchema.extend({
  definitionsIncluded: z.boolean(),
  pronunciationFlags: z.array(z.object({
    key: z.string().min(1), english: z.string().min(1), flaggedAt: z.number(),
  }).refine((flag) => flag.key === flag.english.trim().toLowerCase())).default([]),
  conceptDefinitions: z.array(conceptDefinitionSchema.extend({ retired: z.boolean() })),
  importedCurricula: z.array(z.object({
    id: z.string().min(1), title: z.string().min(1), bundle: curriculumBundleSchema,
    conceptMap: z.record(z.string(), z.string().nullable()), importedAt: z.number(),
  })),
}).superRefine((payload, context) => {
  if (!payload.definitionsIncluded) return;
  const ids = new Set(payload.conceptDefinitions.map((concept) => concept.id));
  if (ids.size !== payload.conceptDefinitions.length) context.addIssue({ code: "custom", message: "Duplicate concept definitions" });
  for (const unit of payload.unitStates) {
    if (unit.conceptIds.some((id) => !ids.has(id))) context.addIssue({ code: "custom", message: `Missing word in block ${unit.id}` });
  }
  for (const source of payload.importedCurricula) {
    if (source.id !== source.bundle.curriculumId || Object.values(source.conceptMap).some((id) => id !== null && !ids.has(id))) {
      context.addIssue({ code: "custom", message: "Invalid imported curriculum mapping" });
    }
  }
});

export const backupEnvelopeSchema = z.object({
  format: z.literal("english-srs-backup"), backupSchemaVersion: z.literal(4),
  exportedAt: z.iso.datetime(), appVersion: z.string().min(1), curriculumVersion: z.string(), payload: payloadSchema,
});
const versionThreeBackupEnvelopeSchema = backupEnvelopeSchema.extend({ backupSchemaVersion: z.literal(3), payload: versionThreePayloadSchema });
const versionTwoBackupEnvelopeSchema = z.object({
  format: z.literal("english-srs-backup"), backupSchemaVersion: z.literal(2),
  exportedAt: z.iso.datetime(), appVersion: z.string().min(1), curriculumVersion: z.string(), payload: versionTwoPayloadSchema,
});
const legacyBackupEnvelopeSchema = z.object({
  format: z.literal("english-srs-backup"), backupSchemaVersion: z.literal(1),
  exportedAt: z.iso.datetime(), appVersion: z.string().min(1), curriculumVersion: z.string(), payload: legacyPayloadSchema,
});

export type BackupEnvelope = z.infer<typeof backupEnvelopeSchema>;

export async function createBackup(
  db: EnglishSrsDatabase,
  appVersion: string,
  exportedAt = new Date().toISOString(),
): Promise<BackupEnvelope> {
  const [settings, unitStates, conceptProgress, directionStates, attempts, answerOverrides, dailyLedgers, curriculumReviewDecisions, curriculumReviewUnits, curriculumMeta, importedCurricula, conceptDefinitions, pronunciationFlags] =
    await db.transaction(
      "r",
      [db.settings, db.units, db.conceptProgress, db.directionStates, db.attempts, db.answerOverrides, db.dailyLedgers, db.curriculumReviewDecisions, db.curriculumReviewUnits, db.appMeta, db.importedCurricula, db.concepts, db.pronunciationFlags],
      () => Promise.all([
        db.settings.toArray(), db.units.toArray(), db.conceptProgress.toArray(), db.directionStates.toArray(),
        db.attempts.toArray(), db.answerOverrides.toArray(), db.dailyLedgers.toArray(), db.curriculumReviewDecisions.toArray(),
        db.curriculumReviewUnits.toArray(), db.appMeta.get("curriculumVersion"),
        db.importedCurricula.toArray(), db.concepts.toArray(), db.pronunciationFlags.toArray(),
      ]),
    );
  return backupEnvelopeSchema.parse({
    format: "english-srs-backup", backupSchemaVersion: 4, exportedAt, appVersion,
    curriculumVersion: curriculumMeta?.value ?? "",
    payload: { settings, unitStates, conceptProgress, directionStates, attempts, answerOverrides, dailyLedgers, curriculumReviewDecisions, curriculumReviewUnits, importedCurricula, conceptDefinitions, pronunciationFlags, definitionsIncluded: true },
  });
}

export function parseBackup(input: unknown): BackupEnvelope {
  const current = backupEnvelopeSchema.safeParse(input);
  if (current.success) return current.data;
  const versionThree = versionThreeBackupEnvelopeSchema.safeParse(input);
  if (versionThree.success) return {
    ...versionThree.data, backupSchemaVersion: 4,
    payload: { ...versionThree.data.payload, importedCurricula: [], conceptDefinitions: [], pronunciationFlags: [], definitionsIncluded: false },
  };
  const versionTwo = versionTwoBackupEnvelopeSchema.safeParse(input);
  const legacy = versionTwo.success ? versionTwo.data : legacyBackupEnvelopeSchema.parse(input);
  const review = versionTwo.success
    ? { curriculumReviewDecisions: versionTwo.data.payload.curriculumReviewDecisions, curriculumReviewUnits: versionTwo.data.payload.curriculumReviewUnits }
    : { curriculumReviewDecisions: [], curriculumReviewUnits: [] };
  return {
    ...legacy,
    backupSchemaVersion: 4,
    payload: {
      ...legacy.payload,
      ...review,
      importedCurricula: [], conceptDefinitions: [], pronunciationFlags: [], definitionsIncluded: false,
      directionStates: legacy.payload.directionStates.map((state) => normalizeDirectionState(state as never)),
      attempts: legacy.payload.attempts.map((attempt) => ({
        ...attempt,
        completionMode: attempt.exerciseType.startsWith("stt_") ? "speech" as const : "multiple-choice" as const,
      })),
    },
  };
}

export async function restoreBackup(db: EnglishSrsDatabase, input: unknown): Promise<void> {
  const backup = parseBackup(input);
  const payload = backup.payload as MutableBackupPayload;
  await db.transaction(
    "rw",
    [db.sync, db.queue, db.settings, db.units, db.concepts, db.conceptProgress, db.directionStates, db.attempts, db.answerOverrides, db.dailyLedgers, db.sessions, db.sessionQuestions, db.curriculumReviewDecisions, db.curriculumReviewUnits, db.importedCurricula, db.pronunciationFlags],
    async () => {
      await disconnect(db);
      if (payload.definitionsIncluded) {
        await db.concepts.clear();
        await db.units.clear();
        await db.concepts.bulkAdd(payload.conceptDefinitions);
        await db.units.bulkAdd(payload.unitStates);
      } else {
        // Old backups contain no imported definitions; withhold local-only sources.
        await db.units.filter((unit) => Boolean(unit.curriculumId && unit.curriculumId !== "duolingo-ru-en"))
          .modify({ available: false, state: "inactive" });
      }
      const installedUnits = new Map((await db.units.toArray()).map((unit) => [unit.id, unit]));
      const installedConceptIds = new Set((await db.concepts.toCollection().primaryKeys()).map(String));
      const restoredUnits = payload.unitStates
        .filter((unit) => installedUnits.has(unit.id))
        .map((unit) => ({ ...installedUnits.get(unit.id)!, state: unit.state }));
      await Promise.all([
        db.settings.clear(), db.conceptProgress.clear(), db.directionStates.clear(), db.attempts.clear(),
        db.answerOverrides.clear(), db.dailyLedgers.clear(), db.sessions.clear(), db.sessionQuestions.clear(),
        db.curriculumReviewDecisions.clear(), db.curriculumReviewUnits.clear(),
        db.importedCurricula.clear(), db.pronunciationFlags.clear(),
      ]);
      await db.units.bulkPut(restoredUnits);
      await Promise.all([
        db.settings.bulkAdd(payload.settings),
        db.conceptProgress.bulkAdd(payload.conceptProgress.map((progress) => ({
          ...progress,
          retired: progress.retired || !installedConceptIds.has(progress.conceptId),
        }))),
        db.directionStates.bulkAdd(payload.directionStates), db.attempts.bulkAdd(payload.attempts),
        db.answerOverrides.bulkAdd(payload.answerOverrides), db.dailyLedgers.bulkAdd(payload.dailyLedgers),
        db.curriculumReviewDecisions.bulkAdd(payload.curriculumReviewDecisions), db.curriculumReviewUnits.bulkAdd(payload.curriculumReviewUnits),
        db.importedCurricula.bulkAdd(payload.importedCurricula), db.pronunciationFlags.bulkAdd(payload.pronunciationFlags),
      ]);
      await recoverUnfinishedIntroductions(db);
    },
  );
}
