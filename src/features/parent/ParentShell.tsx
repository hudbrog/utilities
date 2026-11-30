import type { ReactNode } from "react";
import { otherTrainerUrl } from "../../homeIcon";

export type ParentTab = "today" | "course" | "words" | "settings";

export function ParentShell({ title, tab, setTab, close, itemsLabel = "Слова", children }: {
  title: string; tab: ParentTab; setTab: (tab: ParentTab) => void; close: () => void;
  itemsLabel?: string; children: ReactNode;
}) {
  return <main className="parent-shell">
    <header className="parent-header">
      <div><p className="parent-eyebrow">{title}</p><h1>Для взрослого</h1></div>
      <button className="button button--secondary" onClick={close}>Вернуться к занятиям</button>
    </header>
    <nav className="parent-tabs" aria-label="Разделы">
      {([["today", "Сегодня"], ["course", "Курс"], ["words", itemsLabel], ["settings", "Настройки"]] as const).map(([id, label]) =>
        <button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{label}</button>)}
    </nav>
    {children}
  </main>;
}

export function TrainerLinks({ subject }: { subject: string }) {
  return <section className="parent-panel">
    <h2>Другие тренажёры</h2>
    {subject !== "english" && <p><a href="/utilities/#parent">Английский язык</a></p>}
    {subject !== "russian" && <p><a href={subject === "english" ? otherTrainerUrl("russian") : "/utilities/russian/"}>Словарные слова</a></p>}
    {subject !== "multiplication" && <p><a href={subject === "english" ? otherTrainerUrl("multiplication") : "/utilities/multiplication/"}>Таблица умножения</a></p>}
  </section>;
}
