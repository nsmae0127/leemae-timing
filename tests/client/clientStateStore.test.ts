import { afterEach, describe, expect, it, vi } from "vitest";
import { readFallbackTickets } from "../../src/client/src/game/clientStateStore";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("client fallback ticket state", () => {
  it("uses the current three-ticket policy when no local value exists", () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn().mockReturnValue(null),
      setItem: vi.fn(),
    });

    expect(readFallbackTickets()).toBe(3);
  });
});
