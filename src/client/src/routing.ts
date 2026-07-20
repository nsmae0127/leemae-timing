export const RANKING_PROMOTION_ENTRY_PATH = "/ranking";

export function isRankingPromotionEntryPath(pathname: string): boolean {
  const normalized = `/${pathname.trim()}`
    .replace(/\/+/g, "/")
    .replace(/\/$/, "")
    .toLowerCase();
  return normalized === RANKING_PROMOTION_ENTRY_PATH;
}
