import type { LeaderboardPayload, RoundResultPayload } from "../protocol";

export const isLiveLeaderboardTab = (id: string) => id === "daily" || id === "weekly" || id === "monthly";

export function isNewDailyLeaderboardEntry(result: Pick<RoundResultPayload,
  "gameMode" | "isRankedAttempt" | "leaderboardRecorded" | "leaderboardRank" | "previousLeaderboardRank">) {
  return result.gameMode === "daily" && result.isRankedAttempt && result.leaderboardRecorded &&
    result.leaderboardRank != null && result.previousLeaderboardRank == null;
}

export function mergeLeaderboardRefresh(previous: LeaderboardPayload | undefined,
  incoming: LeaderboardPayload, newDailyEntrySeasonId?: string): LeaderboardPayload {
  const samePeriod = previous?.seasonId === incoming.seasonId &&
    Boolean(previous?.previousPeriod) === Boolean(incoming.previousPeriod);
  if (incoming.unchanged && (!samePeriod || !previous || previous.revision !== incoming.revision)) {
    throw new Error("랭킹 정보를 다시 불러와 주세요.");
  }
  const next = { ...incoming, entries: incoming.unchanged ? previous!.entries : incoming.entries };
  if (incoming.rankChangeBasis !== "previousRefresh") return next;
  const comparable = samePeriod && previous?.rankChangeBasis === "previousRefresh";
  // A post-round bootstrap can replace the last live snapshot. Preserve a
  // server-confirmed first registration until the player sees the daily board.
  const newlyRegistered = newDailyEntrySeasonId === incoming.seasonId && next.currentPlayerRank != null;
  const oldRanks = new Map(comparable ? previous.entries.map(entry => [entry.userId, entry.rank]) : []);
  return {
    ...next,
    currentPlayerPreviousRank: !newlyRegistered && comparable ? previous.currentPlayerRank : null,
    currentPlayerRankDelta: !newlyRegistered && comparable && previous.currentPlayerRank != null && next.currentPlayerRank != null
      ? previous.currentPlayerRank - next.currentPlayerRank : null,
    currentPlayerIsNew: newlyRegistered || Boolean(comparable && previous.currentPlayerRank == null && next.currentPlayerRank != null),
    entries: next.entries.map(entry => {
      const firstRegistration = newlyRegistered && entry.isCurrentUser;
      const previousRank = firstRegistration ? undefined : oldRanks.get(entry.userId);
      return { ...entry, previousRank: previousRank ?? null,
        rankDelta: previousRank == null ? null : previousRank - entry.rank,
        isNew: firstRegistration || Boolean(comparable && previousRank == null) };
    }),
  };
}

export function shouldRefreshLiveLeaderboard(state: {
  ios: boolean; rankingOpen: boolean; visible: boolean; nativeActive: boolean;
  connected: boolean; pending: boolean; tab: string; previousPeriod: boolean;
}) {
  return state.ios && state.rankingOpen && state.visible && state.nativeActive && state.connected &&
    !state.pending && !state.previousPeriod && isLiveLeaderboardTab(state.tab);
}
