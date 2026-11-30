import { afterEach, describe, expect, it, vi } from "vitest";
import { homeIconDestination, homeIconSubject, otherTrainerUrl, setHomeIconSubject, subjectAtEntry } from "./homeIcon";

function at(path: string) {
  return new URL(path, "https://example.test") as unknown as Location;
}

function device(standalone: boolean) {
  const data = new Map<string, string>();
  vi.stubGlobal("navigator", { standalone });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("iPhone Home Screen launch", () => {
  it("leaves English as the default until the parent opts in from this icon", () => {
    device(true);
    expect(homeIconDestination(at("/utilities/#/"))).toBeNull();
    expect(otherTrainerUrl("russian")).toBe("/utilities/russian/#from-english-icon");
    expect(homeIconSubject()).toBeNull();
    setHomeIconSubject("russian");
    expect(homeIconDestination(at("/utilities/#/"))).toBe("/utilities/russian/");
    expect(homeIconDestination(at("/utilities/index.html"))).toBe("/utilities/russian/");
    expect(homeIconDestination(at("/utilities/#parent"))).toBeNull();
    expect(homeIconDestination(at("/utilities/multiplication/"))).toBeNull();
    setHomeIconSubject(null);
    expect(homeIconDestination(at("/utilities/"))).toBeNull();
  });

  it("keeps the browser links canonical and ignores home-icon preferences there", () => {
    device(true);
    setHomeIconSubject("multiplication");
    vi.stubGlobal("navigator", { standalone: false });
    expect(homeIconDestination(at("/utilities/"))).toBeNull();
    expect(otherTrainerUrl("russian")).toBe("/utilities/russian/");
  });

  it("recognizes only real subject entries when English HTML arrives at the wrong URL", () => {
    expect(subjectAtEntry("/utilities/russian")).toBe("russian");
    expect(subjectAtEntry("/utilities/russian/")).toBe("russian");
    expect(subjectAtEntry("/utilities/multiplication/index.html")).toBe("multiplication");
    for (const url of ["/utilities/", "/utilities/legacy/math-trainer.html", "/utilities/russianised/"]) {
      expect(subjectAtEntry(url)).toBeUndefined();
    }
  });
});
