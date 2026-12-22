import type { Answer, Report } from "../src/sync/protocol";
export const names = { english: "Английский", russian: "Русский", multiplication: "Умножение" };
export const kinds = { new: "Новое", review: "Повторение", retry: "Ещё раз", endless: "Практика", legacy: "Архив" };
export const formats: Record<string,string> = {
  mc_text: "Выбор", mc_audio: "На слух", stt_text: "Вслух", stt_audio: "Диалог",
  spelling: "Правописание", product: "Найти ответ", expression: "Найти пример",
};
export const timestamp = (t: number | null) => t ? new Date(t).toLocaleString("ru-RU", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
}) : "Нет данных";
export function totals(events: Answer[]) {
  const reviews = events.filter(e => e.kind === "review");
  return { answered: events.length, correct: reviews.filter(e => e.correct).length, reviews: reviews.length,
    retries: events.filter(e => e.kind === "retry").length, practice: events.filter(e => e.kind === "endless").length };
}
export function difficulties(events: Answer[]) {
  const recent = new Map<string,Answer[]>();
  for (const e of events) {
    if (e.kind !== "review" || e.speechIssue) continue;
    const key = JSON.stringify([e.item,e.direction]);
    const list = recent.get(key) ?? [];
    if (list.length < 5) list.push(e);
    recent.set(key,list);
  }
  return [...recent.values()].map(list => ({ list, misses: list.filter(e => !e.correct) }))
    .filter(g => g.misses.length >= 2).sort((a,b) => b.misses[0].at - a.misses[0].at);
}
export function delivery(r: Report) {
  if (!r.connected) return "Нет подключения";
  if (!r.last) return "Ждём данные";
  if (r.mode === "report") return "Только отчёты";
  const v = r.current?.revision;
  if (!v) return "Ждём план";
  const state = r.applied === v ? "применён" : r.problem ? "ошибка" : r.downloaded === v ? "загружен" : "ожидает загрузки";
  return "План " + v + " · " + state;
}
