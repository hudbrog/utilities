// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { concepts, units } from "../../domain/testFixtures";
import { flagPronunciation, distractorCurriculum, goToNextQuestion, introducedConceptIds, loadStudy, requestWordChoices, scoreAnswer, type StudySnapshot } from "../../application/studyService";
import { FakeRecognition, recognitionEvent } from "../../test/speechRecognition";
import { speak } from "../../infrastructure/speech/synthesis";
import { LearnerApp } from "./LearnerApp";
import { SpeechTestCard } from "../diagnostics/SpeechTestCard";

vi.mock("../../application/studyService", () => ({
  flagPronunciation: vi.fn(), loadStudy: vi.fn(), requestWordChoices: vi.fn(), scoreAnswer: vi.fn(), goToNextQuestion: vi.fn(), distractorCurriculum: vi.fn(), introducedConceptIds: vi.fn(),
}));
vi.mock("../../infrastructure/speech/synthesis", () => ({ speak: vi.fn(async () => null), prepareSpeechSynthesis: vi.fn(), cancelSpeech: vi.fn() }));

const question = {
  id: "question", sessionId: "session", position: 0, conceptId: "cat", direction: "en-ru" as const,
  exerciseType: "stt_text" as const, kind: "review" as const, status: "current" as const,
};
const snapshot: StudySnapshot = {
  session: { id: "session", status: "active", seed: "test", createdAt: 1, updatedAt: 1 },
  questions: [question], current: question, concept: concepts[0], completed: false,
};
let container: HTMLDivElement;
let root: Root | null;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("SpeechRecognition", FakeRecognition);
  FakeRecognition.reset();
  vi.mocked(speak).mockImplementation(async (_text, _locale, options) => {
    options?.onStarted?.();
    return null;
  });
  vi.mocked(requestWordChoices).mockResolvedValue({ ...question, exerciseType: "mc_text" });
  vi.mocked(loadStudy).mockResolvedValue(structuredClone(snapshot));
  vi.mocked(distractorCurriculum).mockResolvedValue({ concepts, units });
  vi.mocked(introducedConceptIds).mockResolvedValue(new Set(["cat"]));
  vi.mocked(scoreAnswer).mockImplementation(async (current, correct) => {
    const revealed = { ...current.current!, status: "revealed" as const, revealedOutcome: correct ? "correct" as const : "incorrect" as const };
    return { ...current, current: revealed, questions: [revealed] };
  });
  vi.mocked(goToNextQuestion).mockResolvedValue({ ...snapshot, current: null, concept: null, completed: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(createElement(LearnerApp, { openDiagnostics: () => {} })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  container.remove();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function microphone(): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>(".microphone-button")!;
}
async function clickMic() { await act(async () => { microphone().click(); }); }
async function finalResult(text: string) { await act(async () => { FakeRecognition.latest.result([text]); }); }

test("a second press stops capture and scores the late final result exactly once", async () => {
  await clickMic();
  expect(microphone().disabled).toBe(false);
  expect(microphone().getAttribute("aria-label")).toBe("Закончить ответ");
  expect(container.textContent).toContain("Готово");
  const recognition = FakeRecognition.latest;
  await clickMic();
  expect(recognition.stop).toHaveBeenCalledTimes(1);
  expect(recognition.abort).not.toHaveBeenCalled();
  expect(microphone().disabled).toBe(true);
  expect(container.textContent).toContain("Обрабатываю… Микрофон уже выключен.");
  await clickMic();
  expect(recognition.stop).toHaveBeenCalledTimes(1);
  expect(scoreAnswer).not.toHaveBeenCalled();
  await finalResult("кот");
  expect(scoreAnswer).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, {
    completionMode: "speech", sttAttemptCount: 1, sttTranscripts: [["кот"]],
  });
  expect(goToNextQuestion).not.toHaveBeenCalled();
  await act(async () => { recognition.result(["кот"]); recognition.onend?.(); await vi.advanceTimersByTimeAsync(700); });
  expect(scoreAnswer).toHaveBeenCalledTimes(1);
  expect(goToNextQuestion).toHaveBeenCalledTimes(1);
});

test.each(["no-result", "no-speech"])("an empty recording (%s) allows retry without using an attempt", async (code) => {
  await clickMic(); await clickMic();
  await act(async () => {
    if (code === "no-result") FakeRecognition.latest.onend?.();
    else FakeRecognition.latest.error(code);
  });
  expect(scoreAnswer).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Ничего не услышала");
  expect(container.textContent).toContain("Попытка 1 из 3");
  expect(microphone().disabled).toBe(false);
  await clickMic();
  await finalResult("кот");
  expect(scoreAnswer).toHaveBeenCalledWith(expect.anything(), true, expect.objectContaining({ sttAttemptCount: 1 }));
});

test("a final result advances without a second press or end event", async () => {
  await clickMic();
  await finalResult("кот");
  expect(scoreAnswer).toHaveBeenCalledTimes(1);
  expect(FakeRecognition.latest.stop).toHaveBeenCalledTimes(1);
});

test("the stop button works while microphone startup is pending", async () => {
  FakeRecognition.autoStart = false;
  await clickMic();
  expect(container.textContent).toContain("Включаю микрофон");
  expect(microphone().disabled).toBe(false);
  await clickMic();
  await act(async () => { FakeRecognition.latest.onstart?.(); });
  expect(container.textContent).toContain("Обрабатываю");
  expect(microphone().disabled).toBe(true);
  await finalResult("кот");
  expect(scoreAnswer).toHaveBeenCalledTimes(1);
});

test.each([false, true])("leaving the learner ignores any late answer, already stopped: %s", async (stopped) => {
  await clickMic();
  if (stopped) await clickMic();
  const recognition = FakeRecognition.latest;
  const lateResult = recognition.onresult!;
  await act(async () => { root!.unmount(); root = null; });
  expect(recognition.abort).toHaveBeenCalledTimes(1);
  await act(async () => { lateResult(recognitionEvent(["кот"])); });
  expect(scoreAnswer).not.toHaveBeenCalled();
  expect(goToNextQuestion).not.toHaveBeenCalled();
});

test.each([false, true])("Не помню opens choices without scoring, with microphone active: %s", async (listening) => {
  if (listening) await clickMic();
  const lateResult = listening ? FakeRecognition.latest.onresult : null;
  const button = [...container.querySelectorAll("button")].find((element) => element.textContent === "Не помню")!;
  await act(async () => { button.click(); });
  expect(requestWordChoices).toHaveBeenCalledExactlyOnceWith(question.id);
  if (listening) {
    expect(FakeRecognition.latest.abort).toHaveBeenCalledTimes(1);
    await act(async () => { lateResult?.(recognitionEvent(["кот"])); });
  }
  expect(scoreAnswer).not.toHaveBeenCalled();
  expect(container.querySelectorAll(".choice")).toHaveLength(4);
  const correct = [...container.querySelectorAll<HTMLButtonElement>(".choice")].find((option) => option.textContent === "кот")!;
  await act(async () => { correct.click(); });
  expect(scoreAnswer).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); correct.click(); });
  expect(scoreAnswer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    current: expect.objectContaining({ exerciseType: "mc_text" }),
  }), true, { completionMode: "multiple-choice", picked: "кот" });
});

