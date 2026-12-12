// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { multiplication } from "../../subjects/multiplication";
import { createMultiplicationStore } from "../../subjects/multiplicationStore";
import { ChoiceApp } from "./ChoiceApp";
import { endlessRound } from "./endless";

test("each round covers just the selected blocks, reversing the format of every fact", () => {
  const groups = ["6", "7"];
  const first = endlessRound(multiplication, groups, "first", 0);
  const second = endlessRound(multiplication, groups, "second", 1, first.at(-1)!.cardId);
  const expected = groups.flatMap((a) => Array.from({ length: 10 }, (_, b) => a + "x" + (b + 1)));
  for (const questions of [first, second]) {
    expect(questions.map((q) => q.cardId).sort()).toEqual([...expected].sort());
  }
  for (const q of first) {
    const reverse = second.find((other) => other.cardId === q.cardId);
    expect(reverse).toMatchObject({ text: q.answer, answer: q.text });
  }
  // Force a collision between the end of one round and the next shuffle.
  const collision = endlessRound(multiplication, groups, "first", 1, first[0].cardId);
  expect(collision[0].cardId).not.toBe(first[0].cardId);
});

test("endless practice loops past the daily limit and leaves a paused lesson intact", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const store = createMultiplicationStore();
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent.includes(label))!;
  try {
    await store.configure({ groups: ["6"], newPerDay: 1, sessionSize: 1 });
    const paused = await store.start();
    vi.spyOn(store, "read").mockResolvedValueOnce(paused);
    await act(async () => { root.render(createElement(ChoiceApp, { store })); });
    expect(button("Продолжить занятие")).toBeDefined();
    vi.useFakeTimers();
    act(() => button("Бесконечный режим").click());
    for (let i = 1; i <= 21; i++) {
      expect(container.querySelector(".meter")!.textContent).toContain("Задание " + i);
      const prompt = container.querySelector(".formula")!.textContent;
      const answer = prompt.includes(" × ")
        ? String(6 * Number(prompt.split(" × ")[1]))
        : "6 × " + Number(prompt) / 6;
      const choices = [...container.querySelectorAll<HTMLButtonElement>(".choices button")];
      const wrong = i === 10;
      const choice = choices.find((b) => wrong ? b.textContent !== answer : b.textContent === answer);
      act(() => choice!.click());
      expect(container.querySelectorAll(".choices button:enabled")).toHaveLength(0);
      if (wrong) {
        expect(container.querySelector(".feedback")!.textContent).toContain("Правильный ответ — " + answer);
        act(() => button("Дальше").click());
      } else {
        expect(container.querySelector(".feedback")!.textContent).toBe("Правильно!");
        if (i < 21) act(() => { vi.advanceTimersByTime(600); });
      }
    }
    act(() => button("К началу").click());
    act(() => { vi.advanceTimersByTime(600); });
    expect(button("Продолжить занятие")).toBeDefined();
    vi.useRealTimers();
    expect(await store.read()).toEqual(paused);
  } finally {
    vi.useRealTimers();
    await act(async () => { root.unmount(); });
    await store.delete();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
