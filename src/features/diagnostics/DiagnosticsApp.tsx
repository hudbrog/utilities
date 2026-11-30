import { useEffect, useMemo, useState } from "react";
import { GateChecklist } from "./GateChecklist";
import {
  SpeechTestCard,
  type SpeechDiagnostic,
} from "./SpeechTestCard";
import {
  readGateResults,
  readProbeSummary,
  savePersistenceProbe,
  type GateResult,
  type PersistenceProbe,
} from "../../infrastructure/db/stage0Db";
import {
  getRecognitionConstructor,
  hasLocalRecognitionApi,
} from "../../infrastructure/speech/recognition";
import { downloadJson } from "../parent/BackupPanel";
import { MicrophonePermission } from "./MicrophonePermission";
import { cancelSpeech, getSpeechPlaybackDiagnostics } from "../../infrastructure/speech/synthesis";
import { DeviceSettings, type UpdateControls } from "../parent/DeviceSettings";

type ProbeSummary = { count: number; last?: PersistenceProbe };

function formatTime(timestamp?: number) {
  if (!timestamp) return "нет меток";
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "medium" }).format(timestamp);
}

export function DiagnosticsApp({
  closeDiagnostics,
  tools,
  subject,
  title,
}: {
  closeDiagnostics: () => void;
  tools: UpdateControls;
  subject: string;
  title: string;
}) {
  const { pwa } = tools;
  const [online, setOnline] = useState(navigator.onLine);
  const [probe, setProbe] = useState<ProbeSummary>({ count: 0 });
  const [gateResults, setGateResults] = useState<GateResult[]>([]);
  const [speechDiagnostics, setSpeechDiagnostics] = useState<SpeechDiagnostic[]>([]);
  const [ttsLog, setTtsLog] = useState(() => getSpeechPlaybackDiagnostics());
  const [storagePersistent, setStoragePersistent] = useState<boolean | null>(null);
  const [storageMessage, setStorageMessage] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);

  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  const capabilities = useMemo(
    () => [
      { label: "HTTPS / secure context", value: window.isSecureContext },
      { label: "Запуск с домашнего экрана", value: standalone },
      { label: "Service Worker", value: "serviceWorker" in navigator },
      { label: "IndexedDB", value: "indexedDB" in window },
      { label: "SpeechRecognition", value: Boolean(getRecognitionConstructor()) },
      { label: "Локальные языковые пакеты", value: hasLocalRecognitionApi() },
      { label: "SpeechSynthesis", value: "speechSynthesis" in window },
    ],
    [standalone],
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    void Promise.all([readProbeSummary(), readGateResults()])
      .then(([summary, results]) => {
        setProbe(summary);
        setGateResults(results);
      })
      .catch((error: unknown) => setDbError(error instanceof Error ? error.message : String(error)));

    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(setStoragePersistent).catch(() => setStoragePersistent(null));
    }

    return () => {
      cancelSpeech();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const addProbe = async () => {
    try {
      setProbe(await savePersistenceProbe());
      setDbError(null);
    } catch (error) {
      setDbError(error instanceof Error ? error.message : String(error));
    }
  };

  const requestPersistence = async () => {
    if (!navigator.storage?.persist) {
      setStorageMessage("Этот браузер не предоставляет StorageManager.persist().");
      return;
    }
    try {
      const result = await navigator.storage.persist();
      setStoragePersistent(result);
      setStorageMessage(result ? "Постоянное хранение разрешено." : "Браузер не дал гарантию постоянного хранения.");
    } catch (error) {
      setStorageMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const updateGate = (result: GateResult) => {
    setGateResults((current) => [...current.filter((item) => item.id !== result.id), result]);
  };

  const addSpeechDiagnostic = (diagnostic: SpeechDiagnostic) => {
    setSpeechDiagnostics((current) => [...current, diagnostic]);
  };

  const exportReport = () => {
    const report = {
      format: subject === "english" ? "english-srs-stage0-diagnostic" : subject + "-diagnostic",
      subject,
      exportedAt: new Date().toISOString(),
      appVersion: __APP_VERSION__,
      location: window.location.href,
      userAgent: navigator.userAgent,
      online,
      standalone,
      capabilities,
      pwa,
      storagePersistent,
      persistenceProbe: probe,
      gateResults,
      speechDiagnostics,
      ttsPlaybackDiagnostics: getSpeechPlaybackDiagnostics(),
    };
    downloadJson(report, `${subject}-srs-stage0-${new Date().toISOString().slice(0, 10)}.json`);
  };

  return (
    <main>
      <header className="hero">
        <div className="hero__mark" aria-hidden="true">···</div>
        <div>
          <p className="eyebrow">{title}</p>
          <h1>Диагностика устройства</h1>
        </div>
      </header>

      <button className="button button--secondary" onClick={closeDiagnostics} type="button">← Для взрослого</button>

      <section className="status-strip" aria-label="Текущий статус">
        <div>
          <span className={`status-dot ${online ? "status-dot--online" : "status-dot--offline"}`} />
          {online ? "Сеть доступна" : "Авиарежим / без сети"}
        </div>
        <div>
          <span className={`status-dot ${pwa.offlineReady ? "status-dot--online" : ""}`} />
          {pwa.offlineReady ? "Готово без интернета" : "Подготовка к работе без интернета"}
        </div>
      </section>

      {pwa.needRefresh && <DeviceSettings {...tools} />}
      {pwa.error && <aside className="notice notice--error">Service Worker: {pwa.error}</aside>}

      <section className="panel" aria-labelledby="capability-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Автопроверка</p>
            <h2 id="capability-heading">Возможности браузера</h2>
          </div>
          <span className="version">v{__APP_VERSION__}</span>
        </div>
        <div className="capability-grid">
          {capabilities.map((capability) => (
            <div className="capability" key={capability.label}>
              <span aria-hidden="true">{capability.value ? "✓" : "—"}</span>
              <div>
                <strong>{capability.label}</strong>
                <small>{capability.value ? "доступно" : "не обнаружено"}</small>
              </div>
            </div>
          ))}
        </div>
        {!standalone && (
          <p className="install-help">На iPhone откройте страницу в Safari: Поделиться → На экран «Домой».</p>
        )}
      </section>

      <MicrophonePermission />

      <section className="panel" aria-labelledby="speech-heading">
        <div className="section-heading">
          <div>
            <h2 id="speech-heading">Речь</h2>
          </div>
        </div>
        <p className="section-copy">
          Сначала проверьте онлайн, затем включите авиарежим и повторите. Микрофон запускается только явным нажатием.
        </p>
        <div className="speech-grid">
          <SpeechTestCard
            heading="Русский ответ"
            locale="ru-RU"
            onDiagnostic={addSpeechDiagnostic}
            recognitionPrompt="велосипед"
            ttsText="Велосипед"
          />
          <SpeechTestCard
            heading="English answer"
            locale="en-US"
            onDiagnostic={addSpeechDiagnostic}
            recognitionPrompt="daughter"
            ttsText="Daughter"
          />
        </div>
      </section>

      <section className="panel" aria-labelledby="tts-log-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">История воспроизведения</p>
            <h2 id="tts-log-heading">Диагностика TTS</h2>
          </div>
        </div>
        <p className="section-copy">Сохраняются последние 40 попыток: запуск, завершение, ошибка и таймаут. Текст слов не сохраняется. История также включается в JSON-отчёт.</p>
        <button className="button button--secondary" type="button"
          onClick={() => setTtsLog(getSpeechPlaybackDiagnostics())}>
          Обновить историю
        </button>
        <pre className="speech-result" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "16rem", overflowY: "auto" }}>
          {JSON.stringify(ttsLog.slice(-15), null, 2)}
        </pre>
      </section>

      <section className="panel" aria-labelledby="persistence-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Локальные данные</p>
            <h2 id="persistence-heading">IndexedDB и хранилище</h2>
          </div>
          <span className="count-badge">{probe.count}</span>
        </div>
        <p className="section-copy">
          Создайте метку, полностью закройте приложение и проверьте, что время и счётчик остались. Позже повторите
          после перезагрузки устройства и новой версии приложения.
        </p>
        <div className="probe-card">
          <div>
            <span>Последняя метка</span>
            <strong>{formatTime(probe.last?.createdAt)}</strong>
            {probe.last && <small>Создана в {probe.last.appVersion}</small>}
          </div>
          <button className="button button--primary" onClick={() => void addProbe()} type="button">Сохранить метку</button>
        </div>
        {dbError && <p className="error-text">IndexedDB: {dbError}</p>}
        <div className="storage-row">
          <span>
            Постоянное хранение: {storagePersistent === null ? "неизвестно" : storagePersistent ? "да" : "не гарантировано"}
          </span>
          <button className="text-button" onClick={() => void requestPersistence()} type="button">Запросить</button>
        </div>
        {storageMessage && <p className="hint">{storageMessage}</p>}
      </section>

      <GateChecklist initialResults={gateResults} onChange={updateGate} onError={setDbError} />

      <section className="panel panel--actions" aria-label="Диагностический отчёт">
        <div>
          <h2>Отчёт</h2>
          <p className="section-copy">Скачайте JSON после проверки — в нём нет аудио, только результаты и расшифровки.</p>
        </div>
        <button className="button button--secondary" onClick={exportReport} type="button">Скачать отчёт</button>
      </section>

      {subject === "english" && <footer>
        <a href={`${import.meta.env.BASE_URL}legacy/math-trainer.html`}>Старый математический тренажёр</a>
      </footer>}
    </main>
  );
}


declare const __APP_VERSION__: string;
