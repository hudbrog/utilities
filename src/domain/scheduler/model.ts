import type { MasteryStage, ReviewState } from "../../core/review";
export type { MasteryStage, SchedulerKind, MemoryState, FsrsRating } from "../../core/review";
import type { Direction } from "../curriculum/model";

export type ReviewCompletionMode = "multiple-choice" | "speech";

export type DirectionState = ReviewState & {
  key: string;
  conceptId: string;
  direction: Direction;
  successfulSpokenRecall: boolean;
  sttApparentFailureCount: number;
  sttMcConfirmationCount: number;
  sttProblematic: boolean;
};

/** Only used to bootstrap legacy records when their review log is unavailable. */
export const intervalDaysByStage: Readonly<Record<MasteryStage, number>> = {
  0: 0,
  1: 1,
  2: 3,
  3: 7,
  4: 14,
  5: 30,
  6: 60,
  7: 120,
};
