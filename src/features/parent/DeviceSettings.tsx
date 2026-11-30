import { useState } from "react";
import type { PwaState, PwaUpdateCheckResult } from "../../pwaUpdate";

const messages: Record<PwaUpdateCheckResult, string> = {
  available: "Доступна новая версия.",
  current: "Установлена актуальная версия.",
  downloading: "Обновление загружается.",
  timeout: "Проверка заняла слишком много времени. Попробуйте ещё раз.",
  offline: "Для проверки обновлений нужна сеть.",
  unsupported: "Этот браузер не поддерживает Service Worker.",
  unregistered: "Приложение ещё не готово к обновлению. Повторите проверку через несколько секунд.",
};

export type UpdateControls = {
  pwa: PwaState;
  checkForUpdate: () => Promise<PwaUpdateCheckResult>;
  applyUpdate: ((reloadPage?: boolean) => Promise<void>) | null;
};

export function DeviceSettings({ pwa, checkForUpdate, applyUpdate, openDiagnostics }: UpdateControls & {
  openDiagnostics?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PwaUpdateCheckResult>();
  const [error, setError] = useState("");
  const available = pwa.needRefresh || result === "available";

  async function update() {
    setBusy(true);
    setError("");
    try {
      if (available && applyUpdate) {
        await applyUpdate(true);
        setResult(undefined);
      } else setResult(await checkForUpdate());
    } catch (cause) {
      setResult(undefined);
      setError("Не удалось выполнить обновление. " + (cause instanceof Error ? cause.message : String(cause)));
    } finally { setBusy(false); }
  }

  return <section className="parent-panel">
    <h2>Обновления</h2>
    <p className="parent-muted">Текущая версия: v{__APP_VERSION__}</p>
    <p className="parent-muted">{pwa.offlineReady ? "Готово без интернета" : "Подготовка к работе без интернета"}</p>
    <p aria-live="polite">{error || (available ? messages.available : busy ? "Проверяем опубликованную версию…" : result ? messages[result] : pwa.error)}</p>
    <button className="button button--secondary" disabled={busy || (available && !applyUpdate)} onClick={() => void update()}>
      {available ? "Установить обновление" : busy ? "Проверяем…" : "Проверить обновления"}
    </button>
    {openDiagnostics && <button className="text-button diagnostics-link" onClick={openDiagnostics}>Диагностика устройства</button>}
  </section>;
}

declare const __APP_VERSION__: string;
