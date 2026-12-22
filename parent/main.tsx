import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { subjects, type Answer, type Report, type Subject } from "../src/sync/protocol";
import { createLocalStudyCalendar } from "../src/domain/scheduler/studyCalendar";
import { StudyPlan } from "./Plan";
import { api } from "./api";
import { delivery, difficulties, formats, kinds, names, timestamp, totals } from "./reports";
import "./style.css";

const calendar = createLocalStudyCalendar();
const date = (n: number) => calendar.dateKey(calendar.addStudyDays(Date.now(),-n));
const tabs = ["Обзор","Занятия","Нужно внимание","План","Устройства"];

function Dashboard() {
  const [reports,setReports] = useState<Report[]>();
  const [error,setError] = useState("");
  const [tab,setTab] = useState(0);
  const [subject,setSubject] = useState<Subject>("english");
  const [focus,setFocus] = useState("");
  const [busy,setBusy] = useState(false);
  const reload = async () => { setReports(await api("reports")); setError(""); };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let closed = false;
    const signOut = () => { setReports(undefined); setTab(0); };
    window.addEventListener("signed-out",signOut);
    void api<Report[]>("reports").then(rows => { if (!closed) setReports(rows); }).catch(() => {});
    return () => { closed = true; window.removeEventListener("signed-out",signOut); };
  },[]);
  useEffect(() => {
    if (!reports || tab === 3) return;
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const rows = await api<Report[]>("reports");
        if (active) { setReports(rows); setError(""); }
      } catch { if (active) setError("Не удалось обновить данные. Показан последний отчёт."); }
    };
    const timer = window.setInterval(refresh,60000);
    window.addEventListener("focus",refresh);
    return () => { active=false; window.clearInterval(timer); window.removeEventListener("focus",refresh); };
  },[reports,tab]);
  if (!reports) return <main className="login">
    <form onSubmit={e => {
      e.preventDefault();
      const password = new FormData(e.currentTarget).get("password");
      void run(async () => { await api("login",{password}); await reload(); });
    }}>
      <div className="symbol">Аа</div><h1>Занятия</h1><p>Вход для родителей</p>
      <label>Пароль<input type="password" name="password" autoComplete="current-password" required /></label>
      {error && <p role="alert">{error}</p>}<button disabled={busy}>Войти</button>
    </form></main>;
  const r = reports.find(r => r.subject === subject)!;
  const choose = (t: number, s = subject, item = "") => { setSubject(s); setTab(t); setFocus(item); setError(""); };
  const open = (id: string) => choose(1,subject,id);
  return <main>
    <header><div className="brand"><div className="symbol">Аа</div>Для родителей</div>
      <div className="actions"><button className="quiet" disabled={busy} onClick={() => void run(reload)}>Обновить</button>
        <button className="quiet" onClick={() => void run(async () => { await api("logout"); setReports(undefined); })}>Выйти</button>
      </div></header>
    <nav>{tabs.map((label,i) => <button key={label} aria-current={tab === i ? "page" : undefined}
      onClick={() => choose(i)}>{label}</button>)}</nav>
    {error && <p role="alert">{error}</p>}
    <div className="title"><h1>{tab ? tabs[tab] : "Сегодня"}</h1>
      {tab ? <select aria-label="Предмет" value={subject} onChange={e => choose(tab,e.target.value as Subject)}>
        {subjects.map(s => <option key={s} value={s}>{names[s]}</option>)}</select>
        : <span>{new Date().toLocaleDateString("ru-RU",{ weekday: "long",day: "numeric",month: "long" })}</span>}</div>
    {tab === 0 ? <div className="cards">{reports.map(row => <Summary key={row.subject} r={row}
      show={t => choose(t,row.subject)}/>)}</div>
    : tab === 4 ? <Devices key={subject} report={r} reload={reload}/>
    : tab === 3 ? <StudyPlan report={r} reload={reload}/>
    : !r.snapshot && !r.events.length ? <section><p>Данных пока нет.</p><button onClick={() => choose(4)}>Подключить приложение</button></section>
    : tab === 1 ? <History key={subject + focus} r={r} focus={focus} open={open}/>
    : <Attention r={r} open={open}/>}
  </main>;
}

