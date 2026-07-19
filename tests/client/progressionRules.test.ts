import { describe, expect, it } from "vitest";
import { isStoryStageLocked } from "../../src/client/src/game/progressionRules";

describe("story stage locking", () => {
  it("allows completed and currently unlocked stages", () => {
    expect(isStoryStageLocked(101, 103)).toBe(false);
    expect(isStoryStageLocked(103, 103)).toBe(false);
  });

  it("keeps future preview stages locked for play", () => {
    expect(isStoryStageLocked(104, 103)).toBe(true);
  });
});
