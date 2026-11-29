import { PracticeStore, type Learner } from "../features/choice/practice";
import { multiplication } from "./multiplication";

export function createMultiplicationStore() {
  const store = new PracticeStore(multiplication);
  store.version(2).upgrade((tx) => tx.table<Learner>("learners").toCollection().modify((state) => {
    // The preview stored the smaller factor first in its key, but preserved the
    // actual order in the saved prompts. Keep that session playable as written.
    const displayed = new Map<string, string>();
    for (const q of state.session?.questions ?? []) {
      const orderedId = q.text.replace(" × ", "x");
      displayed.set(q.cardId, orderedId);
      q.cardId = orderedId;
    }
    for (const [id, progress] of Object.entries(state.progress)) {
      const [a, b] = id.split("x");
      const groups = state.settings.groups;
      const fallback = groups.includes(b) && !groups.includes(a) ? b + "x" + a : id;
      const orderedId = displayed.get(id) ?? fallback;
      if (orderedId !== id) {
        state.progress[orderedId] = progress;
        delete state.progress[id];
      }
    }
  }));
  return store;
}