function Summary({ r, show }: { r: Report; show: (t: number) => void }) {
  const key = date(0);
  const today = totals(r.events.filter(e => e.day === key));
  const series = Array.from({ length:14 }, (_,index) => {
    const day = date(13-index);
    return { day, count:r.events.filter(e => e.day === day && e.kind !== "retry" && e.kind !== "endless").length };
  });
  const high = Math.max(1,...series.map(x=>x.count));
  return <section className={r.subject}>
    <div className="badge">{r.subject === "english" ? "Aa" : r.subject === "russian" ? "Я" : "×"}</div>
    <h2>{names[r.subject]}</h2><small>{delivery(r)}</small>
    {r.snapshot ? <>
      <div className="metric">{today.answered}<small>ответов сегодня</small></div>
      <svg className="activity" viewBox="0 0 280 58" role="img" aria-label="Учебные ответы за 14 дней">
        {series.map(({day,count},i) => {
          const height = count ? Math.max(4,54*count/high) : 2;
          return <rect key={day} x={2+i*20} y={56-height} width="15" height={height} rx="3"
            opacity={count ? 1 : .3}><title>{day} · {count}</title></rect>;
        })}
      </svg>
      <small>14 дней · без повторных попыток и практики</small>
      <dl>
        <dt>Всего введено</dt><dd>{r.snapshot.items.filter(i => i.introduced).length}</dd>
        <dt>Верно при повторении</dt><dd>{today.reviews ? today.correct + " / " + today.reviews : "—"}</dd>
        <dt>Новых заданий</dt><dd>{r.snapshot.items.filter(i => i.introduced === date(0)).length}</dd>
        <dt>Повторных попыток</dt><dd>{today.retries}</dd>
        {r.subject === "multiplication" && <><dt>Вне расписания</dt><dd>{today.practice}</dd></>}
        <dt>Очередь при обмене</dt><dd>{r.snapshot.due}</dd>
      </dl>
      <small>Последнее занятие · {timestamp(r.events[0]?.at)}</small>
      <small>Обмен · {timestamp(r.last)} {r.remaining > 0 && " · Ещё " + r.remaining + " ответов"}</small>
      <div className="actions"><button onClick={() => show(1)}>Журнал</button>
        <button className="quiet" onClick={() => show(2)}>Разобрать · {difficulties(r.events).length}</button></div>
    </> : <><p>{r.connected ? "Откройте тренажёр для первого обмена." : "Подключите тренажёр через настройки на телефоне."}</p>
      <button onClick={() => show(4)}>Подключение</button></>}
  </section>;
}

