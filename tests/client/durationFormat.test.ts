import { describe, expect, it } from "vitest";
import {
  formatCompactSeconds,
  formatDailyTargetDuration,
  formatStoryTargetDuration,
} from "../../src/client/src/game/durationFormat";

describe("target duration presentation", () => {
  it("shows daily targets with fixed millisecond precision", () => {
    expect(formatDailyTargetDuration(3_000)).toBe("3.000초");
    expect(formatDailyTargetDuration(10_000)).toBe("10.000초");
  });

  it("keeps an in-progress legacy daily target exact instead of rounding it", () => {
    expect(formatDailyTargetDuration(7_750)).toBe("7.750초");
  });

  it("preserves story target precision", () => {
    expect(formatStoryTargetDuration(10_000)).toBe("10.000초");
  });

  it("drops only unnecessary trailing zeroes in compact timing labels", () => {
    expect(formatCompactSeconds(5_000)).toBe("5초");
    expect(formatCompactSeconds(5_750)).toBe("5.75초");
  });
});
