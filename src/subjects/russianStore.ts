import { PracticeStore, type Learner } from "../features/choice/practice";
import { russian } from "./russian";

// These spelling cards were already present in the first, audio-based preview.
const previousIds: Record<string, string> = {
  sparrow: "воробей",
  pencil: "карандаш",
  pupil: "ученик",
  notebook: "тетрадь",
  dog: "собака",
  pencilcase: "пенал",
  milk: "молоко",
  cabbage: "капуста",
  bear: "медведь",
  village: "деревня",
  phone: "телефон",
  carrot: "морковь",
  saturday: "суббота",
  shop: "магазин",
  engineer: "инженер",
  tram: "трамвай",
  ticket: "билет",
  astronaut: "космонавт",
  station: "вокзал",
  calendar: "календарь",
  horizon: "горизонт",
  car: "машина",
  potato: "картофель",
  cucumber: "огурец",
  tomato: "помидор",
  breakfast: "завтрак",
};

export function createRussianStore() {
  const store = new PracticeStore(russian);
  store.version(2).upgrade((tx) => tx.table<Learner>("learners").toCollection().modify((state) => {
    for (const [oldId, word] of Object.entries(previousIds)) {
      const progress = state.progress[oldId];
      if (!progress) continue;
      // An introduced but unanswered card no longer has its old prompt to resume.
      progress.memory.nextDueAt ??= progress.memory.updatedAt;
      state.progress[word] = progress;
      delete state.progress[oldId];
    }
    state.session = null;
    state.settings.groups = state.settings.groups.length ? [...russian.defaultGroups] : [];
  }));
  return store;
}
