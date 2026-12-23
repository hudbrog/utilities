// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CurriculumImport } from "./CurriculumImport";
import { addCurriculum, previewCurriculumImport } from "../../application/parentService";
import { planCurriculumImport } from "../../domain/curriculum/import";
import type { CurriculumBundle } from "../../domain/curriculum/model";

vi.mock("../../application/parentService", () => ({ addCurriculum: vi.fn(), previewCurriculumImport: vi.fn() }));
const bundle: CurriculumBundle = {
  schemaVersion: 1, curriculumId: "academy-stars-1-workbook-2017", curriculumVersion: "1", sourceFingerprint: "test",
  units: [{ id: "welcome", number: 0, conceptIds: ["cat", "orange"] }],
  concepts: [
    { id: "cat", unitId: "welcome", order: 0, en: "cat", ru: "кот", acceptedEn: [], acceptedRu: [] },
    { id: "orange", unitId: "welcome", order: 1, en: "orange", ru: "апельсин / оранжевый", acceptedEn: [], acceptedRu: [] },
  ],
};
let root: Root;
let container: HTMLDivElement;
const onImported = vi.fn(async () => {});
const button = (text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === text)!;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => bundle })));
  vi.mocked(previewCurriculumImport).mockResolvedValue({ bundle, rows: planCurriculumImport(bundle, [{ ...bundle.concepts[0], id: "duo-cat" }]), introduced: ["duo-cat"] });
  vi.mocked(addCurriculum).mockResolvedValue({ id: bundle.curriculumId, title: "Academy Stars 1", bundle, conceptMap: { cat: "duo-cat", orange: null }, importedAt: 1 });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root.render(createElement(CurriculumImport, { onImported, installedIds: [] })); });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

test.each([1, 2])("loads Spotlight 2 part %i from the app base and imports it through the preview", async (part) => {
  const title = `Spotlight 2 — часть ${part}`;
  const course = { ...bundle, curriculumId: `spotlight-2-sb-part-${part}` };
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => course } as Response);
  vi.mocked(previewCurriculumImport).mockResolvedValueOnce({ bundle: course, rows: planCurriculumImport(course, []), introduced: [] });
  vi.mocked(addCurriculum).mockResolvedValueOnce({ id: course.curriculumId, title, bundle: course, conceptMap: { cat: "cat", orange: null }, importedAt: 1 });
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => button("Добавить " + title).click());
  expect(fetch).toHaveBeenCalledWith(import.meta.env.BASE_URL + `spotlight-2-part-${part}.json`);
  expect(previewCurriculumImport).toHaveBeenCalledWith(course);
  expect(container.querySelector<HTMLInputElement>(".import-preview input")?.value).toBe(title);
  expect(button("Добавить блоки").disabled).toBe(true);
  const decision = container.querySelector("select")!;
  await act(async () => { decision.value = "skip"; decision.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => button("Добавить блоки").click());
  expect(addCurriculum).toHaveBeenCalledWith(course, title, { cat: "new", orange: "skip" });
  expect(onImported).toHaveBeenCalledWith(course.curriculumId);
});

test("an installed part only disables its own button, including after a JSON import", async () => {
  await act(async () => root.render(createElement(CurriculumImport, { onImported, installedIds: ["spotlight-2-sb-part-1"] })));
  expect(button("Курс «Spotlight 2 — часть 1» добавлен").disabled).toBe(true);
  expect(button("Добавить Spotlight 2 — часть 2").disabled).toBe(false);
  expect(button("Добавить Academy Stars 1").disabled).toBe(false);
  expect(button("Добавить набор из JSON").disabled).toBe(false);
});

test("a failed request identifies the selected part and cannot submit the previous preview", async () => {
  await act(async () => button("Добавить Academy Stars 1").click());
  vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response);
  await act(async () => button("Добавить Spotlight 2 — часть 2").click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Spotlight 2 — часть 2");
  expect(container.querySelector(".import-preview")).toBeNull();
  expect(addCurriculum).not.toHaveBeenCalled();
});

test("preview preserves known progress and requires an explicit ambiguity decision before import", async () => {
  await act(async () => button("Добавить Academy Stars 1").click());
  expect(container.textContent).toContain("1 уже в занятиях");
  expect(button("Добавить блоки").disabled).toBe(true);
  expect(addCurriculum).not.toHaveBeenCalled();
  const select = container.querySelector("select")!;
  await act(async () => { select.value = "skip"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Добавить блоки").disabled).toBe(false);
  await act(async () => button("Добавить блоки").click());
  expect(addCurriculum).toHaveBeenCalledWith(bundle, "Academy Stars 1", { cat: "link:duo-cat", orange: "skip" });
  expect(onImported).toHaveBeenCalledWith(bundle.curriculumId);
  expect(container.querySelector(".import-preview")).toBeNull();
});

test("cancel leaves the course unimported and parse failures are visible", async () => {
  await act(async () => button("Добавить Academy Stars 1").click());
  await act(async () => button("Отмена").click());
  expect(addCurriculum).not.toHaveBeenCalled();
  vi.mocked(previewCurriculumImport).mockRejectedValueOnce(new Error("Неверный формат файла"));
  await act(async () => button("Добавить Academy Stars 1").click());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Неверный формат файла");
});
