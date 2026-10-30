import type { LeaderboardPayload } from "../protocol";

export const PAGED_LEADERBOARD_PAGE_SIZE = 50;
export const isPagedLeaderboard = (id: string) => id === "alltime" || id === "stage";
export const leaderboardPageSize = (id: string) => isPagedLeaderboard(id) ? PAGED_LEADERBOARD_PAGE_SIZE : 100;

export interface LeaderboardPageError {
  message: string;
  refreshRequired: boolean;
}

export class LeaderboardChangedError extends Error {
  constructor() { super("랭킹이 변경됐어요. 새로고침해 주세요."); }
}

export function matchesLeaderboard(seasonId: string, tab: string): boolean {
  if (tab === "stage") return seasonId === "stage";
  if (tab === "alltime") return seasonId === "alltime_points";
  const prefix = tab === "daily" ? "daily:" : `${tab}_points:`;
  return seasonId.startsWith(prefix);
}

export function appendLeaderboardPage(
  current: LeaderboardPayload,
  page: LeaderboardPayload,
): LeaderboardPayload {
  if (page.seasonId !== current.seasonId || page.offset !== current.nextOffset ||
    Boolean(page.previousPeriod) !== Boolean(current.previousPeriod) ||
    current.nextOffset !== current.entries.length || !page.entries.length ||
    (page.nextOffset != null && page.nextOffset !== current.entries.length + page.entries.length)) {
    throw new LeaderboardChangedError();
  }
  const ids = new Set(current.entries.map(entry => entry.userId));
  // A settlement can change ranks between requests. Refresh instead of silently
  // hiding duplicate players or combining incompatible rank orders.
  if (page.entries.some(entry => ids.has(entry.userId)) ||
    new Set(page.entries.map(entry => entry.userId)).size !== page.entries.length ||
    (current.entries.length > 0 && page.entries[0].rank < current.entries.at(-1)!.rank)) {
    throw new LeaderboardChangedError();
  }
  return { ...page, offset: 0, entries: [...current.entries, ...page.entries] };
}

/** Fetch at most one page, retaining server ranks even when a tie spans pages. */
export async function loadNextLeaderboardPage(
  current: LeaderboardPayload,
  fetchPage: (offset: number) => Promise<LeaderboardPayload>,
  isCurrent: () => boolean,
): Promise<LeaderboardPayload | undefined> {
  if (!isCurrent()) return undefined;
  const offset = current.nextOffset;
  if (offset == null) return current;
  if (offset !== current.entries.length || offset <= 0) throw new LeaderboardChangedError();
  const next = await fetchPage(offset);
  return isCurrent() ? appendLeaderboardPage(current, next) : undefined;
}
