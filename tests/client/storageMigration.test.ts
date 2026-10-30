import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  mergeOriginStorage,
  prepareTossStorage,
  storageMigrationKey,
  type StorageSnapshot,
} from "../../src/client/src/bridge/storageMigration";

const origin = "https://leemae-timing.apps.tossmini.com";
const previousOrigin = "https://leemae-timing.web.tossmini.com";
function snapshot(current: Record<string, string | null> = {}, previous: Record<string, string | null> = {}): StorageSnapshot {
  return {
    current: { origin, localStorage: current, errors: [] },
    previous: { origin: previousOrigin, localStorage: previous, errors: [] },
  };
}
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("SDK 3 storage migration", () => {
  it("retains live values, then prefers the current-origin dump over previous values", () => {
    const storage = memoryStorage({ timing_sound_enabled: "false" });
    mergeOriginStorage(storage, snapshot(
      { timing_sound_enabled: "true", timing_equipped_title: "현재 칭호" },
      { timing_sound_enabled: "true", timing_equipped_title: "이전 칭호", timing_stars: '{"101":3}' },
    ), origin);
    expect(storage.getItem("timing_sound_enabled")).toBe("false");
    expect(storage.getItem("timing_equipped_title")).toBe("현재 칭호");
    expect(storage.getItem("timing_stars")).toBe('{"101":3}');
  });

  it.each([
    "timing.pendingRewardedAd.user1.20260910.live-id",
    "timing.pendingContactsViralReward.user1.20260910",
    "timing.promotion.ranking.v1:user1:promotion-code",
    "timing.storyInterstitial.v1.user1.20260910",
  ])("preserves the exact recovery record for %s without generating new receipts", key => {
    const storage = memoryStorage();
    const record = '{"version":1,"claimId":"original-receipt","impressionsToday":2}';
    mergeOriginStorage(storage, snapshot({}, { [key]: record }), origin);
    expect(storage.getItem(key)).toBe(record);
    mergeOriginStorage(storage, snapshot({}, { [key]: "stale" }), origin);
    expect(storage.getItem(key)).toBe(record);
  });

  it("never restores development identity, local currency, unknown keys, or a completion marker", () => {
    const storage = memoryStorage();
    mergeOriginStorage(storage, snapshot({}, {
      "timing.developmentUserId": "dev:other-user",
      timing_mock_tickets: "999",
      timing_points: "999",
      timing_mock_points: "999",
      unrelated: "secret",
      [storageMigrationKey]: "complete",
      timing_sound_enabled: null,
    }), origin);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("rejects a cross-environment dump before any writes", () => {
    const storage = memoryStorage();
    const data = snapshot({ timing_sound_enabled: "false" });
    data.previous.origin = "https://leemae-timing.private-web.tossmini.com";
    expect(() => mergeOriginStorage(storage, data, origin)).toThrow(/origin/);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("supports the matching console QR origins without reading production data", () => {
    const storage = memoryStorage();
    const data = snapshot({ timing_sound_enabled: "false" });
    data.current.origin = "https://leemae-timing.private-apps.tossmini.com";
    data.previous.origin = "https://leemae-timing.private-web.tossmini.com";
    mergeOriginStorage(storage, data, data.current.origin);
    expect(storage.getItem("timing_sound_enabled")).toBe("false");
  });

  it("does not mark migration complete on a localStorage dump error", async () => {
    const storage = memoryStorage({ timing_sound_enabled: "false" });
    const data = snapshot();
    data.previous.errors = [{ storage: "localStorage", message: "unavailable" }];
    const result = await prepareTossStorage({ embedded: true, origin, storage, readOrigins: async () => data });
    expect(result).toBe("retry-next-launch");
    expect(storage.getItem(storageMigrationKey)).toBeNull();
    expect(storage.getItem("timing_sound_enabled")).toBe("false");
  });

  it("allows errors in unused IndexedDB/OPFS stores", async () => {
    const storage = memoryStorage();
    const data = snapshot({ timing_sound_enabled: "false" });
    data.previous.errors = [{ storage: "indexedDB", message: "unavailable" }];
    expect(await prepareTossStorage({ embedded: true, origin, storage, readOrigins: async () => data })).toBe("complete");
  });

  it("runs only once after successful migration", async () => {
    const storage = memoryStorage();
    const readOrigins = vi.fn(async () => snapshot());
    const options = { embedded: true, origin, storage, readOrigins };
    expect(await prepareTossStorage(options)).toBe("complete");
    expect(await prepareTossStorage(options)).toBe("complete");
    expect(readOrigins).toHaveBeenCalledOnce();
  });

  it("retries after a bridge failure without deleting existing storage", async () => {
    const storage = memoryStorage({ timing_equipped_title: "기존 칭호" });
    const readOrigins = vi.fn<() => Promise<StorageSnapshot>>()
      .mockRejectedValueOnce(new Error("bridge unavailable"))
      .mockResolvedValueOnce(snapshot({ timing_equipped_title: "다른 칭호" }));
    const options = { embedded: true, origin, storage, readOrigins };
    expect(await prepareTossStorage(options)).toBe("retry-next-launch");
    expect(storage.getItem(storageMigrationKey)).toBeNull();
    expect(await prepareTossStorage(options)).toBe("complete");
    expect(storage.getItem("timing_equipped_title")).toBe("기존 칭호");
  });

  it("does not mark a partial/quota-failed write complete", async () => {
    const storage = memoryStorage();
    storage.setItem.mockImplementation(() => { throw new Error("QuotaExceededError"); });
    expect(await prepareTossStorage({
      embedded: true, origin, storage,
      readOrigins: async () => snapshot({ timing_sound_enabled: "false" }),
    })).toBe("retry-next-launch");
    expect(storage.getItem(storageMigrationKey)).toBeNull();
  });

  it("bounds startup delay and ignores a late response after the app has started", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    let resolve!: (value: StorageSnapshot) => void;
    const readOrigins = () => new Promise<StorageSnapshot>(done => { resolve = done; });
    const pending = prepareTossStorage({ embedded: true, origin, storage, readOrigins, timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toBe("retry-next-launch");
    resolve(snapshot({ timing_sound_enabled: "false" }));
    await Promise.resolve();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it.each([
    { embedded: false, origin },
    { embedded: true, origin: "http://localhost:5173" },
    { embedded: true, origin: "https://other-app.apps.tossmini.com" },
  ])("skips unrelated environments: %s", async environment => {
    const readOrigins = vi.fn(async () => snapshot());
    expect(await prepareTossStorage({ ...environment, readOrigins })).toBe("skipped");
    expect(readOrigins).not.toHaveBeenCalled();
  });

  it("finishes migration before React mounts and can persist initial/default state", () => {
    const main = readFileSync(new URL("../../src/client/src/main.tsx", import.meta.url), "utf8");
    expect(main.indexOf("await prepareTossStorage()")).toBeLessThan(main.indexOf("createRoot(document"));
  });
});
