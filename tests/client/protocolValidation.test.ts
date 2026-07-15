import { describe, expect, it } from "vitest";
import {
  parseServerMessageEnvelope,
  protocolVersion,
} from "../../src/client/src/protocol";

describe("server message runtime validation", () => {
  it("accepts a complete hello envelope", () => {
    expect(parseServerMessageEnvelope({
      type: "hello",
      requestId: null,
      sentAtUnixMs: 1_710_000_000_000,
      payload: {
        protocolVersion,
        serverTimeUnixMs: 1_710_000_000_000,
      },
    })?.type).toBe("hello");
  });

  it.each([
    { type: "hello", sentAtUnixMs: 1, payload: { protocolVersion } },
    { type: "hello", sentAtUnixMs: Number.NaN, payload: { protocolVersion, serverTimeUnixMs: 1 } },
    { type: "unknown", sentAtUnixMs: 1, payload: {} },
    {
      type: "leaderboard",
      sentAtUnixMs: 1,
      payload: { entries: [{ rank: 1, userId: "public", scoreMs: 1 }], generatedAtUnixMs: 1, seasonId: "daily", seasonEndsAtUnixMs: 2 },
    },
  ])("rejects malformed or unknown envelopes", envelope => {
    expect(parseServerMessageEnvelope(envelope)).toBeUndefined();
  });
});
