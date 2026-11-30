export type PwaState = {
  offlineReady: boolean;
  needRefresh: boolean;
  error?: string;
};

export type PwaUpdateCheckResult =
  | "available" | "current" | "downloading" | "timeout" | "offline" | "unsupported" | "unregistered";

export async function checkForPwaUpdate(): Promise<PwaUpdateCheckResult> {
  if (!("serviceWorker" in navigator)) return "unsupported";
  if (!navigator.onLine) return "offline";
  const scope = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  let registration: ServiceWorkerRegistration | undefined;
  let timedOut = false;
  let timer: number | undefined;

  function pendingUpdate(): "available" | "downloading" | undefined {
    if (registration?.waiting) return "available";
    if (registration?.installing) return "downloading";
  }

  // Bound both native calls. The browser can keep checking or downloading
  // after the parent regains control of the settings screen.
  const deadline = new Promise<PwaUpdateCheckResult>((resolve) => {
    timer = window.setTimeout(() => {
      timedOut = true;
      resolve(pendingUpdate() ?? "timeout");
    }, 20_000);
  });

  async function check(): Promise<PwaUpdateCheckResult> {
    registration = await navigator.serviceWorker.getRegistration(scope);
    if (registration?.scope !== scope) return "unregistered";
    const pending = pendingUpdate();
    if (pending) return pending;
    if (timedOut) return "timeout";
    await registration.update();
    return pendingUpdate() ?? "current";
  }

  try {
    return await Promise.race([check(), deadline]);
  } finally {
    window.clearTimeout(timer);
  }
}
