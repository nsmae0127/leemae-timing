import { describe, expect, it, vi } from "vitest";
import { appendLeaderboardPage, leaderboardPageSize, loadNextLeaderboardPage, matchesLeaderboard } from "../../src/client/src/game/leaderboardPagination";
import { createFallbackLeaderboard } from "../../src/client/src/game/fallbackData";
import { parseServerMessageEnvelope, type LeaderboardPayload } from "../../src/client/src/protocol";

function page(offset: number, count: number, nextOffset: number | null): LeaderboardPayload {
  return {
    ...createFallbackLeaderboard("alltime", "", 0), seasonId: "alltime_points", offset, nextOffset,
    entries: Array.from({ length: count }, (_, index) => ({
      rank: offset + index + 1, userId: `public-${offset + index}`, displayName: "플레이어",
      isCurrentUser: false, scoreMs: 20, achievedAtUnixMs: 1, tier: "unranked",
    })),
  };
}

describe("on-demand leaderboard pagination", () => {
  it("uses small pages for stage/alltime and retains the full competitive top 100", () => {
    expect(leaderboardPageSize("stage")).toBe(50);
    expect(leaderboardPageSize("alltime")).toBe(50);
    for (const id of ["daily", "weekly", "monthly"]) expect(leaderboardPageSize(id)).toBe(100);
  });
  it("loads stage pages even when a shared rank spans the page boundary", async () => {
    const stagePage = (offset: number, count: number, nextOffset: number | null) => ({
      ...page(offset, count, nextOffset), seasonId: "stage", currentPlayerStageRank: 1, currentPlayerStageNumber: 8,
      entries: page(offset, count, nextOffset).entries.map(entry => ({ ...entry, rank: 1, stageNumber: 8 })),
    });
    const first = stagePage(0, 100, 100);
    const second = stagePage(100, 32, null);
    const complete = await loadNextLeaderboardPage(first, async () => second, () => true);
    expect(complete?.entries).toHaveLength(132);
    expect(complete?.entries.every(entry => entry.rank === 1 && entry.stageNumber === 8)).toBe(true);
    expect(matchesLeaderboard("stage", "stage")).toBe(true);
    expect(matchesLeaderboard("alltime_points", "stage")).toBe(false);
    const envelope = (payload: unknown) => ({ type: "leaderboard", sentAtUnixMs: 1, payload });
    expect(parseServerMessageEnvelope(envelope(complete))).toBeDefined();
    expect(parseServerMessageEnvelope(envelope({ ...first, currentPlayerStageRank: 0 }))).toBeUndefined();
    expect(parseServerMessageEnvelope(envelope({ ...first, entries: [{ ...first.entries[0], stageNumber: -1 }] }))).toBeUndefined();
  });
  it("loads only the next page per request and leaves later pages for scrolling", async () => {
    const fetchPage = vi.fn(async (offset: number) => offset === 100
      ? page(100, 100, 200) : page(200, 37, null));
    const first = page(0, 100, 100);
    const result = await loadNextLeaderboardPage(first, fetchPage, () => true);
    expect(fetchPage.mock.calls).toEqual([[100]]);
    expect(first.entries).toHaveLength(100);
    expect(result?.entries).toHaveLength(200);
    expect(result?.nextOffset).toBe(200);
    const last = await loadNextLeaderboardPage(result!, fetchPage, () => true);
    expect(fetchPage.mock.calls).toEqual([[100], [200]]);
    expect(last?.entries).toHaveLength(237);
    expect(last?.nextOffset).toBeNull();
  });
  it("cancels old tab/refresh requests without requesting later pages", async () => {
    let current = true;
    const fetchPage = vi.fn(async () => {
      current = false;
      return page(100, 100, 200);
    });
    expect(await loadNextLeaderboardPage(page(0, 100, 100), fetchPage, () => current)).toBeUndefined();
    expect(fetchPage).toHaveBeenCalledOnce();
  });
  it("preserves the visible page and cursor for retry when a later page fails", async () => {
    const fetchPage = vi.fn(async () => { throw new Error("network unavailable"); });
    const first = page(0, 100, 100);
    await expect(loadNextLeaderboardPage(first, fetchPage, () => true)).rejects.toThrow("network unavailable");
    expect(first.entries).toHaveLength(100);
    expect(first.nextOffset).toBe(100);
  });
  it("stops without another request when every ranker fits in the first page", async () => {
    const fetchPage = vi.fn();
    expect((await loadNextLeaderboardPage(page(0, 32, null), fetchPage, () => true))?.entries).toHaveLength(32);
    expect(fetchPage).not.toHaveBeenCalled();
  });
  it("rejects a nonadvancing cursor instead of requesting indefinitely", async () => {
    await expect(loadNextLeaderboardPage(page(0, 100, 100), async () => page(100, 100, 100), () => true)).rejects.toThrow();
  });
  it("does not fetch after cancellation and rejects gaps or empty advancing pages", async () => {
    const fetchPage = vi.fn();
    expect(await loadNextLeaderboardPage(page(0, 100, 100), fetchPage, () => false)).toBeUndefined();
    expect(fetchPage).not.toHaveBeenCalled();
    expect(() => appendLeaderboardPage(page(0, 100, 100), page(100, 30, 150))).toThrow();
    expect(() => appendLeaderboardPage(page(0, 100, 100), page(100, 0, 100))).toThrow();
  });
  it("appends ranks 101–132 and stops at the last page", () => {
    const combined = appendLeaderboardPage(page(0, 100, 100), page(100, 32, null));
    expect(combined.entries).toHaveLength(132);
    expect(combined.entries.at(-1)?.rank).toBe(132);
    expect(combined.nextOffset).toBeNull();
  });
  it("continues across more than two pages", () => {
    const second = appendLeaderboardPage(page(0, 100, 100), page(100, 100, 200));
    expect(appendLeaderboardPage(second, page(200, 37, null)).entries).toHaveLength(237);
  });
  it("rejects a page for another leaderboard or offset", () => {
    expect(() => appendLeaderboardPage(page(0, 100, 100), { ...page(100, 32, null), seasonId: "weekly_points:test" })).toThrow();
    expect(() => appendLeaderboardPage(page(0, 100, 100), page(0, 100, 100))).toThrow();
  });
  it("requests a refresh when standings changed between pages", () => {
    const next = page(100, 32, null);
    next.entries[0]!.userId = "public-99";
    expect(() => appendLeaderboardPage(page(0, 100, 100), next)).toThrow("새로고침");
  });
  it("identifies the requested board for bootstrap and tab changes", () => {
    expect(matchesLeaderboard("alltime_points", "alltime")).toBe(true);
    expect(matchesLeaderboard("daily:20260917", "daily")).toBe(true);
    expect(matchesLeaderboard("monthly_points:202609", "monthly")).toBe(true);
    expect(matchesLeaderboard("alltime_points", "daily")).toBe(false);
    expect(matchesLeaderboard("weekly_points:2026W38", "alltime")).toBe(false);
  });
  it("validates optional pagination metadata and accepts older servers", () => {
    const envelope = (payload: unknown) => ({ type: "leaderboard", sentAtUnixMs: 1, payload });
    expect(parseServerMessageEnvelope(envelope(page(100, 32, null)))).toBeDefined();
    expect(parseServerMessageEnvelope(envelope(createFallbackLeaderboard("daily", "", 0)))).toBeDefined();
    expect(parseServerMessageEnvelope(envelope({ ...page(0, 0, null), offset: -1 }))).toBeUndefined();
    expect(parseServerMessageEnvelope(envelope({ ...page(0, 0, null), nextOffset: 1.5 }))).toBeUndefined();
  });
});
