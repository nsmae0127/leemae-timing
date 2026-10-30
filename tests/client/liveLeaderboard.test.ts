import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isNewDailyLeaderboardEntry, mergeLeaderboardRefresh, shouldRefreshLiveLeaderboard } from "../../src/client/src/game/liveLeaderboard";
import { RankingBoard } from "../../src/client/src/components/RankingBoard";
import { parseServerMessageEnvelope, type LeaderboardPayload } from "../../src/client/src/protocol";
const board = (ids = ["a", "b", "c"]): LeaderboardPayload => ({
  live: true, seasonId: "daily:20261028", dayId: "20261028", revision: "v1", rankChangeBasis: "previousRefresh",
  periodStartsAtUnixMs: Date.parse("2026-10-28T00:00:00+09:00"), seasonEndsAtUnixMs: Date.parse("2026-10-29T00:00:00+09:00"), generatedAtUnixMs: 1,
  currentPlayerRank: 110, currentPlayerScore: 300,
  entries: ids.map((userId, i) => ({ rank: i + 1, userId, displayName: userId, isCurrentUser: false, scoreMs: i, achievedAtUnixMs: 1, tier: "gold" })),
});
describe("live ranking refresh", () => {
  it("compares consecutive daily refreshes, including a player outside the visible list", () => {
    const first = mergeLeaderboardRefresh(undefined, board());
    expect(first.entries.every(e => e.rankDelta === null && !e.isNew)).toBe(true);
    const second = mergeLeaderboardRefresh(first, { ...board(["b", "d", "a"]), currentPlayerRank: 108, revision: "v2" });
    expect(second.entries.map(e => [e.rankDelta, e.isNew])).toEqual([[1, false], [null, true], [-2, false]]);
    expect(second.currentPlayerRankDelta).toBe(2);
    const unchanged = mergeLeaderboardRefresh(second, { ...second, entries: [], unchanged: true });
    expect(unchanged.entries.map(e => e.rankDelta)).toEqual([0, 0, 0]);
    expect(unchanged.currentPlayerRankDelta).toBe(0);
  });
  it("resets daily comparisons after midnight or reconnect and rejects stale revision reuse", () => {
    const first = board();
    const next = mergeLeaderboardRefresh(first, { ...board(), seasonId: "daily:20261029" });
    expect(next.entries.every(e => e.previousRank === null && !e.isNew)).toBe(true);
    expect(mergeLeaderboardRefresh({ ...first, rankChangeBasis: "none" }, board()).currentPlayerRankDelta).toBeNull();
    expect(() => mergeLeaderboardRefresh(first, { ...board(), revision: "other", unchanged: true })).toThrow();
  });
  it("retains server-owned yesterday comparisons across unchanged weekly updates", () => {
    const weekly: LeaderboardPayload = { ...board(), seasonId: "weekly_points:20261026", rankChangeBasis: "previousDay" };
    weekly.entries[0] = { ...weekly.entries[0], previousRank: 4, rankDelta: 3 };
    const next = mergeLeaderboardRefresh(weekly, { ...weekly, entries: [], unchanged: true });
    expect(next.entries[0].rankDelta).toBe(3);
    expect(next.entries).toBe(weekly.entries);
  });
  it("shows a confirmed first registration after bootstrap replaces the daily comparison", () => {
    const registered = board();
    registered.currentPlayerRank = 1;
    registered.entries[0].isCurrentUser = true;
    const bootstrap = { ...registered, live: undefined, rankChangeBasis: undefined };
    const first = mergeLeaderboardRefresh(bootstrap, registered, registered.seasonId);
    expect(first.currentPlayerIsNew).toBe(true);
    expect(first.currentPlayerRankDelta).toBeNull();
    expect(first.entries.map(entry => entry.isNew)).toEqual([true, false, false]);
    expect(first.entries[0].previousRank).toBeNull();

    const refresh = mergeLeaderboardRefresh(first, { ...registered, unchanged: true, entries: [] });
    expect(refresh.currentPlayerIsNew).toBe(false);
    expect(refresh.entries[0].isNew).toBe(false);
    expect(refresh.currentPlayerRankDelta).toBe(0);
  });
  it("handles first registration before any live snapshot and outside the visible list", () => {
    const incoming = board();
    const first = mergeLeaderboardRefresh(undefined, incoming, incoming.seasonId);
    expect(first.currentPlayerRank).toBe(110);
    expect(first.currentPlayerIsNew).toBe(true);
    expect(first.entries.every(entry => !entry.isNew)).toBe(true);
    const stale = mergeLeaderboardRefresh(undefined, { ...incoming, currentPlayerRank: null }, incoming.seasonId);
    expect(stale.currentPlayerIsNew).toBe(false);
    const nextDay = mergeLeaderboardRefresh(undefined, { ...incoming, seasonId: "daily:20261029" }, incoming.seasonId);
    expect(nextDay.currentPlayerIsNew).toBe(false);
  });
  it("requires the server to confirm an actual first ranked daily registration", () => {
    const result = { seasonId: "20261026", gameMode: "daily", isRankedAttempt: true, leaderboardRecorded: true,
      leaderboardRank: 3, previousLeaderboardRank: null };
    expect(isNewDailyLeaderboardEntry(result)).toBe(true);
    for (const change of [
      { leaderboardRecorded: false }, { isRankedAttempt: false }, { leaderboardRank: null },
      { previousLeaderboardRank: 4 }, { gameMode: "story" }, { gameMode: undefined },
    ]) expect(isNewDailyLeaderboardEntry({ ...result, ...change })).toBe(false);
  });
  const active = { ios: true, rankingOpen: true, visible: true, nativeActive: true, connected: true, pending: false, previousPeriod: false, tab: "weekly" };
  it("refreshes only an active, visible iOS ranking screen", () => {
    expect(shouldRefreshLiveLeaderboard(active)).toBe(true);
    for (const key of ["ios", "rankingOpen", "visible", "nativeActive", "connected"] as const)
      expect(shouldRefreshLiveLeaderboard({ ...active, [key]: false })).toBe(false);
    for (const change of [{ pending: true }, { previousPeriod: true }, { tab: "alltime" }, { tab: "stage" }])
      expect(shouldRefreshLiveLeaderboard({ ...active, ...change })).toBe(false);
  });
  it("accepts additive camelCase fields and legacy responses, rejecting invalid movement data", () => {
    const parse = (payload: LeaderboardPayload) => parseServerMessageEnvelope({ type: "leaderboard", sentAtUnixMs: 1, payload });
    expect(parse(board())).toBeDefined();
    const legacy = board(); delete legacy.live; delete legacy.rankChangeBasis; delete legacy.revision;
    expect(parse(legacy)).toBeDefined();
    expect(parse({ ...board(), rankChangeBasis: "yesterday" as never })).toBeUndefined();
    const invalid = board(); Object.assign(invalid.entries[0], { rankDelta: "2" });
    expect(parse(invalid)).toBeUndefined();
  });
});

