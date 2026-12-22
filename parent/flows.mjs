// Production bundle smoke test. Real HTTP + SQLite, simulated browser, storage and network loss.
import { JSDOM } from "jsdom";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const compose = process.argv.includes("--compose");
const password = compose ? process.env.PARENT_PASSWORD : randomUUID();
if (!password) throw Error("Set PARENT_PASSWORD for the test instance");
const origin = compose ? "http://127.0.0.1:8787" : "http://127.0.0.1:19878";
const cwd = new URL(".",import.meta.url);
const tmp = mkdtempSync(join(tmpdir(),"learning-parent-"));
const binary = join(tmp,process.platform === "win32" ? "parent.exe" : "parent");
let server;
const windows = [];
const errors = [];
async function load(path, indexedDB = new IDBFactory()) {
  const url = origin + path;
  const html = await (await fetch(url)).text();
  const { window: w } = new JSDOM(html,{ url, runScripts: "outside-only", pretendToBeVisual: true });
  windows.push(w);
  w.addEventListener("error", e => errors.push(e.message));
  Object.assign(w, { indexedDB, IDBKeyRange, structuredClone, TextEncoder, TextDecoder, Response, Request, Headers });
  Object.defineProperty(w,"crypto",{ value: crypto });
  let cookie = "";
  w.fetch = async (path,opts = {}) => {
    if (w.offline) throw TypeError("offline");
    const headers = new Headers(opts.headers);
    headers.set("Origin",origin);
    if (cookie && opts.credentials !== "omit") headers.set("Cookie",cookie);
    const res = await fetch(new URL(String(path),url),{...opts,headers,signal:undefined});
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return res;
  };
  const script = await fetch(w.document.querySelector("script[type=module]").src);
  w.eval(await script.text());
  return w;
}
async function until(w,get) {
  for (let i=0;i<130;i++) {
    const val = get(); if (val) return val;
    await sleep(30);
  }
  throw Error(w.location.href+" "+get+" "+w.document.body.textContent.slice(0,550));
}
const text = (w,s) => until(w,() => w.document.body.textContent.includes(s));
const find = (w,s) => until(w,() => w.document.querySelector(s));
async function click(w,label) {
  const button = await until(w,() => [...w.document.querySelectorAll("button")].find(b => b.textContent.trim().replace(" →","")===label && !b.disabled));
  button.click();
  await sleep(35);
}
async function fill(w,selector,value) {
  const el = await find(w,selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
  el.dispatchEvent(new w.Event(el.tagName === "SELECT" ? "change" : "input",{bubbles:true}));
  await sleep(30);
}
try {
  if (!compose) {
    execFileSync("go",["build","-o",binary,"."],{cwd,stdio:"inherit"});
    server = spawn(binary,[],{cwd,stdio:"inherit",env:{
      ...process.env, PUBLIC_ORIGIN:origin, HOST:"127.0.0.1", PORT:"19878",
      APP_ORIGIN:"", PARENT_PASSWORD:password, DATABASE:join(tmp,"test.sqlite"),
    }});
    await once(server,"spawn");
  }
  for (let i=0; i<100; i++) {
    if (server && server.exitCode !== null) throw Error("The Go server exited before the test");
    try {
      const response = await fetch(origin);
      assert.equal(response.status,200);
      await response.text();
      break;
    } catch (e) {
      if (i===99) throw e;
      await sleep(50);
    }
  }
  const admin = await load("/");
  await fill(admin,"[name=password]",password);
  await click(admin,"Войти");
  await find(admin,".cards");
  const api = async (route,data) => {
    const res = await admin.fetch("/api/"+route,{method:"POST",headers:{"Content-Type":"application/json","X-Parent":"1"},body:JSON.stringify(data)});
    assert.ok(res.ok,route+" "+res.status); return res.json();
  };
  const report = async subject => (await api("reports",{})).find(r => r.subject===subject);
  async function pair(subject) {
    const w = await load(subject==="english" ? "/utilities/#parent/settings" : "/utilities/"+subject+"/");
    if (subject!=="english") await click(w,"Для взрослого");
    await click(admin,"Устройства");
    await fill(admin,'[aria-label="Предмет"]',subject);
    await fill(admin,'[aria-label="Режим"]',"managed");
    await click(admin,"Получить код");
    const code = (await find(admin,"output")).textContent;
    await fill(w,'select:has(option[value=managed])',"managed");
    await fill(w,'input[autocomplete=off]',code);
    await click(w,"Подключить");
    await text(w,"версия 1");
    await click(w,"Синхронизировать");
    assert.ok((await report(subject)).snapshot.items.length);
    console.log("Paired",subject);
    return w;
  }

  const math = await pair("multiplication");
  await click(admin,"Обновить"); await click(admin,"План");
  const block = [...admin.document.querySelectorAll(".check")].find(l => l.textContent.includes("На 6 ·"));
  block.querySelector("input").click();
  await fill(admin,'input[min="1"]',"1");
  await click(admin,"Опубликовать план"); await text(admin,"План 2");
  await click(math,"Синхронизировать"); await text(math,"версия 2");
  await click(math,"Вернуться к занятиям"); await click(math,"Начать занятие");
  const q = (await find(math,".formula")).textContent;
  const product = q.includes("×") ? String(6*Number(q.split(" × ")[1])) : "6 × "+Number(q)/6;
  math.offline = true;
  await click(math,product);
  await text(math,"Готово!");
  await click(math,"К началу"); await click(math,"Для взрослого"); await click(math,"Синхронизировать");
  await text(math,"к отправке 1");
  const storage = math.indexedDB; math.close();
  const fresh = await load("/utilities/multiplication/",storage);
  await click(fresh,"Для взрослого"); await click(fresh,"Синхронизировать"); await text(fresh,"к отправке 0");
  const m = await report("multiplication");
  assert.equal(m.events.length,1); assert.equal(m.events[0].picked,product);
  console.log("Answer survived network loss and restart");

  const ru = await pair("russian");
  await click(ru,"Вернуться к занятиям"); await click(ru,"Начать занятие");
  (await find(ru,".choices button")).click();
  await sleep(850);
  await click(ru,"К началу"); await click(ru,"Для взрослого"); await click(ru,"Синхронизировать");
  const r = await report("russian");
  assert.equal(r.events.length,1);
  await api("publish",{subject:"russian",base:1,plan:{...r.current.plan,groups:["2"]}});
  await click(ru,"Синхронизировать"); await text(ru,"Загружена версия 2");
  assert.equal((await report("russian")).applied,1);
  console.log("Deferred plan for active session");

  const en = await pair("english");
  await click(admin,"Обновить");await click(admin,"План");
  await fill(admin,'[aria-label="Блок для проверки"]',"unit-1");
  await click(admin,"Одобрить выбранные и добавить блок");
  await click(admin,"Опубликовать план"); await text(admin,"План 2");
  await click(en,"Синхронизировать"); await text(en,"версия 2");
  await click(en,"Вернуться к занятиям"); await find(en,".choice");
  const first = await find(en,".choice");
  await sleep(550); // The learner protects a fresh question from double taps.
  const picked = first.textContent;
  first.click();
  await until(en,() => en.document.querySelector(".reveal"));
  await sleep(1700);
  const english = await report("english");
  assert.equal(english.events[0]?.picked,picked);
  assert.equal(english.events[0]?.kind,"new");
  console.log("Approved English unit, opened study and recorded a choice");
  for (const label of ["Обзор","Занятия","Нужно внимание","План","Устройства"]) await click(admin,label);
  assert.deepEqual(errors,[]);
} finally {
  for (const w of windows) w.close();
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server,"exit");
    server.kill();
    await exited;
  }
  rmSync(tmp,{recursive:true,force:true});
}
