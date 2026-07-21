import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPendingContactsViralRewardClaim,
  createDevelopmentShareReceipt,
  readPendingContactsViralRewardClaim,
  type ShareRewardRecoveryContext,
} from "../../src/client/src/bridge/toss";

const moduleId = "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd";
const pendingKeyPrefix = "timing.pendingContactsViralReward";
const claimId = "0123456789abcdef0123456789abcdef";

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

function pendingKey(context: ShareRewardRecoveryContext): string {
  return `${pendingKeyPrefix}.${encodeURIComponent(context.userId)}.${context.dayId}`;
}

function createStoredRecord(
  context: ShareRewardRecoveryContext,
  overrides: {
    moduleId?: string;
    claimDayId?: string;
    claimId?: string;
    receiptToken?: string;
    rewardAmount?: number;
    rewardUnit?: string;
    source?: string;
  } = {},
): string {
  const storedClaimId = overrides.claimId ?? claimId;
  return JSON.stringify({
    moduleId: overrides.moduleId ?? moduleId,
    claim: {
      source: overrides.source ?? "contactsViral",
      dayId: overrides.claimDayId ?? context.dayId,
      claimId: storedClaimId,
      receiptToken: overrides.receiptToken ?? `contacts-viral:${storedClaimId}`,
      rewardAmount: overrides.rewardAmount ?? 1,
      rewardUnit: overrides.rewardUnit ?? "랭킹 티켓",
    },
  });
}

describe("contactsViral pending reward state", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    vi.stubGlobal("localStorage", storage);
    vi.stubEnv("VITE_AUTH_MODE", "toss");
    vi.stubEnv("VITE_CONTACTS_VIRAL_MODULE_ID", moduleId);
  });

  it("isolates pending claims by authenticated user and server-provided day", () => {
    const first = { userId: "toss-user-1", dayId: "20260719" };
    const otherUser = { userId: "toss-user-2", dayId: "20260719" };
    const otherDay = { userId: "toss-user-1", dayId: "20260720" };

    storage.setItem(pendingKey(first), createStoredRecord(first, {
      claimId: "11111111111111111111111111111111",
    }));
    storage.setItem(pendingKey(otherUser), createStoredRecord(otherUser, {
      claimId: "22222222222222222222222222222222",
    }));
    storage.setItem(pendingKey(otherDay), createStoredRecord(otherDay, {
      claimId: "33333333333333333333333333333333",
    }));

    expect(readPendingContactsViralRewardClaim(first)?.claimId)
      .toBe("11111111111111111111111111111111");
    expect(readPendingContactsViralRewardClaim(otherUser)?.claimId)
      .toBe("22222222222222222222222222222222");
    expect(readPendingContactsViralRewardClaim(otherDay)?.claimId)
      .toBe("33333333333333333333333333333333");
  });

  it.each([
    ["malformed JSON", "{broken-json"],
    ["different module", createStoredRecord(
      { userId: "toss-user-1", dayId: "20260719" },
      { moduleId: "11111111-1111-4111-8111-111111111111" },
    )],
    ["different claim day", createStoredRecord(
      { userId: "toss-user-1", dayId: "20260719" },
      { claimDayId: "20260720" },
    )],
    ["invalid claim ID", createStoredRecord(
      { userId: "toss-user-1", dayId: "20260719" },
      { claimId: "not-a-claim-id", receiptToken: "contacts-viral:not-a-claim-id" },
    )],
    ["mismatched receipt", createStoredRecord(
      { userId: "toss-user-1", dayId: "20260719" },
      { receiptToken: "contacts-viral:ffffffffffffffffffffffffffffffff" },
    )],
    ["reward above the daily limit", createStoredRecord(
      { userId: "toss-user-1", dayId: "20260719" },
      { rewardAmount: 6 },
    )],
  ])("deletes a %s pending record instead of recovering it", (_label, serialized) => {
    const context = { userId: "toss-user-1", dayId: "20260719" };
    const key = pendingKey(context);
    storage.setItem(key, serialized);

    expect(readPendingContactsViralRewardClaim(context)).toBeUndefined();
    expect(storage.getItem(key)).toBeNull();
  });

  it("clears only the exact user and server-day context", () => {
    const selected = { userId: "toss-user-1", dayId: "20260719" };
    const otherUser = { userId: "toss-user-2", dayId: "20260719" };
    const otherDay = { userId: "toss-user-1", dayId: "20260720" };

    for (const context of [selected, otherUser, otherDay]) {
      storage.setItem(pendingKey(context), createStoredRecord(context));
    }

    clearPendingContactsViralRewardClaim(selected);

    expect(readPendingContactsViralRewardClaim(selected)).toBeUndefined();
    expect(readPendingContactsViralRewardClaim(otherUser)).toBeDefined();
    expect(readPendingContactsViralRewardClaim(otherDay)).toBeDefined();
    expect(storage.length).toBe(2);
  });

  it("recovers a batched five-ticket claim without changing its idempotency key", () => {
    const context = { userId: "toss-user-1", dayId: "20260719" };
    storage.setItem(pendingKey(context), createStoredRecord(context, {
      rewardAmount: 5,
    }));

    expect(readPendingContactsViralRewardClaim(context)).toMatchObject({
      claimId,
      receiptToken: `contacts-viral:${claimId}`,
      rewardAmount: 5,
    });
  });
});

describe("development share reward receipts", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_AUTH_MODE", "development");
  });

  it("creates a distinct receipt for each verified QA share", () => {
    const first = createDevelopmentShareReceipt();
    const second = createDevelopmentShareReceipt();

    expect(first).toMatch(/^dev-share:[A-Za-z0-9._-]{32}$/);
    expect(second).toMatch(/^dev-share:[A-Za-z0-9._-]{32}$/);
    expect(second).not.toBe(first);
  });
});