test("microphone permission failures still offer multiple choice without scoring", async () => {
  await clickMic();
  await act(async () => { FakeRecognition.latest.error("not-allowed"); });
  expect(container.querySelectorAll(".choice")).toHaveLength(4);
  expect(scoreAnswer).not.toHaveBeenCalled();
});

test("manual stopping preserves the three-mismatch policy", async () => {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await clickMic();
    if (attempt > 1) {
      const fallback = [...container.querySelectorAll("button")].find((button) => button.textContent === "Выбрать ответ");
      expect(fallback?.disabled).toBe(true);
    }
    await clickMic();
    await finalResult("не тот ответ");
    if (attempt < 3) expect(scoreAnswer).not.toHaveBeenCalled();
  }
  expect(scoreAnswer).toHaveBeenCalledExactlyOnceWith(expect.anything(), false, {
    completionMode: "speech", completionReason: "third_stt_mismatch", sttAttemptCount: 3,
    sttTranscripts: [["не тот ответ"], ["не тот ответ"], ["не тот ответ"]],
  });
});

test("diagnostics can stop recording and display the resulting alternatives", async () => {
  const onDiagnostic = vi.fn();
  await act(async () => {
    root!.render(createElement(SpeechTestCard, {
      locale: "en-US", heading: "English", recognitionPrompt: "cat", ttsText: "cat", onDiagnostic,
    }));
  });
  const button = () => container.querySelector<HTMLButtonElement>(".button--primary")!;
  await act(async () => { button().click(); });
  const active = FakeRecognition.instances.find((instance) => instance.start.mock.calls.length)!;
  expect(button().textContent).toContain("Готово");
  expect(button().disabled).toBe(false);
  await act(async () => { button().click(); });
  expect(active.stop).toHaveBeenCalledTimes(1);
  expect(button().textContent).toContain("Обрабатываю");
  expect(button().disabled).toBe(true);
  expect(onDiagnostic).not.toHaveBeenCalled();
  await act(async () => { active.result(["cat"]); });
  expect(onDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ locale: "en-US", alternatives: [{ transcript: "cat", confidence: 0.9 }] }));
  expect(button().textContent).toContain("Проверить STT");
});

test("correct answers expose replay during feedback without delaying the transition", async () => {
  await clickMic();
  await finalResult("кот");
  expect(container.textContent).toContain("Правильно!");
  expect(container.textContent).toContain("Ещё раз");
  await act(async () => { await vi.advanceTimersByTimeAsync(700); });
  expect(goToNextQuestion).toHaveBeenCalledTimes(1);
});

