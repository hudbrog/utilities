import Dexie, { liveQuery } from "dexie";
import { receiptSchema, validatePlan, type Answer, type Plan, type Snapshot, type Subject } from "./protocol";
import { disconnect, type Binding, type SyncTables } from "./storage";

export type Adapter = {
  db: Dexie & SyncTables;
  subject: Subject;
  prepare?(): Promise<void>;
  history(ids: string[]): Promise<Answer[]>;
  active(): Promise<string | undefined>;
  snapshot(): Promise<Snapshot>;
  apply(plan: Plan): Promise<unknown>;
  clearSelection(): Promise<unknown>;
};

export function serverOrigin() {
  return location.hostname === "hudbrog.github.io" || import.meta.env.VITE_PARENT_ORIGIN
    ? (import.meta.env.VITE_PARENT_ORIGIN || "https://learning.home.arpa") : location.origin;
}
async function post(origin: string, route: string, packet: unknown, token?: string) {
  if (origin !== serverOrigin()) throw Error("Адрес сервера изменился. Подключитесь заново.");
  const response = await fetch(origin + "/api/" + route, {
    method: "POST", cache: "no-store", credentials: "omit", redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(packet),
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || "Сервер не принял данные.");
  return value;
}

export async function pair(a: Adapter, code: string, mode: Binding["mode"]) {
  const { db, subject } = a;
  const origin = serverOrigin();
  const { token } = await post(origin, "pair", { subject, code: code.trim().toUpperCase(), mode });
  if (typeof token !== "string" || token.length !== 64) throw Error("Неверный ответ сервера");
  await db.transaction("rw", db.tables, async () => {
    await disconnect(db);
    const ids = await db.table("attempts").toCollection().primaryKeys();
    await db.queue.bulkPut(ids.map(id => ({ id: String(id) })));
    await db.sync.put({ id: "device", origin, token, mode, serial: 0, applied: 0 });
  });
}

// Run again even without connectivity when a resumed lesson finishes.
export async function applyPending(a: Adapter): Promise<boolean> {
  const { db, subject } = a;
  const device = await db.sync.get("device");
  if (!device?.pending || device.mode !== "managed") return false;
  try {
    await a.prepare?.();
    return await db.transaction("rw", db.tables, async () => {
      const link = await db.sync.get("device");
      if (!link?.pending || link.token !== device.token || await a.active()) return false;
      const { plan, revision } = link.pending;
      validatePlan(subject,plan,await a.snapshot());
      await a.apply(plan);
      await db.sync.update("device", { applied: revision, pending: undefined, problem: undefined });
      return true;
    });
  } catch (error) {
    await db.transaction("rw",db.sync,async () => {
      const link = await db.sync.get("device");
      if (link?.token === device.token && link?.pending?.revision === device.pending?.revision) {
        await db.sync.update("device", { problem: error instanceof Error ? error.message : "Ошибка плана" });
      }
    });
    return false;
  }
}

async function exchange(a: Adapter) {
  const { db, subject } = a;
  if (!await db.sync.get("device")) return;
  await a.prepare?.();
  // Build the packet in a single consistent read. Network I/O stays outside IndexedDB transactions.
  const batch = await db.transaction("rw", db.tables, async () => {
    const device = await db.sync.get("device");
    if (!device) return;
    const serial = device.serial + 1;
    await db.sync.update("device", { serial });
    const ids = await db.queue.limit(200).primaryKeys();
    const events = await a.history(ids);
    const remaining = await db.queue.count() - ids.length;
    const snapshot = await a.snapshot();
    return { device, ids, serial, events, remaining, snapshot };
  });
  if (!batch) return;
  const { device, ids, serial, events, remaining, snapshot } = batch;
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(JSON.stringify(snapshot))))).join("-");
  const response = receiptSchema.parse(await post(device.origin, "sync", {
    subject, serial, applied: device.applied, downloaded: device.pending?.revision ?? device.applied,
    problem: device.problem, remaining, events, snapshot: digest === device.digest ? undefined : snapshot,
  }, device.token));
  if (response.serial !== serial) throw Error("Не удалось подтвердить отправку");
  return db.transaction("rw", [db.sync, db.queue], async () => {
    const current = await db.sync.get("device");
    if (current?.token !== device.token || current.serial !== serial) return;
    await db.queue.bulkDelete(ids);
    const update = response.update;
    const received = current.mode === "managed" && update && update.revision > (current.pending?.revision ?? current.applied);
    if (received) {
      current.pending = update;
      delete current.problem;
    }
    await db.sync.put({ ...current, last: Date.now(), digest });
    return { remaining, received };
  });
}

export function createSync(a: Adapter) {
  const { db } = a;
  let running: Promise<void> | undefined;
  async function flush() {
    await applyPending(a);
    for (;;) {
      const batch = await exchange(a);
      if (!batch) break;
      if (batch.received) {
        await applyPending(a);
        // Acknowledge download even when application is deferred.
        await exchange(a);
      }
      if (!batch.remaining) break;
    }
  }
  function sync() {
    return running ??= flush().finally(() => { running = undefined; });
  }
  function watch() {
    let timer: number, cancelled = false, retry = 15000, lastKey = "";
    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (!cancelled) timer = window.setTimeout(run,ms);
    };
    async function run() {
      if (document.hidden) return;
      try {
        await sync();
        retry = 15000;
        schedule(60000);
      } catch {
        schedule(retry);
        retry = Math.min(300000,retry * 2);
      }
    }
    const wake = () => schedule(100);
    const subscription = liveQuery(async () => {
      if (!await db.sync.count()) return "";
      return JSON.stringify([await db.queue.count(),await a.active()]);
    }).subscribe({
      next: key => {
        if (key === lastKey) return;
        if (key) schedule(!lastKey ? 100 : 1200);
        else clearTimeout(timer);
        lastKey = key;
      },
      error: () => schedule(15000),
    });
    window.addEventListener("online",wake);
    document.addEventListener("visibilitychange",wake);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      subscription.unsubscribe();
      window.removeEventListener("online",wake);
      document.removeEventListener("visibilitychange",wake);
    };
  }
  return { adapter: a, watch, sync };
}
export type Sync = ReturnType<typeof createSync>;
