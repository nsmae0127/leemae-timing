import { describe, expect, it, vi } from "vitest";
import {
  installAppsInTossViewport,
  normalizeSafeAreaInsets,
} from "../../src/client/src/bridge/viewport";

describe("Apps in Toss viewport safe area", () => {
  it("clamps malformed bridge values before exposing them to CSS", () => {
    expect(normalizeSafeAreaInsets({
      top: -12,
      right: Number.NaN,
      bottom: Number.POSITIVE_INFINITY,
      left: 240,
    })).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 200,
    });
  });

  it("applies bridge insets, subscribes to changes, and cleans up", () => {
    const values = new Map<string, string>();
    const root = {
      style: {
        setProperty: vi.fn((name: string, value: string) => values.set(name, value)),
        removeProperty: vi.fn((name: string) => {
          values.delete(name);
          return "";
        }),
      },
    };
    const unsubscribe = vi.fn();
    let onEvent: ((value: { top: number; right: number; bottom: number; left: number }) => void) | undefined;
    const bridge = {
      get: vi.fn(() => ({ top: 47, right: 3, bottom: 34, left: 2 })),
      subscribe: vi.fn((options: { onEvent: typeof onEvent }) => {
        onEvent = options.onEvent;
        return unsubscribe;
      }),
    };

    const cleanup = installAppsInTossViewport(
      root as unknown as HTMLElement,
      true,
      bridge,
    );

    expect(bridge.get).toHaveBeenCalledOnce();
    expect(bridge.subscribe).toHaveBeenCalledOnce();
    expect(values.get("--ait-safe-top")).toBe("47px");
    expect(values.get("--ait-safe-bottom")).toBe("34px");
    expect(values.get("--ait-native-navigation-clearance")).toBe("58px");

    onEvent?.({ top: 51, right: 4, bottom: 30, left: 1 });
    expect(values.get("--ait-safe-top")).toBe("51px");

    cleanup();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(values.size).toBe(0);
  });
});
