import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { createMultiplicationStore } from "../subjects/multiplicationStore";
import { createRussianStore } from "../subjects/russianStore";
import { currentQuestion, workload } from "../features/choice/practice";
import { exportPracticeBackup, inspectPracticeBackup } from "../features/choice/backup";
import { choiceSync } from "./choice";
import { applyPending, pair } from "./client";
import { disconnect } from "./storage";
import { englishEvent } from "./english";
import { planSchema, validatePlan } from "./protocol";
import { difficulties, totals } from "../../parent/reports";

afterEach(() => vi.unstubAllGlobals());
const origin = "https://learning.home.arpa";
const plan = planSchema.parse({ groups: [], include: ["7x6"], exclude: [], suspend: [], newPerDay: 1, sessionSize: 1 });
const link = { id: "device", origin, token: "a".repeat(64), mode: "managed", serial: 0, applied: 1 } as const;

it("keeps standalone local, backfills history, then retries the same IDs until acknowledged",async () => {
  const db = createRussianStore();
  const client = choiceSync(db);
  vi.stubGlobal("location",new URL(origin));
  const requests: { events: { id:string }[]; serial: number }[] = [];
  const fetch = vi.fn(async (url:string, init:RequestInit) => {
    if (url.endsWith("/pair")) return Response.json({token:link.token});
    const data = JSON.parse(String(init.body));
    requests.push(data);
    if (requests.length === 1) throw TypeError("offline");
    return Response.json({ serial:data.serial });
  });
  vi.stubGlobal("fetch",fetch);
  try {
    const initial = await db.start();
    const q = currentQuestion(initial)!;
    await db.answer(initial.session!.id,0,q.answer);
    await client.sync();
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.queue.count()).toBe(0);
    await pair(client.adapter,"ABCD","report");
    await expect(client.sync()).rejects.toThrow("offline");
    expect(await db.queue.count()).toBe(1);
    await client.sync();
    expect(requests[1].events).toEqual(requests[0].events);
    expect(requests[1].events[0]).toMatchObject({ item:q.cardId, picked:q.answer, expected:q.answer, kind:"new" });
    expect(await db.queue.count()).toBe(0);
    await db.transaction("rw",db.queue,db.sync,()=>disconnect(db));
    await client.sync();
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally { await db.delete(); }
});

it("activates the pending plan offline after the final question, preserving the old review schedule", async () => {
  const db = createMultiplicationStore();
  const {adapter} = choiceSync(db);
  try {
    await db.configure({groups:["6"],sessionSize:1,newPerDay:2});
    const session = (await db.start()).session!;
    await db.sync.put({...link,pending:{revision:2,plan:{...plan,newPerDay:2}}});
    expect(await applyPending(adapter)).toBe(false);
    await db.answer(session.id,0,session.questions[0].answer);
    await db.advance(session.id,0);
    const before = await db.read();
    expect(await db.queue.count()).toBe(1);
    expect(await applyPending(adapter)).toBe(true);
    expect((await db.read()).progress).toEqual(before.progress);
    expect(currentQuestion(await db.start())?.cardId).toBe("7x6");
    expect((await db.sync.get("device"))?.applied).toBe(2);
    expect((await db.attempts.toArray())[0].revision).toBe(1);
  } finally { await db.delete(); }
});

it("rolls back invalid plans and keeps suspensions distinct from pausing a group", async () => {
  const db = createMultiplicationStore();
  const {adapter} = choiceSync(db);
  try {
    await db.applyPlan(plan);
    const s = (await db.start()).session!;
    await db.answer(s.id,0,s.questions[0].answer);
    await db.advance(s.id,0);
    const before = await db.read();
    const due = before.progress["7x6"].memory.nextDueAt!;
    await db.sync.put({...link,pending:{revision:2,plan:{...plan,groups:["unknown"]}}});
    expect(await applyPending(adapter)).toBe(false);
    expect((await db.sync.get("device"))?.problem).toBeTruthy();
    expect((await db.read()).settings).toEqual(before.settings);
    await db.applyPlan({...plan,include:[],exclude:["7x6"]});
    expect(workload(db.subject,await db.read(),due).due).toBe(1);
    await db.applyPlan({...plan,include:[],suspend:["7x6"]});
    expect(workload(db.subject,await db.read(),due).due).toBe(0);
    expect((await db.read()).progress).toEqual(before.progress);
  } finally { await db.delete(); }
});

it("retains retry and endless evidence in backups, never the pairing token",async () => {
  const db = createMultiplicationStore();
  try {
    await db.applyPlan(plan);
    await db.sync.put(link);
    const s = (await db.start()).session!;
    const q = s.questions[0];
    await db.answer(s.id,0,q.options.find(a=>a!==q.answer)!);
    await db.advance(s.id,0);
    await db.answer(s.id,1,q.answer);
    await db.logEndless("lap",0,q,q.answer);
    const backup = await exportPracticeBackup(db);
    expect(JSON.stringify(backup)).not.toContain(link.token);
    const copy = inspectPracticeBackup(JSON.parse(JSON.stringify(backup)),db.subject);
    expect(copy.attempts.map(e => e.kind).sort()).toEqual(["endless","new","retry"]);
    expect(copy.learner.progress[q.cardId].memory.reps).toBe(1);
    await db.restore(copy.learner,copy.attempts);
    expect(await db.sync.count()).toBe(0);
    expect(await db.queue.count()).toBe(0);
    expect(await db.attempts.toArray()).toEqual(copy.attempts);
    const legacy = { ...backup,version:1,attempts:undefined };
    expect(inspectPracticeBackup(legacy,db.subject).attempts).toEqual([]);
  } finally { await db.delete(); }
});

it("protects transcripts, distinguishes translation directions and ignores rehearsal when ranking",()=>{
  const answer = englishEvent({
    id:"a",conceptId:"cat",questionId:"q",sessionId:"s",kind:"review",direction:"en-ru",outcome:"incorrect",
    exerciseType:"stt_text",occurredAt:1,sttTranscripts:[["secret"]],sttAdapterStatus:"private",
    completionMode:"speech",sttAttemptCount:1,completionReason:"answer",stageBefore:1,stageAfter:0,isRemediationRetry:false,
  });
  expect(JSON.stringify(answer)).not.toMatch(/secret|private|transcripts/i);
  const list = [answer, {...answer, direction:"ru-en" as const}, {...answer,kind:"retry" as const},
    {...answer,kind:"endless" as const},{...answer,speechIssue:true}];
  expect(difficulties(list)).toHaveLength(0);
  expect(difficulties([...list,answer])).toHaveLength(1);
  expect(totals(list)).toMatchObject({reviews:3,retries:1,practice:1});
});

it("requires approval of the current English content before enabling a block",()=>{
  const catalogue = {groups:[{id:"unit",items:["a"],label:"unit",fingerprint:"new"}],items:[]};
  const candidate = {...plan,include:["a"],groups:["unit"]};
  expect(()=>validatePlan("english",{...candidate,sessionSize:2},catalogue)).toThrow();
  expect(()=>validatePlan("english",{...candidate,sessionSize:2,
    approvals:[{id:"unit",fingerprint:"old",omit:[]}]},catalogue)).toThrow();
  expect(()=>validatePlan("english",{...candidate,sessionSize:2,
    approvals:[{id:"unit",fingerprint:"new",omit:[]}]},catalogue)).not.toThrow();
});
