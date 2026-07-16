import { describe, expect, it, vi } from "vitest";
import { installGameAppLifecycle } from "../../src/client/src/bridge/appLifecycle";

describe("Apps in Toss game app lifecycle", () => {
  it("locks portrait, follows visibility events, and removes every listener", async () => {
    const documentTarget = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    const windowTarget = new EventTarget();
    documentTarget.visibilityState = "visible";

    const setPortrait = vi.fn(async () => undefined);
    const resumeAudio = vi.fn(async () => undefined);
    const suspendAudio = vi.fn(async () => undefined);
    const cleanup = installGameAppLifecycle({
      embedded: true,
      documentTarget: documentTarget as unknown as Document,
      windowTarget: windowTarget as unknown as Window,
      setPortrait,
      readSoundSetting: () => false,
      resumeAudio,
      suspendAudio,
    });

    await Promise.resolve();
    expect(setPortrait).toHaveBeenCalledOnce();

    windowTarget.dispatchEvent(new Event("pageshow"));
    await Promise.resolve();
    expect(resumeAudio).toHaveBeenCalledWith(false);

    documentTarget.visibilityState = "hidden";
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    windowTarget.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    expect(suspendAudio).toHaveBeenCalledTimes(2);

    cleanup();
    await Promise.resolve();
    expect(suspendAudio).toHaveBeenCalledTimes(3);

    windowTarget.dispatchEvent(new Event("pageshow"));
    documentTarget.dispatchEvent(new Event("visibilitychange"));
    windowTarget.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    expect(resumeAudio).toHaveBeenCalledTimes(1);
    expect(suspendAudio).toHaveBeenCalledTimes(3);
  });

  it("does not call the orientation bridge outside Apps in Toss", async () => {
    const setPortrait = vi.fn(async () => undefined);
    const documentTarget = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    documentTarget.visibilityState = "visible";
    const cleanup = installGameAppLifecycle({
      embedded: false,
      documentTarget: documentTarget as unknown as Document,
      windowTarget: new EventTarget() as unknown as Window,
      setPortrait,
      resumeAudio: async () => undefined,
      suspendAudio: async () => undefined,
    });

    await Promise.resolve();
    expect(setPortrait).not.toHaveBeenCalled();
    cleanup();
  });
});
