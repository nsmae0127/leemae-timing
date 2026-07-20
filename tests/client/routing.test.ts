import { describe, expect, it } from "vitest";
import {
  isRankingPromotionEntryPath,
  RANKING_PROMOTION_ENTRY_PATH,
} from "../../src/client/src/routing";

describe("Apps in Toss ranking promotion entry route", () => {
  it("accepts the registered ScreenName path and harmless path variants", () => {
    expect(RANKING_PROMOTION_ENTRY_PATH).toBe("/ranking");
    expect(isRankingPromotionEntryPath("/ranking")).toBe(true);
    expect(isRankingPromotionEntryPath("ranking/")).toBe(true);
    expect(isRankingPromotionEntryPath("//RANKING//")).toBe(true);
  });

  it("does not redirect ordinary app entry paths", () => {
    expect(isRankingPromotionEntryPath("/")).toBe(false);
    expect(isRankingPromotionEntryPath("/story")).toBe(false);
    expect(isRankingPromotionEntryPath("/ranking/history")).toBe(false);
  });
});
