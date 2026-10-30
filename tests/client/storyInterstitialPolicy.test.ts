import { describe, expect, it } from "vitest";
import type { StoryInterstitialAdPolicyPayload } from "../../src/client/src/protocol";
import {
  isStoryInterstitialContentEligible,
  readStoryInterstitialState,
  recordRewardedAdImpression,
  recordStoryInterstitialImpression,
  recordStorySuccessfulClear,
  resolveStoryInterstitialOpportunity,
  type StoryInterstitialContext,
} from "../../src/client/src/game/storyInterstitialPolicy";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}

const context: StoryInterstitialContext = {
  userId: "toss-user-1",
  dayId: "20260731",
};
const policy: StoryInterstitialAdPolicyPayload = {
  enabled: true,
  adGroupId: "ait-ad-test-interstitial-id",
  firstEligibleTransition: 4,
  transitionInterval: 4,
  maximumImpressionsPerDay: 2,
  minimumIntervalSeconds: 300,
  rewardedAdSuppressionSeconds: 600,
};
const baseTimeUnixMs = Date.UTC(2026, 6, 31, 6);

function opportunity(
  storage: Storage,
  options: {
    context?: StoryInterstitialContext;
    nowUnixMs?: number;
    contentEligible?: boolean;
  } = {},
  activePolicy = policy,
) {
  return resolveStoryInterstitialOpportunity(
    options.context ?? context,
    activePolicy,
    {
      storage,
      nowUnixMs: options.nowUnixMs ?? baseTimeUnixMs,
      contentEligible: options.contentEligible ?? true,
    },
  );
}

function recordUniqueClears(
  storage: Storage,
  from: number,
  through: number,
  targetContext = context,
) {
  for (let index = from; index <= through; index += 1) {
    recordStorySuccessfulClear(targetContext, `round-${index}`, { storage });
  }
}

