import { Migration } from "@apps-in-toss/web-framework";
import { isAppsInTossWebView } from "./toss";

export const storageMigrationKey = "timing.storageMigration.sdk3.v1";
const timeoutMs = 3_000;
const currentOrigins = new Map([
  ["https://leemae-timing.apps.tossmini.com", "https://leemae-timing.web.tossmini.com"],
  ["https://leemae-timing.private-apps.tossmini.com", "https://leemae-timing.private-web.tossmini.com"],
]);

// Only migrate this app's persistent settings and recovery records. Never copy
// development identity/tickets/points or another application's storage keys.
const settingKeys = new Set([
  "timing_sound_enabled",
  "timing_equipped_title", "timing_mock_equipped_title",
  "timing_stars", "timing_mock_stars",
  "timing_unlocked_titles", "timing_mock_unlocked_titles",
]);
const recoveryPrefixes = [
  "timing.pendingRewardedAd.",
  "timing.pendingContactsViralReward.",
  "timing.promotion.ranking.v1:",
  "timing.storyInterstitial.v1.",
];

type OriginDump = {
  origin: string;
  localStorage: Record<string, string | null>;
  errors: readonly { storage: string; message: string }[];
};
export type StorageSnapshot = { previous: OriginDump; current: OriginDump };
type StorageLike = Pick<Storage, "getItem" | "setItem">;
type MigrationResult = "skipped" | "complete" | "retry-next-launch";

function validateDump(dump: OriginDump, expectedOrigin: string) {
  if (dump?.origin !== expectedOrigin ||
      !Array.isArray(dump.errors) ||
      dump.errors.some(error => error.storage === "localStorage") ||
      !dump.localStorage || typeof dump.localStorage !== "object" ||
      Array.isArray(dump.localStorage) ||
      Object.values(dump.localStorage).some(value => value !== null && typeof value !== "string")) {
    throw new Error("Storage snapshot is unavailable or has an unexpected origin.");
  }
}

export function mergeOriginStorage(storage: StorageLike, snapshot: StorageSnapshot, origin: string) {
  const previousOrigin = currentOrigins.get(origin);
  if (!previousOrigin) throw new Error("Unrecognized Timing storage origin.");
  // Validate both dumps before performing any writes.
  validateDump(snapshot.current, origin);
  validateDump(snapshot.previous, previousOrigin);

  for (const dump of [snapshot.current, snapshot.previous]) {
    for (const [key, value] of Object.entries(dump.localStorage)) {
      if (value === null ||
          !(settingKeys.has(key) || recoveryPrefixes.some(prefix => key.startsWith(prefix)))) continue;
      // Live storage wins over either snapshot; the current-origin snapshot
      // wins over an older-origin value. Keep receipts unchanged so existing
      // user/day validation and server-side duplicate protection still apply.
      if (storage.getItem(key) === null) storage.setItem(key, value);
    }
  }
}

export async function prepareTossStorage(options: {
  embedded?: boolean;
  origin?: string;
  storage?: StorageLike;
  readOrigins?: () => Promise<StorageSnapshot>;
  timeoutMs?: number;
} = {}): Promise<MigrationResult> {
  const embedded = options.embedded ?? isAppsInTossWebView();
  const origin = options.origin ?? (typeof window === "undefined" ? "" : window.location.origin);
  if (!embedded || !currentOrigins.has(origin)) return "skipped";

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const storage = options.storage ?? localStorage;
    if (storage.getItem(storageMigrationKey) === "complete") return "complete";
    const readOrigins = options.readOrigins ?? (() => Migration.getOriginStorage());
    const snapshot = await Promise.race([
      readOrigins(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Storage migration timed out.")), options.timeoutMs ?? timeoutMs);
      }),
    ]);
    mergeOriginStorage(storage, snapshot, origin);
    // No marker on bridge/storage failure: retry on next launch, without
    // clearing existing values. A late timed-out response never writes data.
    storage.setItem(storageMigrationKey, "complete");
    return "complete";
  } catch {
    return "retry-next-launch";
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
