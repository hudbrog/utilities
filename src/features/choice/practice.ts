import Dexie, { type Table } from "dexie";
import type { ChoicePrompt, ChoiceSubject } from "../../core/choiceSubject";
import { applyMemoryReview, newReviewState, type ReviewState } from "../../core/review";
import { insertRetry, interleave } from "../../core/queue";
import { createSeededRandom, shuffleWith } from "../../domain/random";
import { createLocalStudyCalendar } from "../../domain/scheduler/studyCalendar";

import { build, disconnect, enqueue, stores, type SyncTables } from "../../sync/storage";
import { selected, type Answer, type Plan, type Selection } from "../../sync/protocol";

const calendar = createLocalStudyCalendar();

type Progress = { memory: ReviewState; introducedDay: string };
export type PracticeQuestion = ChoicePrompt & { cardId: string; retry: boolean };
export type PracticeSession = {
  id: string;
  questions: PracticeQuestion[];
  cursor: number;
  picked: string | null;
  correct: number;
  mistakes: number;
};
type Settings = { selection?: Selection; groups: string[]; newPerDay: number; sessionSize: number };
export type Learner = {
  id: "learner";
  progress: Record<string, Progress>;
  settings: Settings;
  session: PracticeSession | null;
};

function initial(subject: ChoiceSubject): Learner {
  return {
    id: "learner", progress: {}, session: null,
    settings: { groups: [...subject.defaultGroups], newPerDay: 5, sessionSize: 15 },
  };
}

function candidates(subject: ChoiceSubject, learner: Learner, now: number) {
  const { progress, settings } = learner;
  const day = calendar.dateKey(now);
  const used = subject.cards.filter(({ id }) => progress[id]?.introducedDay === day).length;
  const due = subject.cards.filter(({ id }) => {
    const time = progress[id]?.memory.nextDueAt;
    return !settings.selection?.suspend.includes(id) && time != null && time <= now;
  }).sort((a, b) => progress[a.id].memory.nextDueAt! - progress[b.id].memory.nextDueAt!);
  const unseen = subject.cards.filter(({ id, groups }) =>
    !progress[id] && selected(id, groups.some(group => settings.groups.includes(group)), settings.selection));
  const available = Math.max(0, Math.min(settings.newPerDay - used, unseen.length));
  return { due, unseen, available };
}

export function workload(subject: ChoiceSubject, learner: Learner, now: number) {
  const { due, available } = candidates(subject, learner, now);
  const resumable = !!currentQuestion(learner);
  return {
    due: due.length, available,
    size: Math.min(due.length + available, learner.settings.sessionSize),
    resumable,
  };
}

export function currentQuestion(learner: Learner) {
  return learner.session?.questions[learner.session.cursor];
}

function introduceCurrent(learner: Learner, now: number) {
  const card = currentQuestion(learner);
  if (card && !learner.progress[card.cardId]) {
    learner.progress[card.cardId] = { memory: newReviewState(now), introducedDay: calendar.dateKey(now) };
  }
}

// One small record per subject. The IndexedDB transaction serializes tabs and
// commits the answer, FSRS state and materialized queue together.
export class PracticeStore extends Dexie {
  sync!: SyncTables["sync"];
  queue!: SyncTables["queue"];
  attempts!: Table<Answer, string>;
  private learners!: Table<Learner, string>;

  constructor(
    readonly subject: ChoiceSubject,
    private readonly refreshSession: (session: PracticeSession) => PracticeSession = (session) => session,
  ) {
    super("learning-practice-" + subject.id);
    this.version(1).stores({ learners: "id" });
    this.version(3).stores({ ...stores, attempts: "id, at" });
  }

  async read() {
    return (await this.learners.get("learner")) ?? initial(this.subject);
  }

  private change(update: (state: Learner) => void | Promise<void>) {
    return this.transaction("rw", this.tables, async () => {
      const state = await this.read();
      await update(state);
      await this.learners.put(state);
      return state;
    });
  }

  async restore(learner: Learner, attempts: Answer[] = []) {
    // Invalidate answers still queued by another tab for the pre-restore session.
    const session = learner.session && { ...this.refreshSession(learner.session), id: crypto.randomUUID() };
    const restored = { ...learner, session };
    await this.transaction("rw", this.tables, async () => {
      await disconnect(this);
      await this.attempts.clear();
      await this.attempts.bulkAdd(attempts);
      await this.learners.put(restored);
    });
    return restored;
  }

