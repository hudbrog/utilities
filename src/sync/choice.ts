import { createLocalStudyCalendar } from "../domain/scheduler/studyCalendar";
import { currentQuestion, workload, type PracticeStore } from "../features/choice/practice";
import { createSync } from "./client";
import { planSchema } from "./protocol";
import { build } from "./storage";

export function choiceSync(db: PracticeStore) {
  const subject = db.subject;
  const active = async () => {
    const state = await db.read();
    return currentQuestion(state) ? state.session?.id : undefined;
  };
  return createSync({
    db, subject: subject.id === "russian" ? "russian" : "multiplication", active,
    async history(ids) { return (await db.attempts.bulkGet(ids)).map(a => a!); },
    async snapshot() {
      const learner = await db.read();
      const { settings: s, progress } = learner;
      const now = Date.now();
      return {
        build, day: createLocalStudyCalendar().dateKey(now), due: workload(subject,learner,now).due,
        active: await active(), flags: [],
        plan: planSchema.parse({ ...s, include: [], exclude: [], suspend: [], ...s.selection }),
        groups: subject.groups.map(g => ({ ...g, items: subject.cards.filter(c => c.groups.includes(g.id)).map(c => c.id) })),
        items: subject.cards.map(({ id }) => {
          const m = progress[id]?.memory;
          return { id, label: subject.id === "russian" ? id : id.replace("x"," × "),
            introduced: progress[id]?.introducedDay,
            memory: m ? [{ stage: m.stage, failures: m.lifetimeFailureCount, due: m.nextDueAt, seen: m.reps }] : [] };
        }),
      };
    },
    apply: plan => db.applyPlan(plan),
    clearSelection: () => db.clearSelection(),
  });
}
