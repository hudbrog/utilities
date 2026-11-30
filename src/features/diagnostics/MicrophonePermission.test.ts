// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MicrophonePermission } from "./MicrophonePermission";

it("checks access only on tap and releases every track even when permission queries are unavailable", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const getUserMedia = vi.fn().mockResolvedValueOnce({ getTracks: () => tracks })
    .mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  vi.stubGlobal("navigator", { permissions: { query: vi.fn().mockRejectedValue(new TypeError()) }, mediaDevices: { getUserMedia } });
  const element = document.createElement("div");
  const root = createRoot(element);
  try {
    await act(async () => root.render(createElement(MicrophonePermission)));
    expect(element.textContent).toContain("Браузер не сообщает статус");
    expect(getUserMedia).not.toHaveBeenCalled();
    await act(async () => element.querySelector("button")!.click());
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
    expect(element.textContent).toContain("Микрофон работает");
    await act(async () => element.querySelector("button")!.click());
    expect(element.textContent).toContain("Доступ к микрофону запрещён");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
