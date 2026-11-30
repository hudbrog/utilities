import { afterEach, describe, expect, it, vi } from "vitest";

import { checkForPwaUpdate } from "./pwaUpdate";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function browserWith(registration: Partial<ServiceWorkerRegistration> | undefined, online = true) {
  if (registration && !registration.scope) Object.assign(registration, { scope: new URL(import.meta.env.BASE_URL, "https://example.test").href });
  const getRegistration = vi.fn(async () => registration as ServiceWorkerRegistration | undefined);
  vi.stubGlobal("navigator", { onLine: online, serviceWorker: { getRegistration } });
  vi.stubGlobal("window", {
    location: { origin: "https://example.test" },
    setTimeout,
    clearTimeout,
  });
  return getRegistration;
}

describe("manual PWA update checks", () => {
  it("does not attempt a network check while offline", async () => {
    const getRegistration = browserWith(undefined, false);
    expect(await checkForPwaUpdate()).toBe("offline");
    expect(getRegistration).not.toHaveBeenCalled();
  });

  it("never updates a broader worker which happens to control this page", async () => {
    const update = vi.fn();
    browserWith({ scope: "https://example.test/other/", update });
    expect(await checkForPwaUpdate()).toBe("unregistered");
    expect(update).not.toHaveBeenCalled();
  });

  it("reports the current version when update finds no worker", async () => {
    const registration = { waiting: null, installing: null } as unknown as ServiceWorkerRegistration;
    const update = vi.fn(async () => registration);
    browserWith({ update, waiting: null, installing: null });
    expect(await checkForPwaUpdate()).toBe("current");
    expect(update).toHaveBeenCalledOnce();
  });

  it.each(["waiting", "installing"] as const)("detects a %s worker without another network check", async (key) => {
    const update = vi.fn();
    browserWith({ [key]: {} as ServiceWorker, update });
    expect(await checkForPwaUpdate()).toBe(key === "waiting" ? "available" : "downloading");
    expect(update).not.toHaveBeenCalled();
  });

  it("returns control if the update check stalls and lets the parent retry", async () => {
    vi.useFakeTimers();
    const update = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(undefined);
    browserWith({ update });
    const result = checkForPwaUpdate();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await result).toBe("timeout");
    expect(await checkForPwaUpdate()).toBe("current");
  });

  it("does not start a late network check after registration lookup times out", async () => {
    vi.useFakeTimers();
    const get = browserWith(undefined);
    const update = vi.fn();
    let finish!: (registration: ServiceWorkerRegistration) => void;
    get.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const result = checkForPwaUpdate();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await result).toBe("timeout");
    finish({ update } as unknown as ServiceWorkerRegistration);
    await Promise.resolve();
    expect(update).not.toHaveBeenCalled();
  });

  it("reports the download if an installing worker appears during a pending check", async () => {
    vi.useFakeTimers();
    const registration = { installing: null as ServiceWorker | null, update: vi.fn(() => new Promise<ServiceWorkerRegistration>(() => {})) };
    browserWith(registration);
    const result = checkForPwaUpdate();
    await vi.advanceTimersByTimeAsync(1);
    registration.installing = {} as ServiceWorker;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await result).toBe("downloading");
  });
});
