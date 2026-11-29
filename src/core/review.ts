import { nextIntervalDays, nextMemory } from "../domain/scheduler/fsrs";
import type { StudyCalendar } from "../domain/scheduler/studyCalendar";

export type MasteryStage = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type SchedulerKind = "legacy-stage" | "fsrs-6";
export type MemoryState = "new" | "learning" | "review" | "relearning";
export type FsrsRating = "again" | "hard" | "good";

export type ReviewState = {
  introduced: boolean;
  /** Derived presentation band. It is never used to calculate the next interval. */
  stage: MasteryStage;
  scheduler: SchedulerKind;
  memoryState: MemoryState;
  stability: number | null;
  difficulty: number | null;
  lastReviewAt: number | null;
  scheduledDays: number;
  reps: number;
  lapses: number;
  successfulReviewCount: number;
  nextDueAt: number | null;
  recentFailureCount: number;
  lifetimeFailureCount: number;
  updatedAt: number;
};

export function newReviewState(now: number): ReviewState {
  return {
    introduced: true,
    stage: 0,
    scheduler: "fsrs-6",
    memoryState: "new",
    stability: null,
    difficulty: null,
    lastReviewAt: null,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    successfulReviewCount: 0,
    nextDueAt: null,
    recentFailureCount: 0,
    lifetimeFailureCount: 0,
    updatedAt: now,
  };
}

const DAY_MS = 86_400_000;

function localDayNumber(timestamp: number, calendar: StudyCalendar): number {
  const [year, month, day] = calendar.dateKey(timestamp).split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

export function elapsedStudyDays(lastReviewAt: number | null, now: number, calendar: StudyCalendar): number {
  return lastReviewAt === null ? 0 : Math.max(0, localDayNumber(now, calendar) - localDayNumber(lastReviewAt, calendar));
}

export function deriveMasteryStage(state: Pick<ReviewState, "successfulReviewCount" | "stability">): MasteryStage {
  if (state.successfulReviewCount === 0 || state.stability === null) return 0;
  if (state.successfulReviewCount === 1 || state.stability < 1.5) return 1;
  if (state.stability < 4) return 2;
  if (state.stability < 8) return 3;
  if (state.stability < 16) return 4;
  if (state.stability < 32) return 5;
  if (state.stability < 64) return 6;
  return 7;
}

export function applyMemoryReview<T extends ReviewState>(
  state: T,
  rating: FsrsRating,
  now: number,
  calendar: StudyCalendar,
): T {
  const current = state.stability === null || state.difficulty === null
    ? null
    : { stability: state.stability, difficulty: state.difficulty };
  const memory = nextMemory(current, elapsedStudyDays(state.lastReviewAt, now, calendar), rating);
  const scheduledDays = nextIntervalDays(memory.stability);
  const successfulReviewCount = state.successfulReviewCount + (rating === "again" ? 0 : 1);
  const next = {
    ...state,
    introduced: true,
    scheduler: "fsrs-6" as const,
    memoryState: rating === "again"
      ? (state.memoryState === "new" ? "learning" as const : "relearning" as const)
      : "review" as const,
    stability: memory.stability,
    difficulty: memory.difficulty,
    lastReviewAt: now,
    scheduledDays,
    reps: state.reps + 1,
    lapses: state.lapses + (rating === "again" ? 1 : 0),
    successfulReviewCount,
    nextDueAt: calendar.addStudyDays(now, scheduledDays),
    recentFailureCount: rating === "again" ? state.recentFailureCount + 1 : 0,
    lifetimeFailureCount: state.lifetimeFailureCount + (rating === "again" ? 1 : 0),
    updatedAt: now,
  };
  return { ...next, stage: deriveMasteryStage(next) };
}