  applyPlan({ groups, newPerDay, sessionSize, include, exclude, suspend }: Plan) {
    return this.change(state => {
      if (currentQuestion(state)) throw Error("Занятие ещё не окончено");
      state.settings = { groups, newPerDay, sessionSize, selection: { include, exclude, suspend } };
    });
  }

  clearSelection() {
    return this.change(state => { delete state.settings.selection; });
  }

  configure(settings: Partial<Settings>) {
    return this.change(async (state) => {
      if ((await this.sync.get("device"))?.mode === "managed") throw Error("Настройки меняются на сервере");
      if (settings.groups) state.settings.groups = [...new Set(settings.groups)].filter(
        (id) => this.subject.groups.some((group) => group.id === id));
      for (const [key, min, max] of [["newPerDay", 0, 50], ["sessionSize", 1, 100]] as const) {
        const n = settings[key];
        if (n !== undefined && Number.isInteger(n) && n >= min && n <= max) state.settings[key] = n;
      }
    });
  }

  start(now = Date.now()) {
    return this.change((state) => {
      if (state.session && currentQuestion(state)) {
        state.session = this.refreshSession(state.session);
        return;
      }
      const { due, unseen, available } = candidates(this.subject, state, now);
      const id = crypto.randomUUID();
      const reviews = due.slice(0, state.settings.sessionSize);
      const fresh = shuffleWith(unseen, createSeededRandom(id)).slice(
        0, Math.min(available, state.settings.sessionSize - reviews.length));
      const questions = interleave(reviews, fresh).map((card) => ({
        ...card.question(id + card.id, state.settings.groups, state.progress[card.id]?.memory.reps ?? 0),
        cardId: card.id, retry: false,
      }));
      if (questions.length) {
        state.session = { id, questions, cursor: 0, picked: null, correct: 0, mistakes: 0 };
        introduceCurrent(state, now);
      }
    });
  }

  answer(id: string, cursor: number, picked: string, now = Date.now()) {
    return this.change(async (state) => {
      const s = state.session;
      const q = currentQuestion(state);
      if (!s || !q || s.id !== id || s.cursor !== cursor || s.picked !== null || !q.options.includes(picked)) return;
      s.picked = picked;
      const progress = state.progress[q.cardId];
      await this.record(s.id, cursor, q, picked, q.retry ? "retry" : progress.memory.reps ? "review" : "new", now);
      if (q.retry) return;
      const correct = picked === q.answer;
      progress.memory = applyMemoryReview(progress.memory, correct ? "hard" : "again", now, calendar);
      if (correct) s.correct++;
      else {
        s.mistakes++;
        const seed = id + ":" + cursor;
        const options = shuffleWith(q.options, createSeededRandom(seed));
        s.questions = insertRetry(s.questions, cursor, { ...q, options, retry: true }, seed);
      }
    });
  }

  private async record(session: string, index: number, q: ChoicePrompt & { cardId: string },
    picked: string, kind: Answer["kind"], at: number) {
    const id = session + ":" + index;
    const format = this.subject.id === "russian" ? "spelling" : q.text.includes("×") ? "product" : "expression";
    await this.attempts.add({
      id, session, question: id, item: q.cardId, kind, at, day: calendar.dateKey(at), format,
      correct: picked === q.answer, prompt: q.text, expected: q.answer, picked, build,
      revision: (await this.sync.get("device"))?.applied,
    });
    await enqueue(this, id);
  }

  logEndless(session: string, index: number, q: ChoicePrompt & { cardId: string }, picked: string) {
    return this.transaction("rw", [this.attempts, this.sync, this.queue],
      () => this.record(session, index, q, picked, "endless", Date.now()));
  }

  advance(id: string, cursor: number, now = Date.now()) {
    return this.change((state) => {
      const s = state.session;
      if (!s || s.id !== id || s.cursor !== cursor || s.picked === null) return;
      s.cursor++;
      s.picked = null;
      introduceCurrent(state, now);
    });
  }
}
