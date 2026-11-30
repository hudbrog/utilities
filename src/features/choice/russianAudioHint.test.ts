// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { RussianAudioHint } from "../../../russian/RussianAudioHint";
import audio from "../../generated/russianAudio.json";
import { playRecordedClip, unlockRecordedAudio } from "../../infrastructure/speech/recordedAudio";
import { createRussianStore } from "../../subjects/russianStore";
import { ChoiceApp } from "./ChoiceApp";
import { currentQuestion } from "./practice";

vi.mock("../../infrastructure/speech/recordedAudio", () => ({
  playRecordedClip: vi.fn(), unlockRecordedAudio: vi.fn(),
}));

test("the Russian hint plays the full answer only on tap and never grades the card", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const store = createRussianStore();
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent.includes(label))!;
  try {
    const state = await store.start();
    const question = currentQuestion(state)!;
    const [pack, start, length] = audio.clips[question.answer as keyof typeof audio.clips];
    await act(async () => { root.render(createElement(ChoiceApp, { store, AudioHint: RussianAudioHint })); });
    await vi.waitFor(() => expect(button("Продолжить занятие")).toBeDefined());
    await act(async () => { button("Продолжить занятие").click(); });
    await vi.waitFor(() => expect(button("Послушать слово")).toBeDefined());
    expect(playRecordedClip).not.toHaveBeenCalled();
    vi.mocked(playRecordedClip).mockRejectedValueOnce(new Error("audio unavailable"));
    await act(async () => { button("Послушать слово").click(); });
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Не удалось");
    vi.mocked(playRecordedClip).mockImplementation(async (_clip, _signal, started) => { started(); });
    await act(async () => { button("Послушать слово").click(); });
    const [[, first], [clip, second]] = vi.mocked(playRecordedClip).mock.calls;
    expect(unlockRecordedAudio).toHaveBeenCalledTimes(2);
    expect(clip).toEqual({ url: new URL("./audio/" + audio.packs[pack], document.baseURI).href, start, length });
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelectorAll(".choices button:enabled")).toHaveLength(4);
    expect(await store.read()).toEqual(state);
    await act(async () => { button("К началу").click(); });
    expect(second.aborted).toBe(true);
  } finally {
    await act(async () => { root.unmount(); });
    await store.delete();
    vi.unstubAllGlobals();
  }
});
