// iOS gives each Home Screen installation its own website storage. Regular
// browser tabs and desktop PWAs can share storage across apps on this origin.
const preferenceKey = "learning.home-icon.start";
const subjectPaths = {
  russian: "/utilities/russian/",
  multiplication: "/utilities/multiplication/",
} as const;
export type IconSubject = keyof typeof subjectPaths;

export function isIconSubject(id: string | null): id is IconSubject {
  return id === "russian" || id === "multiplication";
}

export function homeIconSubject(): IconSubject | null {
  if (navigator.standalone !== true) return null;
  try {
    const id = localStorage.getItem(preferenceKey);
    return isIconSubject(id) ? id : null;
  } catch {
    return null;
  }
}

export function setHomeIconSubject(id: IconSubject | null) {
  if (navigator.standalone !== true) return;
  if (id === null) localStorage.removeItem(preferenceKey);
  else localStorage.setItem(preferenceKey, id);
}

export function otherTrainerUrl(id: IconSubject) {
  return subjectPaths[id] + (navigator.standalone === true ? "#from-english-icon" : "");
}

export function homeIconDestination(location: Location): string | null {
  const { pathname, hash } = location;
  if (!["/utilities/", "/utilities", "/utilities/index.html"].includes(pathname)) return null;
  if (hash && hash !== "#/" && hash !== "#study") return null;
  const id = homeIconSubject();
  return id ? subjectPaths[id] : null;
}

export function currentTrainerId(): IconSubject | "english" {
  return subjectAtEntry(globalThis.location?.pathname ?? "") ?? "english";
}

// A subject URL takes priority even if an older root worker served the English shell.
export function subjectAtEntry(path: string): IconSubject | undefined {
  return (Object.keys(subjectPaths) as IconSubject[]).find((id) => {
    const base = subjectPaths[id];
    return path === base || path === base.slice(0, -1) || path === base + "index.html";
  });
}

export async function recoverSubjectEntry(id: IconSubject) {
  const base = subjectPaths[id];
  const workerUrl = new URL(base + "sw.js", window.location.origin).href;
  if (window.location.pathname === base + "index.html" && navigator.serviceWorker.controller?.scriptURL === workerUrl) {
    throw new Error("The subject worker returned an incorrect entry");
  }

  // Bound registration as well as activation, before replacing the document.
  let timer: number | undefined;
  let removeListener: (() => void) | undefined;
  let expired = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      expired = true;
      reject(new Error("Timed out opening the subject"));
    }, 20_000);
  });
  async function activate() {
    const registration = await navigator.serviceWorker.register(workerUrl, { scope: base });
    if (expired || registration.active) return;
    const worker = registration.installing ?? registration.waiting;
    if (!worker) throw new Error("Missing subject service worker");
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (worker.state === "activated") resolve();
        else if (worker.state === "redundant") reject(new Error("Subject service worker did not activate"));
      };
      worker.addEventListener("statechange", check);
      removeListener = () => worker.removeEventListener("statechange", check);
      check();
    });
  }
  try {
    await Promise.race([activate(), timeout]);
    // The exact HTML file is in this worker's precache, including offline.
    window.location.replace(base + "index.html" + window.location.search + window.location.hash);
  } finally {
    window.clearTimeout(timer);
    removeListener?.();
  }
}
