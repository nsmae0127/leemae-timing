import { describe, expect, it } from "vitest";
import { normalizeSafeAreaInsets } from "../../src/client/src/bridge/viewport";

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
});
