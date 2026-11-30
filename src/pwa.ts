import { useEffect, useRef, useState } from "react";
import { checkForPwaUpdate, type PwaState } from "./pwaUpdate";

const noAssets: readonly string[] = [];

export function usePwa(offlineAssets: readonly string[] = noAssets) {
  const [pwa, setPwa] = useState<PwaState>({ offlineReady: false, needRefresh: false });
  const current = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const scope = new URL(import.meta.env.BASE_URL, location.origin);
    const events = new AbortController();
    const { signal } = events;
    let retryTimer: number | undefined;
    let delay = 2_000;
    let registering = false;

    function retryLater() {
      if (signal.aborted || retryTimer !== undefined || !navigator.onLine) return;
      retryTimer = window.setTimeout(register, delay);
      delay = Math.min(delay * 2, 60_000);
    }

    async function refresh(registration: ServiceWorkerRegistration) {
      const active = registration.active?.state === "activated";
      let offlineReady = false;
      if (active) {
        try {
          const cached = await Promise.all(offlineAssets.map((url) => caches.match(url)));
          offlineReady = cached.every(Boolean);
        } catch { /* The browser may disable Cache Storage. */ }
      }
      if (!signal.aborted) setPwa({ offlineReady, needRefresh: Boolean(registration.waiting && registration.active) });
    }

    async function register() {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
      if (signal.aborted || registering) return;
      registering = true;
      try {
        const registration = await navigator.serviceWorker.register(new URL("sw.js", scope), { scope: scope.href });
        if (signal.aborted) return;
        if (current.current !== registration) {
          current.current = registration;
          const watch = (worker: ServiceWorker | null) => {
            worker?.addEventListener("statechange", () => {
              void refresh(registration);
              if (worker.state === "redundant" && !registration.active) retryLater();
            }, { signal });
          };
          registration.addEventListener("updatefound", () => watch(registration.installing), { signal });
          watch(registration.installing ?? registration.waiting ?? registration.active);
        }
        await refresh(registration);
        if (!registration.active && !registration.installing && !registration.waiting) {
          await registration.update();
          retryLater();
        }
      } catch (cause) {
        if (!signal.aborted) setPwa((state) => ({ ...state, error: String(cause) }));
        retryLater();
      } finally {
        registering = false;
      }
    }

    void register();
    window.addEventListener("online", register, { signal });
    return () => {
      events.abort();
      window.clearTimeout(retryTimer);
      current.current = null;
    };
  }, [offlineAssets]);

  async function applyUpdate() {
    const worker = current.current?.waiting;
    if (!worker) throw new Error("Обновление уже сменилось. Откройте приложение ещё раз.");
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: string) => {
        clearTimeout(timer);
        worker.removeEventListener("statechange", changed);
        if (error) reject(new Error(error));
        else resolve();
      };
      const changed = () => {
        if (worker.state === "activated") finish();
        else if (worker.state === "redundant") finish("Не удалось установить обновление.");
      };
      const timer = window.setTimeout(() => finish("Установка заняла слишком много времени. Повторите проверку."), 20_000);
      worker.addEventListener("statechange", changed);
      try { worker.postMessage({ type: "SKIP_WAITING" }); }
      catch { finish("Не удалось запустить обновление."); }
    });
    window.location.reload();
  }

  return { pwa, checkForUpdate: checkForPwaUpdate, applyUpdate };
}
