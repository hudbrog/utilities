import { useRef, useState, type ReactNode } from "react";

export function downloadJson(data: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupPanel<T extends { exportedAt: string }>({ prefix, read, inspect, restore, children }: {
  prefix: string; read: () => Promise<T>; inspect: (value: unknown) => T;
  restore: (backup: T) => Promise<void>; children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function download() {
    const backup = await read();
    downloadJson(backup, prefix + "-backup-" + backup.exportedAt.slice(0, 10) + ".json");
  }

  async function transfer(file?: File) {
    setBusy(true);
    setMessage("");
    try {
      if (file) {
        const copy = inspect(JSON.parse(await file.text()));
        const date = new Date(copy.exportedAt).toLocaleString("ru-RU");
        if (!window.confirm("Восстановить копию от " + date + "? Текущий прогресс будет заменён. Если подключён сервер, его потребуется подключить заново.")) return;
        await download();
        await restore(copy);
        setMessage("Данные восстановлены.");
      } else {
        await download();
        setMessage("Резервная копия сохранена.");
      }
    } catch (cause) {
      setMessage("Не удалось завершить операцию. " + (cause instanceof Error ? cause.message : String(cause)));
    } finally {
      if (input.current) input.current.value = "";
      setBusy(false);
    }
  }

  return <section className="parent-panel">
    <h2>Резервная копия</h2>
    <p className="parent-muted">Сохраните копию отдельно от приложения, чтобы перенести или восстановить прогресс.</p>
    <div className="backup-actions">
      <button className="button button--primary" disabled={busy} onClick={() => void transfer()}>Скачать копию</button>
      <button className="button button--secondary" disabled={busy} onClick={() => input.current?.click()}>Восстановить</button>
      <input ref={input} hidden type="file" accept="application/json,.json" onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void transfer(file);
      }} />
    </div>
    {message && <p role="status">{message}</p>}
    {children}
  </section>;
}