function History({ r,focus,open }: { r: Report; focus: string; open: (i: string) => void }) {
  const [days,setDays] = useState(focus ? 0 : 7);
  const [wrong,setWrong] = useState(false);
  const [query,setQuery] = useState("");
  const [limit,setLimit] = useState(80);
  const items = new Map(r.snapshot?.items.map(i => [i.id,i]));
  const item = items.get(focus);
  const from = date(days-1);
  const filtered = r.events.filter(e => (!focus || e.item === focus) && (!days || e.day >= from)
    && (!wrong || !e.correct) && (items.get(e.item)?.label ?? e.item).toLowerCase().includes(query.toLowerCase()));
  const summary = totals(filtered);
  const sessions = new Map<string,Answer[]>();
  for (const event of filtered.slice(0,limit)) {
    const list = sessions.get(event.session) ?? [];
    list.push(event); sessions.set(event.session,list);
  }
  return <section>
    {!focus && <select aria-label="Прогресс по заданию" value="" onChange={e => open(e.target.value)}>
      <option value="">Прогресс по заданию</option>
      {[...items.values()].filter(i => i.introduced || i.memory.length).sort((a,b) => a.label.localeCompare(b.label,"ru"))
        .map(i => <option key={i.id} value={i.id}>{i.label}</option>)}
    </select>}
    {focus && <><button className="quiet" onClick={() => open("")}>← Все задания</button><h2>{item?.label ?? focus}</h2>
      {item?.memory.map(m => <p key={m.direction ?? "card"}>{m.direction} · Уровень {m.stage} · Ошибок за всё время {m.failures} · Повторение {timestamp(m.due)}</p>)}</>}
    <div className="line">
      {!focus && <input type="search" placeholder="Поиск по заданиям" value={query} onChange={e => setQuery(e.target.value)}/>}
      <select aria-label="Период" value={days} onChange={e => setDays(Number(e.target.value))}>
        <option value="7">7 дней</option><option value="30">30 дней</option><option value="0">Весь журнал</option></select>
      <label className="check"><input type="checkbox" checked={wrong} onChange={() => setWrong(!wrong)}/>Только ошибки</label>
    </div>
    <p>Ответов · {filtered.length} · Повторений · {summary.reviews} · Дополнительных попыток · {summary.retries}</p>
    {r.events.length > 0 && <small>История с {r.events.at(-1)?.day}{r.events.length === 5000 && " · показаны последние 5000 ответов"}</small>}
    {[...sessions].map(([id,answers]) => <article key={id}>
      <h3>{timestamp(answers.at(-1)!.at)}{id === r.snapshot?.active && " · не завершено"}</h3>
      {answers.map(e => <div className="row" key={e.id}>
        <div><button className="link" onClick={() => open(e.item)}>
          {e.prompt && e.expected ? e.prompt + " → " + e.expected : items.get(e.item)?.label ?? e.item}</button>
          <small>{kinds[e.kind]} · {formats[e.format] ?? e.format} {e.direction} {e.helped && " · с подсказкой"} {e.speechIssue && " · проверьте распознавание"}</small></div>
        <strong className={e.correct ? "good" : "bad"}>{e.correct ? "✓" : "×"} {e.picked || (e.correct ? "Верно" : "Ошибка")}</strong>
      </div>)}</article>)}
    {filtered.length > limit && <button onClick={() => setLimit(limit+80)}>Показать ещё</button>}
  </section>;
}

