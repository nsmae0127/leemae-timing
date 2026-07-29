const legacyKeyPrefix = "timing_mock_";
const keyPrefix = "timing_";

const keys = {
  equippedTitle: `${keyPrefix}equipped_title`,
  stars: `${keyPrefix}stars`,
  points: `${keyPrefix}points`,
  unlockedTitles: `${keyPrefix}unlocked_titles`,
  tickets: `${legacyKeyPrefix}tickets`,
} as const;

const legacyKeys = {
  equippedTitle: `${legacyKeyPrefix}equipped_title`,
  stars: `${legacyKeyPrefix}stars`,
  points: `${legacyKeyPrefix}points`,
  unlockedTitles: `${legacyKeyPrefix}unlocked_titles`,
} as const;

export function isClientFallbackEnabled() {
  if (import.meta.env.VITE_AUTH_MODE === "toss" || import.meta.env.VITE_AUTH_MODE === "toss-qa") {
    return false;
  }
  return import.meta.env.DEV || import.meta.env.VITE_ENABLE_CLIENT_FALLBACK === "true";
}

export function readEquippedTitle() {
  return readString(keys.equippedTitle) ?? readString(legacyKeys.equippedTitle) ?? "첫 발걸음";
}

export function writeEquippedTitle(title: string) {
  writeString(keys.equippedTitle, title);
  writeString(legacyKeys.equippedTitle, title);
}

export function readStars() {
  return readJson<Record<number, number>>(keys.stars) ?? readJson<Record<number, number>>(legacyKeys.stars) ?? {};
}

export function writeStars(stars: Record<number, number>) {
  writeString(keys.stars, JSON.stringify(stars));
  writeString(legacyKeys.stars, JSON.stringify(stars));
}

export function readPoints() {
  return readNumber(keys.points) ?? readNumber(legacyKeys.points) ?? 0;
}

export function readFallbackTickets() {
  return readNumber(keys.tickets) ?? 3;
}

export function writeFallbackTickets(tickets: number) {
  writeString(keys.tickets, tickets.toString());
}

export function readUnlockedTitleIds() {
  return readJson<string[]>(keys.unlockedTitles) ??
    readJson<string[]>(legacyKeys.unlockedTitles) ??
    ["ach-firststep"];
}

export function writeUnlockedTitleIds(titleIds: string[]) {
  writeString(keys.unlockedTitles, JSON.stringify(titleIds));
  writeString(legacyKeys.unlockedTitles, JSON.stringify(titleIds));
}

export function addUnlockedTitleId(titleId: string) {
  const unlockedTitleIds = readUnlockedTitleIds();
  if (unlockedTitleIds.includes(titleId)) {
    return unlockedTitleIds;
  }

  const nextTitleIds = [...unlockedTitleIds, titleId];
  writeUnlockedTitleIds(nextTitleIds);
  return nextTitleIds;
}

function readString(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeString(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable in embedded webviews or private contexts.
  }
}

function readNumber(key: string) {
  const saved = readString(key);
  if (saved === null) return undefined;

  const parsed = Number.parseInt(saved, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readJson<T>(key: string) {
  const saved = readString(key);
  if (saved === null) return undefined;

  try {
    return JSON.parse(saved) as T;
  } catch {
    return undefined;
  }
}
