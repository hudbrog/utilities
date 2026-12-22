import type { Sync } from "../../sync/client";
import { SyncPanel, useBinding } from "../../sync/Panel";
import { BackupPanel } from "../parent/BackupPanel";
import { DeviceSettings, type UpdateControls } from "../parent/DeviceSettings";
import { ParentShell, TrainerLinks, type ParentTab } from "../parent/ParentShell";
import { exportPracticeBackup, inspectPracticeBackup } from "./backup";
import { workload, type Learner, type PracticeStore } from "./practice";

export function ChoiceParent({ client, store, learner, busy, clock, tab, setTab, close, configure, onRestored,
  pinned, resetIcon, openDiagnostics, tools, error }: {
  client: Sync; store: PracticeStore; learner: Learner; busy: boolean; clock: number; tab: ParentTab;
  setTab: (tab: ParentTab) => void; close: () => void; configure: (patch: Partial<Learner["settings"]>) => void;
  onRestored: (state: Learner) => void; pinned: boolean; resetIcon: () => void;
  openDiagnostics: () => void; tools: UpdateControls; error: string;
}) {
  const managed = useBinding(client)?.mode === "managed";
  const { subject } = store;
  const math = subject.id === "multiplication";
  const today = workload(subject, learner, clock);
  const progress = Object.entries(learner.progress);
  const difficult = progress.filter(([, p]) => p.memory.lifetimeFailureCount > 0)
    .sort((a, b) => b[1].memory.lifetimeFailureCount - a[1].memory.lifetimeFailureCount);
  const label = (id: string) => math ? id.replace("x", " × ") : id;
  return <ParentShell title={subject.title} itemsLabel={math ? "Примеры" : "Слова"} tab={tab} setTab={setTab} close={close}>
    {managed && <p className="parent-muted">План занятий управляется с домашнего сервера.</p>}
    {error && <aside className="notice notice--error" role="alert">{error}</aside>}
    {tab === "today" && <div className="parent-grid">
      <section className="parent-panel"><h2>Занятие на сегодня</h2><div className="today-stats">
        <div><strong>{today.due}</strong><span>на повторение</span></div>
        <div><strong>{today.available}</strong><span>новых доступно</span></div>
      </div></section>
      <section className="parent-panel"><h2>{math ? "Сложные примеры" : "Сложные слова"}</h2>
        {difficult.length ? <ul>{difficult.slice(0, 8).map(([id, p]) =>
          <li key={id}>{label(id)} · ошибок: {p.memory.lifetimeFailureCount}</li>)}</ul> : <p>Пока нет ошибок.</p>}
      </section>
    </div>}
    {tab === "course" && <section className="parent-panel settings">
      <fieldset disabled={busy || managed}><legend>{math ? "Блоки таблицы умножения" : "Темы для новых заданий"}</legend>
        <div className="topics">{subject.groups.map((group) => {
          const selected = learner.settings.groups;
          const checked = selected.includes(group.id);
          return <label key={group.id}><input type="checkbox" checked={checked} onChange={() =>
            configure({ groups: checked ? selected.filter((id) => id !== group.id) : [...selected, group.id] })} />{group.label}</label>;
        })}</div>
      </fieldset><p className="parent-muted">Уже начатые задания вернутся в день повторения.</p>
      <button className="button button--primary" onClick={close}>Готово</button>
    </section>}
    {tab === "words" && <section className="parent-panel"><h2>{math ? "Прогресс по примерам" : "Прогресс по словам"}</h2>
      <dl className="practice-progress">{subject.cards.map(({ id }) => {
        const m = learner.progress[id]?.memory;
        return <div key={id}><dt>{label(id)}</dt><dd>{m
          ? `Уровень ${m.stage} · ошибок: ${m.lifetimeFailureCount}` +
            (m.nextDueAt == null ? "" : " · повторение " + new Date(m.nextDueAt).toLocaleDateString("ru-RU"))
          : "Ещё не в занятиях"}</dd></div>;
      })}</dl>
    </section>}
    {tab === "settings" && <div className="parent-grid">
      <SyncPanel client={client} hasSelection={!!learner.settings.selection} />
      <DeviceSettings {...tools} openDiagnostics={openDiagnostics} />
      <section className="parent-panel"><h2>Темп занятия</h2>
        <label className="setting">Новых заданий в день
          <select disabled={busy || managed} value={learner.settings.newPerDay} onChange={(e) => configure({ newPerDay: Number(e.target.value) })}>
            {[0, 3, 5, 10, 15, 20, 50].map((n) => <option key={n}>{n}</option>)}
          </select></label>
        <label className="setting">Длина занятия
          <select disabled={busy || managed} value={learner.settings.sessionSize} onChange={(e) => configure({ sessionSize: Number(e.target.value) })}>
            {[5, 10, 15, 20, 30, 50].map((n) => <option key={n}>{n}</option>)}
          </select></label>
        {pinned && <div className="icon-setting"><p>С этой иконки открывается «{subject.title}».</p>
          <button className="text-button" onClick={resetIcon}>Вернуть запуск английского</button></div>}
      </section>
      <BackupPanel prefix={subject.id} read={() => exportPracticeBackup(store)} inspect={(value) => inspectPracticeBackup(value, subject)}
        restore={async (backup) => onRestored(await store.restore(backup.learner, backup.attempts))} />
      <TrainerLinks subject={subject.id} />
    </div>}
  </ParentShell>;
}
