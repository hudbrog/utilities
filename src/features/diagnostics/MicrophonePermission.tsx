import { useEffect, useState } from "react";

const labels = {
  granted: "Доступ разрешён", denied: "Доступ запрещён", prompt: "Требуется разрешение",
  unknown: "Браузер не сообщает статус разрешения",
};

export function MicrophonePermission() {
  const [permission, setPermission] = useState<PermissionState | "unknown">("unknown");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let closed = false;
    let status: PermissionStatus | undefined;
    const update = () => { if (!closed && status) setPermission(status.state); };
    void navigator.permissions?.query?.({ name: "microphone" as PermissionName }).then((value) => {
      if (closed) return;
      status = value;
      update();
      status.addEventListener("change", update);
    }).catch(() => {});
    return () => { closed = true; status?.removeEventListener("change", update); };
  }, []);

  async function check() {
    setBusy(true);
    setResult("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setResult("Микрофон работает.");
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError") setResult("Доступ к микрофону запрещён. Проверьте разрешение в настройках устройства.");
      else if (name === "NotFoundError") setResult("Микрофон не найден.");
      else setResult("Не удалось открыть микрофон.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel">
    <h2>Разрешение на микрофон</h2>
    <p>{labels[permission]}</p>
    {typeof navigator.mediaDevices?.getUserMedia === "function"
      ? <button className="button button--secondary" disabled={busy} onClick={() => void check()}>
          {busy ? "Ожидаем доступ…" : "Проверить микрофон"}
        </button>
      : <p>Проверка микрофона недоступна в этом браузере.</p>}
    {result && <p role="status">{result}</p>}
  </section>;
}
