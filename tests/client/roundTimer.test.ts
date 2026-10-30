import { describe, expect, it } from "vitest";
import { formatTimerDigits } from "../../src/client/src/game/timerDigits";
import {
  anchorRoundStartPerformanceMs,
  readAnchoredRoundElapsedMs,
} from "../../src/client/src/game/useRoundTimer";

describe("anchored round timer", () => {
  it("reserves the tens place and keeps millisecond rounding across a seconds boundary", () => {
    expect(formatTimerDigits(0)).toBe(" 0.000");
    expect(formatTimerDigits(1111)).toBe(" 1.111");
    expect(formatTimerDigits(9999)).toBe(" 9.999");
    expect(formatTimerDigits(9999.6)).toBe("10.000");
    expect(formatTimerDigits(10000)).toBe("10.000");
    expect(formatTimerDigits(60000)).toBe("60.000");
    expect(formatTimerDigits(100000)).toBe("100.000");
    expect(formatTimerDigits(-1)).toBe(" 0.000");
  });
  it("keeps elapsed time on one local performance clock after the initial sync", () => {
    const startedAtPerformanceMs = anchorRoundStartPerformanceMs(125, 1_000);

    expect(startedAtPerformanceMs).toBe(875);
    expect(readAnchoredRoundElapsedMs(startedAtPerformanceMs, 1_000)).toBe(125);
    expect(readAnchoredRoundElapsedMs(startedAtPerformanceMs, 1_500)).toBe(625);
  });

  it("freezes the displayed elapsed time at the input instant", () => {
    const startedAtPerformanceMs = anchorRoundStartPerformanceMs(0, 2_000);
    const frozenElapsedMs = readAnchoredRoundElapsedMs(
      startedAtPerformanceMs,
      2_847.375,
    );

    expect(readAnchoredRoundElapsedMs(
      startedAtPerformanceMs,
      3_500,
      frozenElapsedMs,
    )).toBe(847.375);
  });

  it("clamps pre-start elapsed values to zero", () => {
    const startedAtPerformanceMs = anchorRoundStartPerformanceMs(-50, 500);

    expect(startedAtPerformanceMs).toBe(500);
    expect(readAnchoredRoundElapsedMs(startedAtPerformanceMs, 490)).toBe(0);
  });
});
