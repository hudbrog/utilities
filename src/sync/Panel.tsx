import { liveQuery } from "dexie";
import { useEffect, useState } from "react";
import { pair, serverOrigin, type Sync } from "./client";
import { disconnect, type Binding } from "./storage";

export function useBinding(sync: Sync) {
  const [binding, setBinding] = useState<Binding>();
  useEffect(() => {
    const sub = liveQuery(() => sync.adapter.db.sync.get("device")).subscribe(setBinding);
    return () => sub.unsubscribe();
  },[sync]);
  return binding;
}

export function SyncPanel({ client, hasSelection }: { client: Sync; hasSelection?: boolean }) {
  const { adapter: a } = client;
  const device = useBinding(client);
  const [mode, setMode] = useState<Binding["mode"]>("report");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const sub = liveQuery(() => a.db.queue.count()).subscribe(setWaiting);
    return () => sub.unsubscribe();
  },[a]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (e) {
      setMessage(e instanceof Error && e.name === "Error" ? e.message : "Сервер недоступен. Проверьте домашнюю сеть.");
    } finally { setBusy(false); }
  }
  return <section className="parent-panel">
    <h2>Домашний сервер</h2>
    <p className="parent-muted">{device?.origin ?? serverOrigin()}</p>
    {!device ? <>
      <p>Синхронизация выключена. При подключении отправятся история ответов, слова, настройки занятий и прогресс.
        Записи голоса и расшифровки останутся на устройстве.</p>
      <label className="field-label">Режим
        <select value={mode} onChange={e => setMode(e.target.value as Binding["mode"])}>
          <option value="report">Только отчёты</option><option value="managed">Отчёты и управление планом</option>
        </select></label>
      <label className="field-label">Одноразовый код из раздела «Устройства»
        <input value={code} maxLength={16} onChange={e => setCode(e.target.value)} autoComplete="off" /></label>
      <button className="button button--primary" disabled={busy || !code.trim()} onClick={() => void run(async () => {
        await pair(a,code,mode);
        setCode("");
        await client.sync();
      })}>Подключить</button>
    </> : <>
      <p>{device.mode === "managed" ? "План задаётся на сервере · версия " + device.applied : "Только отчёты"}</p>
      {device.pending && <p>Загружена версия {device.pending.revision}. Применится между занятиями.</p>}
      {device.problem && <p role="alert">{device.problem}</p>}
      <p>{device.last ? "Обмен: " + new Date(device.last).toLocaleString("ru-RU") : "Нет связи"} · к отправке {waiting}</p>
      <div className="backup-actions">
        <button className="button button--primary" disabled={busy} onClick={() => void run(client.sync)}>Синхронизировать</button>
        <button className="button button--secondary" disabled={busy} onClick={() => void run(async () => {
          await a.db.transaction("rw", [a.db.sync, a.db.queue], () => disconnect(a.db));
          setCode("");
        })}>Отключить</button>
      </div>
      <small>При отключении останутся текущий план и прогресс. Отозвать доступ можно в разделе «Устройства».</small>
    </>}
    {hasSelection && device?.mode !== "managed" && <p><button className="text-button" onClick={() => void run(async () => {
      await a.clearSelection(); location.reload();
    })}>Убрать индивидуальные правила и оставить выбор блоков</button></p>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