describe.each([
  ["Apps in Toss", policy],
  ["iOS AdMob", { ...policy, adGroupId: "ca-app-pub-9406708857321655/7250862024" }],
])("%s story interstitial cadence policy", (_platform, activePolicy) => {
  const platformOpportunity = opportunity;
  const opportunityForPlatform = (
    storage: Storage,
    options: Parameters<typeof platformOpportunity>[1] = {},
  ) => platformOpportunity(storage, options, activePolicy);
  it("keeps tutorials, bosses, and celebration results ad-free", () => {
    expect(isStoryInterstitialContentEligible({ stageId: 101 })).toBe(false);
    expect(isStoryInterstitialContentEligible({ stageId: 103 })).toBe(false);
    expect(isStoryInterstitialContentEligible({ stageId: 104 })).toBe(true);
    expect(isStoryInterstitialContentEligible({ stageId: 105 })).toBe(false);
    expect(isStoryInterstitialContentEligible({
      stageId: 104,
      newAchievements: [{ id: "new-title" }],
    })).toBe(false);
    expect(isStoryInterstitialContentEligible({
      stageId: 104,
      starMilestoneTicketGranted: true,
    })).toBe(false);
  });

  it("opens the first opportunity on the fourth successful clear", () => {
    const storage = new MemoryStorage();

    for (let index = 1; index <= 3; index += 1) {
      recordStorySuccessfulClear(context, `round-${index}`, { storage });
      expect(opportunityForPlatform(storage)).toMatchObject({
        eligible: false,
        reason: "below_threshold",
        successfulClearCount: index,
      });
    }

    recordStorySuccessfulClear(context, "round-4", { storage });
    expect(opportunityForPlatform(storage)).toEqual({
      eligible: true,
      reason: "eligible",
      successfulClearCount: 4,
      clearsSinceImpression: 4,
      impressionsToday: 0,
    });
  });

  it("deduplicates the same server round ID", () => {
    const storage = new MemoryStorage();

    recordStorySuccessfulClear(context, "round-1", { storage });
    recordStorySuccessfulClear(context, "round-1", { storage });

    expect(readStoryInterstitialState(context, storage)).toMatchObject({
      successfulClearCount: 1,
      lastCountedRoundId: "round-1",
    });
  });

  it("enforces the two-impression daily cap after subsequent four-clear intervals", () => {
    const storage = new MemoryStorage();
    recordUniqueClears(storage, 1, 4);
    recordStoryInterstitialImpression(context, {
      storage,
      nowUnixMs: baseTimeUnixMs,
    });
    recordUniqueClears(storage, 5, 8);

    expect(opportunityForPlatform(storage, {
      nowUnixMs: baseTimeUnixMs + 300_000,
    })).toMatchObject({ eligible: true, impressionsToday: 1 });

    recordStoryInterstitialImpression(context, {
      storage,
      nowUnixMs: baseTimeUnixMs + 300_000,
    });
    recordUniqueClears(storage, 9, 12);

    expect(opportunityForPlatform(storage, {
      nowUnixMs: baseTimeUnixMs + 600_000,
    })).toMatchObject({
      eligible: false,
      reason: "daily_cap",
      successfulClearCount: 12,
      clearsSinceImpression: 4,
      impressionsToday: 2,
    });
  });

  it("enforces the five-minute interstitial cooldown at the exact boundary", () => {
    const storage = new MemoryStorage();
    recordUniqueClears(storage, 1, 4);
    recordStoryInterstitialImpression(context, {
      storage,
      nowUnixMs: baseTimeUnixMs,
    });
    recordUniqueClears(storage, 5, 8);

    expect(opportunityForPlatform(storage, {
      nowUnixMs: baseTimeUnixMs + 299_999,
    })).toMatchObject({ eligible: false, reason: "cooldown" });
    expect(opportunityForPlatform(storage, {
      nowUnixMs: baseTimeUnixMs + 300_000,
    })).toMatchObject({ eligible: true, reason: "eligible" });
  });

  it("suppresses an eligible transition for ten minutes after a rewarded impression", () => {
    const storage = new MemoryStorage();
    recordUniqueClears(storage, 1, 4);
    recordRewardedAdImpression(context, {
      storage,
      nowUnixMs: baseTimeUnixMs,
    });

    expect(opportunityForPlatform(storage, {
      nowUnixMs: baseTimeUnixMs + 599_999,
    })).toMatchObject({
      eligible: false,
      reason: "rewarded_quiet_period",
    });
    expect(opportunityForPlatform(storage, {
      nowUnixMs: baseTimeUnixMs + 600_000,
    })).toMatchObject({ eligible: true, reason: "eligible" });
  });

  it("defers an excluded content transition without consuming the opportunity", () => {
    const storage = new MemoryStorage();
    recordUniqueClears(storage, 1, 4);

    expect(opportunityForPlatform(storage, {
      contentEligible: false,
    })).toMatchObject({
      eligible: false,
      reason: "content_excluded",
      clearsSinceImpression: 4,
    });
    expect(opportunityForPlatform(storage, {
      contentEligible: true,
    })).toMatchObject({
      eligible: true,
      reason: "eligible",
      clearsSinceImpression: 4,
    });
  });

  it("isolates cadence state by authenticated user and server day", () => {
    const storage = new MemoryStorage();
    const anotherUser = { ...context, userId: "toss-user-2" };
    const nextDay = { ...context, dayId: "20260801" };
    recordUniqueClears(storage, 1, 4);

    expect(opportunityForPlatform(storage)).toMatchObject({
      eligible: true,
      successfulClearCount: 4,
    });
    expect(opportunityForPlatform(storage, { context: anotherUser })).toMatchObject({
      eligible: false,
      reason: "below_threshold",
      successfulClearCount: 0,
    });
    expect(opportunityForPlatform(storage, { context: nextDay })).toMatchObject({
      eligible: false,
      reason: "below_threshold",
      successfulClearCount: 0,
    });
  });

  it("preserves cooldowns across midnight while resetting daily counts", () => {
    const storage = new MemoryStorage();
    const nextDay = { ...context, dayId: "20260801" };
    recordUniqueClears(storage, 1, 4);
    recordStoryInterstitialImpression(context, { storage, nowUnixMs: baseTimeUnixMs });
    recordRewardedAdImpression(context, { storage, nowUnixMs: baseTimeUnixMs });
    recordUniqueClears(storage, 5, 8, nextDay);

    expect(opportunityForPlatform(storage, { context: nextDay, nowUnixMs: baseTimeUnixMs + 299_999 }))
      .toMatchObject({ eligible: false, reason: "cooldown", impressionsToday: 0, successfulClearCount: 4 });
    expect(opportunityForPlatform(storage, { context: nextDay, nowUnixMs: baseTimeUnixMs + 300_000 }))
      .toMatchObject({ eligible: false, reason: "rewarded_quiet_period" });
    expect(opportunityForPlatform(storage, { context: nextDay, nowUnixMs: baseTimeUnixMs + 600_000 }))
      .toMatchObject({ eligible: true, impressionsToday: 0 });
  });

  it("removes corrupt persisted state and resumes from an empty cadence", () => {
    const storage = new MemoryStorage();
    const key =
      `timing.storyInterstitial.v1.${encodeURIComponent(context.userId)}.${context.dayId}`;
    storage.setItem(key, JSON.stringify({
      version: 1,
      successfulClearCount: 2,
      impressionsToday: 0,
      lastImpressionClearCount: 3,
    }));

    expect(opportunityForPlatform(storage)).toEqual({
      eligible: false,
      reason: "below_threshold",
      successfulClearCount: 0,
      clearsSinceImpression: 0,
      impressionsToday: 0,
    });
    expect(storage.getItem(key)).toBeNull();

    recordStorySuccessfulClear(context, "round-recovered", { storage });
    expect(readStoryInterstitialState(context, storage)).toMatchObject({
      successfulClearCount: 1,
      lastCountedRoundId: "round-recovered",
    });
  });
});
