import { describe, expect, it } from "vitest";
import {
  anchorRoundStartPerformanceMs,
  readAnchoredRoundElapsedMs,
} from "../../src/client/src/game/useRoundTimer";

describe("anchored round timer", () => {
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