function Attention({ r,open }: { r: Report; open: (id: string) => void }) {
  const groups = difficulties(r.events);
  const items = new Map(r.snapshot?.items.map(i => [i.id,i]));
  const speech = [...items.values()].filter(i => i.memory.some(m => m.speechIssue));
  return <div className="columns"><section><h2>Частые ошибки</h2>
    <p>Две ошибки и больше за последние пять повторений. Подсказки отмечены в журнале. Проблемы распознавания учитываются отдельно.</p>
    {!groups.length && <strong>Повторяющихся ошибок пока нет.</strong>}
    {groups.map(({list,misses}) => {
      const e = misses[0];
      return <div className="row" key={e.id}><div>
        <button className="link" onClick={() => open(e.item)}>{items.get(e.item)?.label ?? e.item}</button>
        <small>{e.direction} {timestamp(e.at)} · {misses.map(a => a.picked).filter(Boolean).join(", ")}</small></div>
        <strong className="bad">{misses.length} / {list.length}</strong></div>;
    })}
    <h2>Последние ошибки</h2>
    {r.events.filter(e => !e.correct && !e.speechIssue && e.kind !== "retry").slice(0,8).map(e =>
      <div key={e.id} className="row"><button className="link" onClick={() => open(e.item)}>{items.get(e.item)?.label ?? e.item}</button>
        <small>{kinds[e.kind]} · {timestamp(e.at)}</small></div>)}
  </section>
  <section>{r.subject === "multiplication" ? <>
    <h2>Таблица умножения</h2><p>Первый множитель по вертикали. Ячейка показывает произведение.</p>
    <div className="grid">{Array.from({length:121},(_,k) => {
      const a = Math.floor(k/11), b = k%11, id = a+"x"+b;
      if (!a || !b) return <span key={k}>{a || b || "×"}</span>;
      const m = items.get(id)?.memory[0];
      const recent = r.events.filter(e => e.item === id && e.kind === "review").slice(0,5);
      return <button key={id} aria-label={id} onClick={() => open(id)}
        className={!m?.seen ? "empty" : recent.some(e => !e.correct) ? "miss" : recent.length ? "hit" : "started"}>{a*b}</button>;
    })}</div>
    <p>Серый — нет ответов. Голубой — начато. Зелёный — без ошибок за последние повторения. Персиковый — были ошибки.</p>
  </> : r.subject === "english" ? <>
    <h2>Распознавание речи</h2>
    {speech.map(i => <div key={i.id}><button className="link" onClick={() => open(i.id)}>{i.label}</button></div>)}
    {!speech.length && <p>Нет отмеченных проблем.</p>}
    <h2>Проверить произношение</h2>
    <p>{r.snapshot?.flags.map(f => f.key).join(", ") || "Нет отметок."}</p>
  </> : <><h2>Ошибочные написания</h2>
    {[...new Set(r.events.filter(e => !e.correct && e.picked).map(e => e.picked))].slice(0,30).map(word => {
      const list = r.events.filter(e => !e.correct && e.picked === word);
      return <div key={word} className="row"><button className="link" onClick={() => open(list[0].item)}>{word} → {list[0].expected}</button>
        <strong>{list.length}</strong></div>;
    })}</>}</section></div>;
}

function Devices({ report:r,reload }: { report: Report; reload: () => Promise<void> }) {
  const [mode,setMode] = useState("report");
  const [code,setCode] = useState("");
  const [error,setError] = useState("");
  async function action(revoke: boolean) {
    if (revoke && !confirm("Отключить устройство? История останется на сервере.")) return;
    if (!revoke && r.connected && !confirm("При вводе кода прежнее устройство потеряет доступ. Сначала сохраните резервную копию.")) return;
    setError("");
    try {
      const result = await api<{code?:string}>(revoke ? "revoke" : "code",{subject:r.subject,mode});
      setCode(result.code ?? ""); await reload();
    } catch (e) { setError((e as Error).message); }
  }
  return <div className="columns"><section><h2>{names[r.subject]}</h2><p>{delivery(r)}</p>
    {r.connected && <><small>Приложение · {r.snapshot?.build} · Связь · {timestamp(r.last)}</small>
      <p>Ожидают отправки при последнем обмене · {r.remaining}</p>
      <button className="quiet" onClick={() => void action(true)}>Отозвать доступ</button></>}
    {r.problem && <p role="alert">{r.problem}</p>}
    <h2>Подключение</h2>
    <select aria-label="Режим" value={mode} onChange={e => {setMode(e.target.value);setCode("");}}>
      <option value="report">Только отчёты</option><option value="managed">Отчёты и управление планом</option></select>
    <button onClick={() => void action(false)}>Получить код</button>
    {code && <><output>{code}</output><small>Одноразовый код действует 10 минут.</small></>}
    {error && <p role="alert">{error}</p>}
  </section><section><h2>На телефоне</h2>
    <p>Откройте нужный тренажёр, затем «Для взрослого» → «Настройки» → «Домашний сервер». Сверьте адрес, выберите тот же режим и введите код.</p>
    <p>Для каждого предмета доступно одно устройство. При повторном подключении в режиме управления оно получит последний опубликованный план.</p>
    <p>Версия для домашней сети</p>
    <a href={"/utilities/"+(r.subject==="english"?"":r.subject+"/")}>Открыть тренажёр</a>
    <p>При смене адреса сначала перенесите данные через резервную копию.</p>
  </section></div>;
}
createRoot(document.getElementById("root")!).render(<Dashboard/>);
