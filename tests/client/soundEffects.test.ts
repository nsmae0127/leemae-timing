import { afterEach, describe, expect, it, vi } from "vitest";

describe("audio lifecycle", () => {
  afterEach(() => {
    vi.resetModules();
    Reflect.deleteProperty(globalThis, "window");
  });

  it("suspends in the background and only resumes when sound is enabled", async () => {
    const context = {
      state: "suspended" as AudioContextState,
      resume: vi.fn(async () => {
        context.state = "running";
      }),
      suspend: vi.fn(async () => {
        context.state = "suspended";
      }),
      createGain: vi.fn(() => ({
        gain: { value: 0 },
        connect: vi.fn(),
      })),
    };

    function FakeAudioContext() {
      return context;
    }

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        AudioContext: FakeAudioContext,
      },
    });

    const {
      resumeAudioAfterForeground,
      suspendAudioForBackground,
      unlockAudio,
    } = await import("../../src/client/src/sound/soundEffects");

    await unlockAudio();
    expect(context.resume).toHaveBeenCalledTimes(1);

    await suspendAudioForBackground();
    expect(context.suspend).toHaveBeenCalledTimes(1);

    await resumeAudioAfterForeground(false);
    expect(context.resume).toHaveBeenCalledTimes(1);

    await resumeAudioAfterForeground(true);
    expect(context.resume).toHaveBeenCalledTimes(2);
  });
});