describe("ranking movement presentation", () => {
  const props = { ios: true, tab: "weekly" as const, stageEnabled: true, loading: false, serverReady: true,
    policyAvailable: true, policyOpen: false, summary: { value: "240점", rank: 3 }, previousPeriod: false, liveAvailable: true,
    onTab() {}, onPreviousPeriod() {}, onRefresh() {}, onOpenPolicy() {}, onClose() {}, titleColor: () => "#fff" };
  it("shows accessible up/down/new/unchanged states without an expected-score item", () => {
    const weekly = { ...board(["a", "b", "c", "d"]), seasonId: "weekly_points:20261026", rankChangeBasis: "previousDay" as const };
    weekly.entries = weekly.entries.map((e, i) => ({ ...e, rankDelta: [2, -1, 0, null][i], isNew: i === 3 }));
    const html = renderToStaticMarkup(createElement(RankingBoard, { ...props, board: weekly }));
    for (const text of ["↑2", "↓1", "NEW", "순위 변동 없음", "등락은 전날 마감 대비", "지난주 보기"]) expect(html).toContain(text);
    expect(html).not.toContain("예상 점수");
    expect(html).toContain('aria-label="2계단 상승"');
    const oldPeriod = renderToStaticMarkup(createElement(RankingBoard, { ...props, previousPeriod: true, board: { ...weekly, previousPeriod: true, rankChangeBasis: "none" } }));
    expect(oldPeriod).toContain("마감된 기간의 최종 순위");
    expect(oldPeriod).not.toContain("↑2");
  });
  it("does not show another tab's stale results or new controls in Toss", () => {
    expect(renderToStaticMarkup(createElement(RankingBoard, { ...props, board: board(["stale-user"]) }))).not.toContain("stale-user");
    const html = renderToStaticMarkup(createElement(RankingBoard, { ...props, ios: false, board: { ...board(), seasonId: "weekly_points:20261026" } }));
    expect(html).toContain("실시간 랭킹");
    expect(html).not.toContain("지난주 보기");
    expect(html).not.toContain("전날 마감 대비");
  });
});
