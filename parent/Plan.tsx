import { useState } from "react";
import { selected, validatePlan, type Report, type Plan, type Snapshot } from "../src/sync/protocol";
import { api } from "./api";
import { delivery } from "./reports";

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter(i => i !== id) : [...list,id];
}
type Props = { report: Report; reload: () => Promise<void> };
type Rule = "include" | "exclude" | "suspend" | "auto";
const rules = { auto: "По блоку", include: "Добавить", exclude: "Не вводить", suspend: "Приостановить" };

export function StudyPlan({ report, reload }: Props) {
  const { snapshot, current, connected, mode } = report;
  if (!connected || mode !== "managed") return <p>Для редактирования подключите приложение в режиме управления планом.</p>;
  if (!snapshot || !current) return <p>Откройте приложение и дождитесь первого обмена.</p>;
  return <Editor key={report.subject + current.revision} report={report} reload={reload}
    initial={current.plan} snapshot={snapshot} base={current.revision} />;
}

function Editor({ report: r, reload, initial, base, snapshot }: Props & { initial: Plan; base: number; snapshot: Snapshot }) {
  const english = r.subject === "english";
  const [plan,setPlan] = useState(initial);
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("");
  const [review,setReview] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const patch = (data: Partial<Plan>) => setPlan({ ...plan,...data });
  const { groups,items } = snapshot;
  const byId = new Map(items.map(i => [i.id,i]));
  const waiting = groups.find(g => g.id === review);
  const ready = groups.filter(g => !g.fingerprint || plan.approvals.some(a => a.id === g.id));
  function members(g: Snapshot["groups"][number]) {
    const approval = plan.approvals.find(a => a.id === g.id);
    return g.items.filter(id => !approval?.omit.includes(id));
  }
  const eligible = new Set(ready.flatMap(members));
  const enabled = new Set(ready.filter(g => plan.groups.includes(g.id)).flatMap(members));
  const enrolled = items.filter(i => eligible.has(i.id) && selected(i.id,enabled.has(i.id),plan));
  const matching = new Set(groups.find(g => g.id === filter)?.items);
  const visible = items.filter(i => eligible.has(i.id) && (!filter || matching.has(i.id)) &&
    i.label.toLowerCase().includes(search.toLowerCase().trim()));
  const rule = (id: string): Rule => plan.suspend.includes(id) ? "suspend" : plan.exclude.includes(id) ? "exclude" :
    plan.include.includes(id) ? "include" : "auto";
  const changeRule = (id: string, value: Rule) => {
    const next = { include: plan.include.filter(i => i !== id), exclude: plan.exclude.filter(i => i !== id),
      suspend: plan.suspend.filter(i => i !== id) };
    if (value !== "auto") next[value].push(id);
    patch(next);
  };
  async function publish() {
    setBusy(true); setError("");
    try {
      validatePlan(r.subject,plan,snapshot);
      await api("publish",{ subject: r.subject, base, plan });
      await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function aliases(i: Snapshot["items"][number]) {
    const o = plan.overrides.find(a => a.id === i.id) ?? { id: i.id, en: i.en ?? [], ru: i.ru ?? [] };
    return <details><summary>Допустимые ответы</summary>
      {(["en","ru"] as const).map(key => <label key={key}>{key.toUpperCase()} · через запятую
        <input defaultValue={o[key].join(", ")} key={o[key].join(",")} onBlur={e => {
          const values = e.target.value.split(",").map(v => v.trim()).filter(Boolean);
          if (JSON.stringify(o[key]) !== JSON.stringify(values))
            patch({ overrides: [...plan.overrides.filter(a => a.id !== i.id),{ ...o,[key]: values }] });
        }} /></label>)}</details>;
  }
  const unapproved = groups.filter(g => !ready.includes(g));
  return <>
    <div className="toolbar">
      <div><strong>{delivery(r)}</strong><small>Новых по плану · {enrolled.filter(i => !i.introduced).length} · Уже знакомых · {enrolled.filter(i => i.introduced).length}</small></div>
      <button disabled={busy} onClick={() => void publish()}>Опубликовать план</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {r.problem && <p role="alert">{r.problem}</p>}
    <div className="actions">
      <button className="quiet" onClick={() => setPlan(structuredClone(initial))}>Сбросить правки</button>
      {r.previous && <button className="quiet" onClick={() => setPlan(r.previous!.plan)}>Вернуть версию {r.previous.revision} в черновик</button>}
      <button className="quiet" onClick={() => setPlan(snapshot.plan)}>Взять настройки устройства</button>
    </div>
    <div className="columns">
      <section>
        <h2>Темп занятий</h2>
        <div className="line">
          <label>Новых в день<input type="number" min="0" max={english ? 20 : 50} value={plan.newPerDay}
            onChange={e => patch({ newPerDay: Number(e.target.value) })}/></label>
          <label>Длина занятия<input type="number" min={english ? 2 : 1} max="100" value={plan.sessionSize}
            onChange={e => patch({ sessionSize: Number(e.target.value) })}/></label>
        </div>
        {english && <>
          <label className="check"><input type="checkbox" checked={plan.backlog != null}
            onChange={e => patch({ backlog: e.target.checked ? 30 : null })}/>Приостановить новые слова при большой очереди</label>
          {plan.backlog != null && <label>Порог очереди<input type="number" min="0" max="500" value={plan.backlog}
            onChange={e => patch({ backlog: Number(e.target.value) })}/></label>}
        </>}
        <h2>Блоки для изучения</h2>
        <p>Отключение блока оставляет знакомые задания в повторениях.</p>
        {ready.map(g => <label className="check" key={g.id}>
          <input type="checkbox" checked={plan.groups.includes(g.id)} onChange={() => patch({ groups: toggle(plan.groups,g.id) })}/>
          {g.label} · {members(g).length}
        </label>)}
        {unapproved.length > 0 && <><h2>Проверка перевода</h2>
          <select value={review} onChange={e => setReview(e.target.value)} aria-label="Блок для проверки">
            <option value="">Выберите блок</option>
            {unapproved.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
          {waiting && <Review key={waiting.id} group={waiting} byId={byId} approve={omit => {
            patch({ approvals: [...plan.approvals,{ id: waiting.id, fingerprint: waiting.fingerprint!,omit }],
              groups: [...plan.groups,waiting.id] });
            setReview(""); setFilter(waiting.id);
          }}/>}</>}
        {!!snapshot.flags.length && <><h2>Отмечено произношение</h2>
          {snapshot.flags.map(f => <label className="check" key={f.key}>
            <input type="checkbox" checked={plan.resolved.some(x => x.key === f.key && x.at === f.at)}
              onChange={e => patch({ resolved: [...plan.resolved.filter(x => x.key !== f.key),...(e.target.checked ? [f] : [])] })}/>
            Снять отметку · {f.key}</label>)}</>}
      </section>
      <section><h2>{r.subject === "multiplication" ? "Примеры" : "Слова"}</h2>
        <p>«Не вводить» пропускает новое задание. «Приостановить» также отключает повторения без потери прогресса.</p>
        <select value={filter} aria-label="Фильтр по блокам" onChange={e => setFilter(e.target.value)}>
          <option value="">Все доступные блоки</option>{ready.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
        <input type="search" aria-label="Найти задание" placeholder="Найти задание" value={search} onChange={e => setSearch(e.target.value)}/>
        <small>Найдено · {visible.length}{visible.length > 100 && " · Уточните поиск, показаны первые 100"}</small>
        {visible.slice(0,100).map(i => <div className="row" key={i.id}><div><strong>{i.label}</strong>
          <small>{i.introduced ? "В занятиях с " + i.introduced : selected(i.id,enabled.has(i.id),plan) ? "В очереди новых" : "Вне очереди"}</small>
          {english && aliases(i)}</div>
          <select aria-label={i.label} value={rule(i.id)} onChange={e => changeRule(i.id,e.target.value as Rule)}>
            {Object.entries(rules).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>)}
      </section>
    </div>
  </>;
}

function Review({ group, byId, approve }: { group: Snapshot["groups"][number];
  byId: Map<string,Snapshot["items"][number]>; approve: (omit: string[]) => void }) {
  const [omit,setOmit] = useState(group.attention ?? []);
  return <>
    <p>Проверьте каждую пару. Спорные переводы изначально сняты. После применения плана одобрение блока сохранится.</p>
    {group.items.map(id => <label className="check" key={id}>
      <input type="checkbox" checked={!omit.includes(id)} onChange={() => setOmit(toggle(omit,id))} />
      {byId.get(id)?.label} {group.attention?.includes(id) && " · проверить"}
    </label>)}
    <button disabled={omit.length===group.items.length} onClick={() => approve(omit)}>Одобрить выбранные и добавить блок</button>
  </>;
}