async function startQuestion(direction: "en-ru" | "ru-en", exerciseType: NonNullable<StudySnapshot["current"]>["exerciseType"]) {
  const current = { ...question, direction, exerciseType };
  vi.mocked(loadStudy).mockResolvedValue({ ...snapshot, current, questions: [current] });
  vi.mocked(speak).mockClear();
  await act(async () => root!.render(createElement(LearnerApp, { key: "new-session", openDiagnostics: vi.fn() })));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
}

test("English prompts replay independently, and a Russian spoken answer gets English feedback", async () => {
  const speaker = container.querySelector<HTMLButtonElement>('.study-prompt [aria-label="Послушать: cat"]')!;
  await act(async () => speaker.click());
  expect(speak).toHaveBeenCalledTimes(2);
  expect(scoreAnswer).not.toHaveBeenCalled();
  await clickMic();
  expect(speaker.disabled).toBe(true);
  await finalResult("кот");
  expect(vi.mocked(speak).mock.calls.map(([text, lang]) => [text, lang])).toEqual(Array(3).fill(["cat", "en-US"]));
});

test("a saved Russian audio question shows text and keeps the English answer hidden during recall", async () => {
  await startQuestion("ru-en", "stt_audio");
  expect(container.querySelector("h1")?.textContent).toBe("кот");
  expect(container.querySelector(".study-prompt button")).toBeNull();
  expect(container.textContent).not.toContain("cat");
  expect(speak).not.toHaveBeenCalled();
});

test("option speakers preview without choosing, and flags follow the clip even after a wrong selection", async () => {
  await startQuestion("ru-en", "mc_text");
  const rows = [...container.querySelectorAll(".choice-row")];
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    const word = row.querySelector(".choice")!.textContent;
    await act(async () => row.querySelector<HTMLButtonElement>(".word-audio")!.click());
    expect(speak).toHaveBeenLastCalledWith(word, "en-US", expect.anything());
  }
  expect(scoreAnswer).not.toHaveBeenCalled();
  const wrong = rows.map((row) => row.querySelector<HTMLButtonElement>(".choice")!).find((button) => button.textContent !== "cat")!;
  const chosen = wrong.textContent;
  await act(async () => wrong.click());
  expect(scoreAnswer).toHaveBeenCalledExactlyOnceWith(expect.anything(), false, { completionMode: "multiple-choice", picked: chosen });
  expect(speak).toHaveBeenLastCalledWith(chosen, "en-US", expect.objectContaining({ source: "answer" }));
  expect(container.querySelector(".reveal__result strong")?.textContent).toBe("cat");
  const flag = () => container.querySelector<HTMLButtonElement>(".study-audio-tools button[title]")!;
  await act(async () => flag().click());
  expect(flagPronunciation).toHaveBeenCalledExactlyOnceWith(chosen);
  expect(flag().disabled).toBe(true);
  await act(async () => container.querySelector<HTMLButtonElement>(".reveal .replay-button")!.click());
  expect(speak).toHaveBeenLastCalledWith("cat", "en-US", expect.anything());
  expect(flag().disabled).toBe(false);
  await act(async () => flag().click());
  expect(flagPronunciation).toHaveBeenLastCalledWith("cat");
});

test("queued playback leaves the previous word available to flag after auto-advance", async () => {
  await startQuestion("ru-en", "mc_text");
  const next = { ...question, id: "next", conceptId: "dog", exerciseType: "mc_audio" as const };
  vi.mocked(goToNextQuestion).mockResolvedValue({ ...snapshot, current: next, concept: concepts[1] });
  const cat = [...container.querySelectorAll<HTMLButtonElement>(".choice")].find((button) => button.textContent === "cat")!;
  await act(async () => cat.click());
  expect(speak).toHaveBeenLastCalledWith("cat", "en-US", expect.objectContaining({ source: "answer" }));
  let startNext: (() => void) | undefined;
  vi.mocked(speak).mockImplementationOnce(async (_text, _locale, options) => { startNext = options?.onStarted; return null; });
  await act(async () => { await vi.advanceTimersByTimeAsync(700); });
  expect(container.querySelector("h1")).toBeNull();
  const flag = () => container.querySelector<HTMLButtonElement>(".study-audio-tools button[title]")!;
  await act(async () => flag().click());
  expect(flagPronunciation).toHaveBeenLastCalledWith("cat");
  await act(async () => startNext!());
  expect(container.textContent).not.toContain("dog");
  await act(async () => flag().click());
  expect(flagPronunciation).toHaveBeenLastCalledWith("dog");
  const previous = container.querySelector<HTMLButtonElement>(".study-audio-tools button:first-child")!;
  await act(async () => previous.click());
  expect(speak).toHaveBeenLastCalledWith("cat", "en-US", expect.objectContaining({ source: "replay" }));
});
