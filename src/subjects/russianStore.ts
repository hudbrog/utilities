import { PracticeStore, type Learner, type PracticeSession } from "../features/choice/practice";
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

const cardsByWord = new Map(russian.cards.map((card) => [card.id, card]));

function refreshSpellingPrompts(session: PracticeSession): PracticeSession {
  // A revealed answer must still show the options the child actually saw.
  const firstUnanswered = session.cursor + (session.picked === null ? 0 : 1);
  const questions = session.questions.map((saved, index) => {
    if (index < firstUnanswered) return saved;
    const card = cardsByWord.get(saved.cardId);
    if (!card) return saved;
    const prompt = card.question(session.id + ":" + index, card.groups);
    const sameChoices = prompt.options.length === saved.options.length &&
      prompt.options.every((option) => saved.options.includes(option));
    return { ...saved, ...prompt, options: sameChoices ? saved.options : prompt.options };
  });
  return { ...session, questions };
}

export function createRussianStore() {
  const store = new PracticeStore(russian, refreshSpellingPrompts);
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
