// Single household, one independent writer per subject. No network calls or telemetry.
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { modeSchema, subjectSchema, subjects, uploadSchema, planSchema, validatePlan } from "../src/sync/protocol.ts";

const here = dirname(fileURLToPath(import.meta.url));
const digest = s => createHash("sha256").update(s).digest();
const token = () => randomBytes(32).toString("hex");
const minutes = 60000;
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function check(condition, status = 403, message = "Доступ запрещён") {
  if (!condition) throw new RequestError(status, message);
}
async function body(req) {
  check(req.headers["content-type"]?.split(";")[0] === "application/json", 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 8 * 1024 * 1024, 413, "Слишком много данных");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new RequestError(400, "Неверный JSON"); }
}
function json(res, result, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(result));
}

function open(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS devices(
      subject TEXT PRIMARY KEY, secret BLOB, mode TEXT, serial INTEGER DEFAULT 0,
      last INTEGER, snapshot TEXT, applied INTEGER DEFAULT 0, downloaded INTEGER DEFAULT 0,
      remaining INTEGER DEFAULT 0, problem TEXT
    );
    CREATE TABLE IF NOT EXISTS answers(
      subject TEXT, id TEXT, at INTEGER, event TEXT, PRIMARY KEY(subject,id)
    );
    CREATE INDEX IF NOT EXISTS answers_time ON answers(subject, at DESC);
    CREATE TABLE IF NOT EXISTS plans(
      subject TEXT, revision INTEGER, plan TEXT, PRIMARY KEY(subject,revision)
    );
  `);
  return db;
}
function atomic(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
const pairing = z.object({ subject: subjectSchema, code: z.string().max(32), mode: modeSchema });
const publication = z.object({ subject: subjectSchema, base: z.int().nonnegative(), plan: planSchema });

export function createParentServer({ database, password, appOrigin, publicOrigin, now = Date.now }) {
  check(typeof password === "string" && password.length >= 20, 500, "Set PARENT_PASSWORD (20+ characters)");
  const origin = new URL(publicOrigin);
  check(publicOrigin === origin.origin && (origin.protocol === "https:" ||
    ["127.0.0.1","localhost"].includes(origin.hostname)), 500, "Use a trusted HTTPS PUBLIC_ORIGIN");
  const db = open(database);
  const sessions = new Map();
  const codes = new Map();
  let failed = 0, until = 0;
  const getDevice = s => db.prepare("SELECT * FROM devices WHERE subject=?").get(s);
  const plans = s => db.prepare("SELECT revision,plan FROM plans WHERE subject=? ORDER BY revision DESC LIMIT 2")
    .all(s).map(row => ({ revision: row.revision, plan: JSON.parse(row.plan) }));
  const insert = db.prepare("INSERT OR IGNORE INTO answers VALUES (?,?,?,?)");
  const savePlan = db.prepare("INSERT INTO plans VALUES (?,?,?)");
  function throttle() {
    if (now() >= until) { failed = 0; until = now() + minutes; }
    check(++failed <= 20, 429, "Слишком много попыток. Подождите минуту.");
  }
  function pair(data) {
    throttle();
    const { subject, code, mode } = pairing.parse(data);
    const entry = codes.get(subject);
    check(entry && entry.until > now() && entry.mode === mode && timingSafeEqual(entry.hash, digest(code)), 401,
      "Проверьте предмет, режим и срок действия кода.");
    const secret = token();
    db.prepare(`INSERT INTO devices(subject,secret,mode) VALUES(?,?,?)
      ON CONFLICT(subject) DO UPDATE SET secret=excluded.secret,mode=excluded.mode,serial=0,
        downloaded=0,applied=0,problem=NULL,remaining=0,last=NULL,snapshot=NULL`).run(subject,digest(secret),mode);
    codes.delete(subject);
    failed--;
    return { token: secret };
  }

  function sync(data, auth) {
    const subject = subjectSchema.parse(data?.subject);
    const device = getDevice(subject);
    check(device?.secret && auth?.startsWith("Bearer ") &&
      timingSafeEqual(device.secret, digest(auth.slice(7))), 401, "Подключение отозвано.");
    const packet = uploadSchema.parse(data);
    const { serial, applied, downloaded, snapshot, remaining, problem, events } = packet;
    let [current] = plans(subject);
    return atomic(db, () => {
      if (serial > device.serial) {
        check(snapshot || device.snapshot, 409, "Нужен новый снимок");
        if (snapshot && !current && device.mode === "managed") {
          current = { revision: 1, plan: snapshot.plan };
          savePlan.run(subject,1,JSON.stringify(current.plan));
        }
        db.prepare(`UPDATE devices SET serial=?,last=?,snapshot=coalesce(?,snapshot),
          applied=?,downloaded=?,remaining=?,problem=? WHERE subject=?`).run(serial,now(),
          snapshot ? JSON.stringify(snapshot) : null,applied,downloaded,remaining,problem ?? null,subject);
      }
      for (const event of events) insert.run(subject,event.id,event.at,JSON.stringify(event));
      return { serial, update: device.mode === "managed" && current?.revision > applied ? current : undefined };
    });
  }

  function admin(route, data) {
    if (route === "reports") {
      return subjects.map(subject => {
        const row = getDevice(subject);
        if (!row) return { subject, connected: false, events: [] };
        const { secret, snapshot, ...publicFields } = row;
        const [current, previous] = plans(subject);
        const events = db.prepare("SELECT event FROM answers WHERE subject=? ORDER BY at DESC,rowid DESC LIMIT 5000")
          .all(subject).map(r => JSON.parse(r.event));
        return { ...publicFields, connected: !!secret, snapshot: JSON.parse(snapshot), current, previous, events };
      });
    }
    const subject = subjectSchema.parse(data?.subject);
    if (route === "code") {
      const mode = modeSchema.parse(data.mode);
      const code = randomBytes(6).toString("hex").toUpperCase();
      codes.set(subject,{ hash: digest(code), until: now() + 10 * minutes, mode });
      return { code };
    }
    if (route === "revoke") {
      codes.delete(subject);
      db.prepare("UPDATE devices SET secret=NULL WHERE subject=?").run(subject);
      return {};
    }
    if (route === "publish") {
      const { plan, base } = publication.parse(data);
      const device = getDevice(subject);
      check(device?.secret && device.mode === "managed" && device.snapshot,409,"Дождитесь подключения устройства.");
      check(plans(subject)[0]?.revision === base,409,"План уже изменён. Обновите страницу и сравните изменения.");
      try { validatePlan(subject,plan,JSON.parse(device.snapshot)); }
      catch (e) { throw new RequestError(422,e.message); }
      savePlan.run(subject,base+1,JSON.stringify(plan));
      return { revision: base+1 };
    }
    throw new RequestError(404, "Нет такого действия");
  }

  const server = createServer({ requestTimeout: 15000 }, async (req,res) => {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Frame-Options","DENY");
    try {
      const pathname = new URL(req.url,origin).pathname;
      if (!pathname.startsWith("/api/")) {
        check(req.method === "GET" || req.method === "HEAD",405);
        return await serve(pathname,res);
      }
      const route = pathname.slice(5);
      const from = req.headers.origin;
      if (route === "pair" || route === "sync") {
        if (from && from !== publicOrigin) {
          check(appOrigin && from === appOrigin);
          res.setHeader("Access-Control-Allow-Origin",appOrigin);
          res.setHeader("Vary","Origin");
          res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
          res.setHeader("Access-Control-Allow-Methods","POST");
        }
        if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
        check(req.method === "POST",405);
        const data = await body(req);
        return json(res, route === "pair" ? pair(data) : sync(data,req.headers.authorization));
      }
      check(from === publicOrigin && req.method === "POST" && req.headers["x-parent"] === "1");
      const data = await body(req);
      const sid = req.headers.cookie?.match(/(?:^|; *)parent=([a-f0-9]{64})(?:;|$)/)?.[1];
      const cookie = "; Path=/api/; HttpOnly; SameSite=Strict" + (origin.protocol === "https:" ? "; Secure" : "");
      for (const [key,expires] of sessions) if (expires <= now()) sessions.delete(key);
      if (route === "login") {
        throttle();
        check(typeof data?.password === "string" && timingSafeEqual(digest(password),digest(data.password)),401,"Неверный пароль.");
        failed--;
        const session = token();
        sessions.set(session,now()+12*60*minutes);
        res.setHeader("Set-Cookie","parent="+session+cookie);
        return json(res,{});
      }
      check(sessions.has(sid),401,"Войдите снова.");
      if (route === "logout") {
        sessions.delete(sid);
        res.setHeader("Set-Cookie","parent=; Max-Age=0"+cookie);
        return json(res,{});
      }
      json(res,admin(route,data));
    } catch (e) {
      if (e instanceof RequestError) json(res,{ error:e.message },e.status);
      else if (e instanceof z.ZodError) json(res,{error:"Проверьте данные: "+e.issues[0].path.join(".")},422);
      else { console.error("Request failed", e.code ?? e.name); json(res,{error:"Ошибка сервера"},500); }
    }
  });
  server.on("close", () => db.close());
  return server;
}

const mime = { ".html":"text/html; charset=utf-8", ".json":"application/json", ".js":"text/javascript",
  ".css":"text/css", ".svg":"image/svg+xml", ".png":"image/png", ".webmanifest":"application/manifest+json" };
async function serve(path,res) {
  const app = path.startsWith("/utilities/");
  const root = resolve(here,app ? "../dist" : "dist");
  const file = resolve(root,decodeURIComponent(path.slice(app ? 11 : 1)) + (path.endsWith("/") ? "index.html" : ""));
  check(file.startsWith(root+sep),404);
  const buf = await readFile(file).catch(() => null);
  check(buf,404,"Файл не найден");
  res.setHeader("Content-Type",mime[extname(file)] ?? "application/octet-stream");
  if (!app) res.setHeader("Content-Security-Policy",
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'");
  res.end(buf);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PARENT_PASSWORD: password, DATABASE: database = "parent.sqlite", PUBLIC_ORIGIN: publicOrigin,
    APP_ORIGIN: appOrigin, HOST: host = "127.0.0.1", PORT: port = "8787" } = process.env;
  createParentServer({ password,database,appOrigin,publicOrigin }).listen(Number(port),host,() =>
    console.log("Parent dashboard ready on",host,port));
}
