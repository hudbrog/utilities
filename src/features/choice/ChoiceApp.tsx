import { choiceSync } from "../../sync/choice";
import { applyPending } from "../../sync/client";
import { useBinding } from "../../sync/Panel";
import { useMemo, useEffect, useEffectEvent, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { ChoicePrompt } from "../../core/choiceSubject";
import { currentQuestion, PracticeStore, workload, type Learner } from "./practice";
import { selected, type Selection } from "../../sync/protocol";
import { endlessRound } from "./endless";
import { homeIconSubject, isIconSubject, setHomeIconSubject } from "../../homeIcon";
import { usePwa } from "../../pwa";
import { DiagnosticsApp } from "../diagnostics/DiagnosticsApp";
import { ChoiceParent } from "./ChoiceParent";
import type { ParentTab } from "../parent/ParentShell";
import "./choice.css";

type Page = "home" | "study" | "endless" | "settings" | "diagnostics";

interface ChoiceAppProps {
  store: PracticeStore;
  offlineAssets?: readonly string[];
  AudioHint?: ComponentType<{ word: string; sentence?: string }>;
}

export function ChoiceApp({ store, AudioHint, offlineAssets }: ChoiceAppProps) {
  const subject = store.subject;
  const client = useMemo(() => choiceSync(store), [store]);
  const binding = useBinding(client);
  useEffect(client.watch,[client]);
  const [tab, setTab] = useState<ParentTab>("settings");
  const tools = usePwa(offlineAssets);
  const offline = tools.pwa.offlineReady;
  const [learner, setLearner] = useState<Learner>();
  const [page, setPage] = useState<Page>("home");
  const [busy, setBusy] = useState(false);
  const [pinned, setPinned] = useState(homeIconSubject);
  const fromEnglishIcon = navigator.standalone === true && window.location.hash === "#from-english-icon";
  const [error, setError] = useState("");
  const [clock, setClock] = useState(Date.now);
  const lock = useRef(false);
  useEffect(() => {
    void store.read().then(setLearner).catch(() => setError("Не удалось открыть прогресс. Попробуйте обновить страницу."));
    const refresh = () => setClock(Date.now());
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [store, binding?.applied]);

  async function save(action: () => Promise<Learner>, nextPage?: Page) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      setLearner(await action());
      setClock(Date.now());
      if (nextPage) setPage(nextPage);
    } catch {
      setError("Не удалось сохранить результат. Попробуйте ещё раз.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const session = learner?.session;
  const question = learner && currentQuestion(learner);

  function changeIcon(pin: boolean) {
    if (!isIconSubject(subject.id)) return;
    try {
      const id = pin ? subject.id : null;
      setHomeIconSubject(id);
      setPinned(id);
      setError("");
      if (fromEnglishIcon) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
    } catch {
      setError("Не удалось сохранить выбор. Проверьте, разрешено ли хранение данных приложения.");
    }
  }

  const today = learner && workload(subject, learner, clock);
  const endlessButton = subject.id === "multiplication" && learner && subject.cards.some(card =>
    selected(card.id, card.groups.some(id => learner.settings.groups.includes(id)), learner.settings.selection)) &&
    <button className="primary endless-start" disabled={busy} onClick={() => { setError(""); setPage("endless"); }}>
      <span aria-hidden="true">∞</span> Бесконечный режим
    </button>;
  if (page === "diagnostics") return <DiagnosticsApp title={subject.title} subject={subject.id}
    tools={tools} closeDiagnostics={() => setPage("settings")} />;
  if (page === "settings" && learner) return <ChoiceParent client={client} store={store} learner={learner} busy={busy} clock={clock}
    tab={tab} setTab={setTab} close={() => setPage("home")} configure={(patch) => void save(() => store.configure(patch))}
    onRestored={setLearner} pinned={pinned === subject.id} resetIcon={() => changeIcon(false)} tools={tools} error={error}
    openDiagnostics={() => setPage("diagnostics")} />;
  return <main className={"practice theme-" + subject.id}>
    <header className="mast">
      <span className="mark" aria-hidden="true">{subject.id === "russian" ? "А́" : "×"}</span>
      <strong>{subject.title}</strong>
      {learner && <button className="link mast-link" onClick={() => setPage(page === "home" ? "settings" : "home")}>
        {page === "home" ? "Для взрослого" : "К началу"}
      </button>}
    </header>
    {error && <p role="alert" className="error">{error}</p>}
    {!learner || !today ? <p>{error ? "" : "Загрузка…"}</p>
    : page === "home" ? <section className="sheet">
      <h1>Занятие на сегодня</h1>
      <div className="counts"><div><strong>{today.due}</strong><span>на повторение</span></div>
        <div><strong>{today.available}</strong><span>новых доступно</span></div></div>
      {today.resumable || today.size > 0
        ? <button className="primary" disabled={busy} onClick={() => void save(async () => { await applyPending(client.adapter); return store.start(); }, "study")}>{today.resumable ? "Продолжить занятие" : "Начать занятие"} <span aria-hidden="true">→</span></button>
        : subject.id === "multiplication" && !learner.settings.groups.length
          ? <button className="primary" onClick={() => { setTab("course"); setPage("settings"); }}>Выбрать блоки для занятий</button>
          : <p>{learner.settings.groups.length ? "На сегодня всё готово!" : "Выберите темы в разделе для взрослого."}</p>}
      {endlessButton}
      {offline && <p className="offline">✓ Доступно без интернета</p>}
      {fromEnglishIcon && pinned !== subject.id && <div className="icon-setting">
        <button className="link" disabled={!offline} onClick={() => changeIcon(true)}>Открывать с этой иконки</button>
        {!offline && <small>Дождитесь загрузки для работы без интернета.</small>}
      </div>}
      {pinned === subject.id && <p className="muted" role="status">С этой иконки открывается «{subject.title}».</p>}
    </section>
    : page === "endless" ? <EndlessPractice store={store} groups={learner.settings.groups} selection={learner.settings.selection} />
    : !question || !session ? <section className="sheet">
      <h1>Готово!</h1>
      <div className="counts"><div><strong>{session?.correct ?? 0}</strong><span>сразу правильно</span></div>
        <div><strong>{session?.mistakes ?? 0}</strong><span>повторили</span></div></div>
      <button className="primary" onClick={() => setPage("home")}>К началу</button>
      {endlessButton}
    </section>
    : <ChoiceQuiz question={question} picked={session.picked} busy={busy} error={error}
      russian={subject.id === "russian"}
      hint={AudioHint && <AudioHint key={session.id + ":" + session.cursor} word={question.answer} sentence={question.spokenSentence} />}
      onAnswer={(option) => void save(() => store.answer(session.id, session.cursor, option))}
      onNext={() => void save(() => store.advance(session.id, session.cursor))}>
      <div className="meter"><span>{session.cursor + 1} / {session.questions.length}</span>
        <progress value={session.cursor + 1} max={session.questions.length} aria-label="Ход занятия" /></div>
    </ChoiceQuiz>}
  </main>;
}

function EndlessPractice(props: { store: PracticeStore; groups: string[]; selection?: Selection }) {
  // A plan arriving mid-round takes effect on the next visit.
  const [{ store, groups, selection }] = useState(props);
  const subject = store.subject;
  const [session] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState(() => endlessRound(subject, groups, crypto.randomUUID(), 0, undefined, selection));
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const cursor = index % questions.length;
  const question = questions[cursor];

  function next() {
    if (cursor === questions.length - 1) {
      const round = (index + 1) / questions.length;
      setQuestions(endlessRound(subject, groups, crypto.randomUUID(), round, question.cardId, selection));
    }
    setIndex(index + 1);
    setPicked(null);
    setError("");
  }

  return <ChoiceQuiz question={question} picked={picked} error={error} onAnswer={(choice) => {
    setPicked(choice);
    void store.logEndless(session, index, question, choice).catch(() => setError("Не удалось записать ответ."));
  }} onNext={next}>
    <div className="meter endless-meter"><span aria-hidden="true">∞</span> Задание {index + 1}</div>
  </ChoiceQuiz>;
}

function ChoiceQuiz({ question, picked, busy, error, russian, hint, onAnswer, onNext, children }: {
  question: ChoicePrompt; picked: string | null; busy?: boolean; error?: string; russian?: boolean;
  hint?: ReactNode; onAnswer: (option: string) => void; onNext: () => void; children: ReactNode;
}) {
  const revealed = picked !== null;
  const correct = picked === question.answer;
  const advance = useEffectEvent(onNext);
  useEffect(() => {
    if (!correct || error) return;
    const timer = window.setTimeout(() => advance(), 600);
    return () => clearTimeout(timer);
  }, [correct, error, question]);

  return <section className="sheet quiz">
    {children}
    <h1>{question.instruction}</h1>
    {question.context && <p className="word-context">{question.context}</p>}
    {russian
      ? <p className="masked-word">{question.text.split(/(_)/).map((part, index) =>
        part === "_" ? <span className="blank" key={index}><span aria-hidden="true">_</span><span className="sr-only"> пропуск </span></span> : part
      )}</p>
      : <p className="formula">{question.text}</p>}
    {hint}
    <div className="choices">{question.options.map((option) => <button key={option}
      className={(revealed && option === question.answer ? "right" : revealed && picked === option ? "wrong" : "")}
      disabled={busy || revealed}
      onClick={() => onAnswer(option)}>{option}</button>)}</div>
    {revealed && <div className="feedback" role="status">
      {error && <p role="alert">{error}</p>}
      <strong>{correct ? "Правильно!" : "Правильный ответ — " + question.answer}</strong>
      {(!correct || error) && <button className="primary" disabled={busy} onClick={onNext}>Дальше →</button>}
    </div>}
  </section>;
}
