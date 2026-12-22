import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createParentServer } from "./server.mjs";

const publicOrigin = "https://learning.home.arpa", appOrigin = "https://hudbrog.github.io";
const subject = "russian", mode = "managed";
const plan = { groups:["1"],newPerDay:3,sessionSize:5,include:[],exclude:[],suspend:[] };
const day = "2026-12-22";
const snapshot = {
  plan, build:"test", day, due:1, groups:[{ id:"1", label:"1 класс", items:["дом"] }],
  items:[{id:"дом",label:"дом",memory:[]}],
};
const event = { id:"a",session:"s",item:"дом",at:10,day,correct:false,kind:"review",format:"spelling",picked:"дам" };
const packet = { subject,serial:1,applied:0,downloaded:0,remaining:0,events:[event],snapshot };

async function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(),"learning-"));
  const password = randomUUID();
  let server, base, now = 1000, cookie;
  async function start() {
    server = createParentServer({ password,database:join(folder,"db.sqlite"),publicOrigin,appOrigin,now:()=>now });
    await new Promise(done=>server.listen(0,"127.0.0.1",done));
    base = "http://127.0.0.1:"+server.address().port;
  }
  const stop = () => new Promise(done => server.close(done));
  t.after(async () => { await stop(); rmSync(folder,{recursive:true}); });
  await start();
  async function request(route,data,extra={}) {
    return fetch(base+"/api/"+route,{ method:"POST",headers:{"Content-Type":"application/json",...extra},body:JSON.stringify(data) });
  }
  async function admin(route,data={},status=200) {
    const res = await request(route,data,{Origin:publicOrigin,"X-Parent":"1",Cookie:cookie ?? ""});
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    const body = await res.json();
    assert.equal(res.status,status,JSON.stringify(body.error));
    return body;
  }
  const login = () => admin("login",{password});
  await login();
  const pair = async (which=mode) => {
    const { code } = await admin("code",{subject,mode:which});
    const data = {subject,code,mode:which};
    const res = await request("pair",data,{Origin:appOrigin});
    assert.equal(res.status,200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"),appOrigin);
    assert.equal((await request("pair",data)).status,401);
    return (await res.json()).token;
  };
  const sync = (token,data=packet) => request("sync",data,{Origin:appOrigin,Authorization:"Bearer "+token});
  const report = async () => (await admin("reports")).find(r => r.subject===subject);
  return {admin,request,pair,sync,report,advance:ms=>{now+=ms;},restart:async()=>{await stop();await start();await login();}};
}

test("one-time codes expire, and admin and device capabilities stay separate",async t=>{
  const {admin,request,sync,pair,advance}=await fixture(t);
  const {code} = await admin("code",{subject,mode});
  assert.equal((await request("pair",{subject,mode,code},{Origin:"https://example.org"})).status,403);
  advance(11*60000);
  assert.equal((await request("pair",{subject,mode,code})).status,401);
  const token = await pair();
  assert.equal((await request("reports",{},{Origin:publicOrigin,Authorization:"Bearer "+token,"X-Parent":"1"})).status,401);
  assert.equal((await request("reports",{},{Origin:appOrigin})).status,403);
  assert.equal((await sync(token,{...packet,subject:"english"})).status,401);
  await admin("revoke",{subject});
  assert.equal((await sync(token)).status,401);
  await admin("logout");await admin("reports",{},401);
});

test("lost acknowledgement, replays, out-of-order state, restart, privacy and replacement",async t=>{
  const {sync,pair,report,restart} = await fixture(t);
  const token = await pair();
  const first = {...packet,events:[{...event,sttTranscripts:["private"]}],snapshot:{...snapshot,parentPinHash:"private"}};
  assert.equal((await sync(token,first)).status,200);
  await restart();
  assert.equal((await sync(token,first)).status,200);
  assert.equal((await sync(token,{...packet,serial:3,snapshot:{...snapshot,due:0}})).status,200);
  await sync(token,{...packet,serial:2});
  const row = await report();
  assert.equal(row.snapshot.due,0);
  assert.deepEqual(row.events,[event]);
  assert.ok(!JSON.stringify(row).includes("private") && !JSON.stringify(row).includes(token));
  const replaced = await pair("report");
  assert.equal((await sync(token)).status,401);
  assert.equal((await (await sync(replaced)).json()).update,undefined);
  assert.equal((await report()).events.length,1);
});

test("validate references, reject stale publishes, separate download and activation",async t=>{
  const {sync,pair,report,admin} = await fixture(t);
  const token = await pair();
  assert.equal((await (await sync(token)).json()).update.revision,1);
  await admin("publish",{subject,base:1,plan:{...plan,include:["absent"]}},422);
  await admin("publish",{subject,base:1,plan:{...plan,newPerDay:-1}},422);
  const next = {subject,base:1,plan:{...plan,newPerDay:2}};
  await admin("publish",next); await admin("publish",next,409);
  const res = await sync(token,{...packet,serial:2,downloaded:2,applied:1,snapshot:undefined});
  assert.equal((await res.json()).update.plan.newPerDay,2);
  assert.equal((await report()).applied,1);
  const after = await sync(token,{...packet,serial:3,downloaded:2,applied:2});
  assert.equal((await after.json()).update,undefined);
  assert.equal((await report()).applied,2);
});

test("a reporting-only writer cannot receive a plan or be managed",async t=>{
  const {sync,pair,admin} = await fixture(t);
  const token = await pair("report");
  assert.deepEqual(await (await sync(token)).json(),{serial:1});
  await admin("publish",{subject,base:0,plan},409);
});
