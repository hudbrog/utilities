import { useEffect, useRef, useState, type ComponentType } from "react";
import { currentQuestion, PracticeStore, workload, type Learner } from "./practice";
import { homeIconSubject, isIconSubject, setHomeIconSubject } from "../../homeIcon";
import "./choice.css";

type Page = "home" | "study" | "settings";

interface ChoiceAppProps {
  store: PracticeStore;
  AudioHint?: ComponentType<{ word: string; sentence?: string }>;
}

export function ChoiceApp({ store, AudioHint }: ChoiceAppProps) {
  const subject = store.subject;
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
  }, [store]);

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
  const picked = session?.picked;
  const revealed = picked != null;
  const correct = revealed && picked === question?.answer;

  useEffect(() => {
    if (page !== "study" || !correct || !session || error) return;
    const timer = window.setTimeout(() => void save(() => store.advance(session.id, session.cursor)), 600);
    return () => clearTimeout(timer);
  }, [page, correct, session, store, error]);

  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    // A root English worker may already control this tab on its first visit.
    // Only this subject's active registration has all of its offline material.
    const url = new URL("sw.js", document.baseURI);
    void navigator.serviceWorker.register(url).then((registration) => {
      if (registration.active) setOffline(true);
      const worker = registration.installing ?? registration.waiting;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "activated") setOffline(true);
      });
    }).catch(() => { /* Online practice still works if storage is unavailable. */ });
  }, []);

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
    : page === "settings" ? <section className="sheet settings">
      <h1>Настройки</h1>
      <fieldset disabled={busy}><legend>{subject.id === "multiplication" ? "Блоки таблицы умножения" : "Темы для новых заданий"}</legend>
        <div className="topics">{subject.groups.map((group) => {
          const checked = learner.settings.groups.includes(group.id);
          return <label key={group.id}><input type="checkbox" checked={checked} onChange={() => void save(() =>
            store.configure({ groups: checked ? learner.settings.groups.filter((id) => id !== group.id) : [...learner.settings.groups, group.id] }))} />{group.label}</label>;
        })}</div>
      </fieldset>
      <label className="setting">Новых заданий в день
        <select disabled={busy} value={learner.settings.newPerDay} onChange={(e) => void save(() => store.configure({ newPerDay: Number(e.target.value) }))}>
          {[0, 3, 5, 10, 15, 20, 50].map((n) => <option key={n}>{n}</option>)}
        </select>
      </label>
      <label className="setting">Длина занятия
        <select disabled={busy} value={learner.settings.sessionSize} onChange={(e) => void save(() => store.configure({ sessionSize: Number(e.target.value) }))}>
          {[5, 10, 15, 20, 30, 50].map((n) => <option key={n}>{n}</option>)}
        </select>
      </label>
      <p className="muted">Уже начатые задания вернутся в день повторения.</p>
      {pinned === subject.id && <div className="icon-setting">
        <p>С этой иконки открывается «{subject.title}».</p>
        <button className="link" onClick={() => changeIcon(false)}>Вернуть запуск английского</button>
      </div>}
      <button className="primary" onClick={() => setPage("home")}>Готово</button>
    </section>
    : page === "home" ? <section className="sheet">
      <h1>Занятие на сегодня</h1>
      <div className="counts"><div><strong>{today.due}</strong><span>на повторение</span></div>
        <div><strong>{today.available}</strong><span>новых доступно</span></div></div>
      {today.resumable || today.size > 0
        ? <button className="primary" disabled={busy} onClick={() => void save(() => store.start(), "study")}>{today.resumable ? "Продолжить занятие" : "Начать занятие"} <span aria-hidden="true">→</span></button>
        : subject.id === "multiplication" && !learner.settings.groups.length
          ? <button className="primary" onClick={() => setPage("settings")}>Выбрать блоки для занятий</button>
          : <p>{learner.settings.groups.length ? "На сегодня всё готово!" : "Выберите темы в разделе для взрослого."}</p>}
      {offline && <p className="offline">✓ Доступно без интернета</p>}
      {fromEnglishIcon && pinned !== subject.id && <div className="icon-setting">
        <button className="link" disabled={!offline} onClick={() => changeIcon(true)}>Открывать с этой иконки</button>
        {!offline && <small>Дождитесь загрузки для работы без интернета.</small>}
      </div>}
      {pinned === subject.id && <p className="muted" role="status">С этой иконки открывается «{subject.title}».</p>}
    </section>
    : !question || !session ? <section className="sheet">
      <h1>Готово!</h1>
      <div className="counts"><div><strong>{session?.correct ?? 0}</strong><span>сразу правильно</span></div>
        <div><strong>{session?.mistakes ?? 0}</strong><span>повторили</span></div></div>
      <button className="primary" onClick={() => setPage("home")}>К началу</button>
    </section>
    : <section className="sheet quiz">
      <div className="meter"><span>{session.cursor + 1} / {session.questions.length}</span>
        <progress value={session.cursor + 1} max={session.questions.length} aria-label="Ход занятия" /></div>
      <h1>{question.instruction}</h1>
      {question.context && <p className="word-context">{question.context}</p>}
      {subject.id === "russian"
        ? <p className="masked-word">{question.text.split(/(_)/).map((part, index) =>
          part === "_" ? <span className="blank" key={index}><span aria-hidden="true">_</span><span className="sr-only"> пропуск </span></span> : part
        )}</p>
        : <p className="formula">{question.text}</p>}
      {AudioHint && <AudioHint key={session.id + ":" + session.cursor} word={question.answer} sentence={question.spokenSentence} />}
      <div className="choices">{question.options.map((option) => <button key={option}
        className={(revealed && option === question.answer ? "right" : revealed && picked === option ? "wrong" : "")}
        disabled={busy || revealed}
        onClick={() => void save(() => store.answer(session.id, session.cursor, option))}>{option}</button>)}</div>
      {revealed && <div className="feedback" role="status">
        <strong>{correct ? "Правильно!" : "Правильный ответ — " + question.answer}</strong>
        {(!correct || error) && <button className="primary" disabled={busy} onClick={() => void save(() => store.advance(session.id, session.cursor))}>Дальше →</button>}
      </div>}
    </section>}
  </main>;
}
