// Test the standalone lab without a microphone or downloading model weights.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../experiments/stt-lab/index.html", import.meta.url), "utf8");
const match = html.match(/<script>\s*([\s\S]*?)<\/script>/);
assert.ok(match, "standalone script exists");
const ids = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), m => m[1]));
for (const [, id] of match[1].matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.has(id), "DOM id: " + id);

function element() {
  return { textContent: "", value: "", hidden: false, disabled: false,
    classList: { toggle() {} }, appendChild() {}, pause() {}, removeAttribute() {} };
}
const elements = new Map(Array.from(ids, id => [id, element()]));
const sandbox = vm.createContext({
  console, URL, performance, Float32Array, Blob, ArrayBuffer, DataView, setTimeout, clearTimeout,
  location: { href: "https://example.test/utilities/stt-lab/" },
  document: { getElementById: id => elements.get(id), createElement: element, addEventListener() {} },
  window: { addEventListener() {} },
});
const api = vm.runInContext(match[1] + "\n({AnswerGate,grammar,cards,normalize,decode,setModel:m=>{model=m;}})", sandbox);
const frame = new Float32Array(512);
const feed = (gate, prob, count) => {
  let event;
  for (let i=0; i<count; i++) event = gate.feed(prob, frame);
  return event;
};
assert.equal(new Set(api.grammar).size, 51);
assert.equal(api.grammar.length, 51);
assert.ok(api.cards.every(w => api.grammar.includes(w)));
for (const word of ["it", "eat", "at", "tree", "three", "cat", "cut", "cap", "[unk]"]) {
  assert.ok(api.grammar.includes(word), "confusable word retained: " + word);
}
assert.equal(api.normalize("  HE! "), "he");

const gate = new api.AnswerGate();
feed(gate, .1, 12);
assert.equal(gate.feed(.6, frame).state, "speech");
gate.feed(.7, frame);
assert.notEqual(feed(gate,.1,6).state,"end","192 ms is insufficient");
const end = gate.feed(.1,frame);
assert.equal(end.state,"end","224 ms is the first 32-ms boundary >=200 ms");
assert.equal(end.audio.length,4000+9*512,"250 ms exact pre-roll and trailing silence");

const misfire = new api.AnswerGate();
misfire.feed(.6,frame);
assert.equal(feed(misfire,.1,7).state,"misfire","one positive frame is insufficient");
feed(misfire,.6,2);
assert.equal(feed(misfire,.1,7).state,"end","a misfire does not prevent a later answer");

const hold = new api.AnswerGate();
feed(hold,.6,2);
feed(hold,.1,6);
assert.equal(hold.feed(.3,frame).state,"speech","hold threshold cancels end-of-speech");
assert.notEqual(feed(hold,.1,6).state,"end");
assert.equal(hold.feed(.1,frame).state,"end");

assert.equal(feed(new api.AnswerGate(),.1,188).state,"timeout","6 s initial timeout");
assert.equal(feed(new api.AnswerGate(),.6,94).state,"timeout","3 s speech limit");

let instances = 0, removed = 0;
class MockRecognizer {
  constructor(rate,grammar) {
    instances++;
    assert.equal(rate,16000);
    assert.deepEqual(JSON.parse(grammar),Array.from(api.grammar));
    this.callbacks = new Map();
  }
  on(event,fn){this.callbacks.set(event,fn);}
  setWords(value){assert.equal(value,true);}
  acceptWaveformFloat(pcm,rate){
    assert.equal(rate,16000);
    assert.ok(pcm.length);
    queueMicrotask(()=>this.callbacks.get("partialresult")({result:{partial:"tr"}}));
  }
  retrieveFinalResult(){
    queueMicrotask(()=>this.callbacks.get("result")({result:{text:"three",result:[{word:"three",conf:.82}]}}));
  }
  remove(){removed++;}
}
api.setModel({KaldiRecognizer:MockRecognizer});
const result = await api.decode(frame);
assert.equal(result.text,"three","return actual hypothesis rather than expected card");
assert.equal(result.confidence,.82);
assert.ok(result.decodeMs>=0);
assert.equal(instances,1);
assert.equal(removed,1);
console.log("STT Lab: DOM, fixed grammar, 32-ms VAD gate, timeouts and mocked decoder passed");
