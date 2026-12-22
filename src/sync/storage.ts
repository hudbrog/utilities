import type { Table } from "dexie";
import type { Published } from "./protocol";

export type Binding = {
  id: "device"; origin: string; token: string; mode: "report" | "managed";
  serial: number; applied: number; pending?: Published; problem?: string; last?: number;
  digest?: string; managedOverrides?: string[];
};
export type SyncTables = {
  sync: Table<Binding, string>;
  queue: Table<{ id: string }, string>;
};
export const stores = { sync: "id", queue: "id" };
export async function enqueue(db: SyncTables, id: string) {
  if (await db.sync.get("device")) await db.queue.put({ id });
}
export async function disconnect(db: SyncTables) {
  await db.sync.clear();
  await db.queue.clear();
}
declare const __APP_VERSION__: string;
export const build = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
