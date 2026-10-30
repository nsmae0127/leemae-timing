import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPendingIosShareReward, readPendingIosShareReward, shareForIosTicketReward } from "../../src/client/src/platform/ios/share";

const mocks = vi.hoisted(() => ({ share: vi.fn(), request: vi.fn() }));
vi.mock("../../src/client/node_modules/@capacitor/share/dist/plugin.cjs.js", () => ({ Share: { share: mocks.share } }));
vi.mock("../../src/client/src/platform/ios/native", () => ({ TimingNative: { request: mocks.request } }));
const context = { userId: "apple-user-one", dayId: "20261024" };
const claim = { source: "iosShare", dayId: context.dayId, claimId: "a".repeat(32), receiptToken: "protected_receipt_".repeat(5), rewardAmount: 1, rewardUnit: "랭킹 티켓" };

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) });
  vi.stubEnv("VITE_SHARE_URL", "https://apps.apple.com/kr/app/id6825631821");
  mocks.request.mockResolvedValue({ data: { ...claim } });
  mocks.share.mockResolvedValue({ activityType: "com.apple.UIKit.activity.Message" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe("iOS share ticket rewards", () => {
  it("retains the same receipt after native completion for a disconnected socket to retry", async () => {
    const opened = vi.fn();
    expect(await shareForIosTicketReward(context, undefined, opened)).toEqual(claim);
    expect(mocks.request).toHaveBeenCalledWith({ path: "/api/ios/share/opportunity", method: "POST" });
    expect(mocks.share).toHaveBeenCalledWith(expect.objectContaining({ url: "https://apps.apple.com/kr/app/id6825631821" }));
    expect(opened.mock.calls).toEqual([[true], [false]]);
    expect(readPendingIosShareReward(context)).toEqual(claim);
    expect(readPendingIosShareReward({ ...context, userId: "apple-user-other" })).toBeUndefined();
    expect(readPendingIosShareReward({ ...context, dayId: "20261025" })).toBeUndefined();
    clearPendingIosShareReward(context);
    expect(readPendingIosShareReward(context)).toBeUndefined();
  });
  it("does not grant or store a cancelled share", async () => {
    mocks.share.mockRejectedValue(new Error("Share canceled"));
    await expect(shareForIosTicketReward(context)).rejects.toMatchObject({ code: "cancelled" });
    expect(readPendingIosShareReward(context)).toBeUndefined();
  });
  it.each(["", "com.apple.UIKit.activity.CopyToPasteboard", "com.apple.UIKit.activity.Print"])("does not reward non-sharing activity %s", async activityType => {
    mocks.share.mockResolvedValue({ activityType });
    await expect(shareForIosTicketReward(context)).rejects.toMatchObject({ code: "noReward" });
    expect(readPendingIosShareReward(context)).toBeUndefined();
  });
  it("does not open the share sheet when the server's business day has changed", async () => {
    mocks.request.mockResolvedValue({ data: { ...claim, dayId: "20261025" } });
    await expect(shareForIosTicketReward(context)).rejects.toMatchObject({ code: "invalidReward" });
    expect(mocks.share).not.toHaveBeenCalled();
  });
  it("does not persist an old account's completion after logout aborts the action", async () => {
    const controller = new AbortController();
    mocks.share.mockImplementation(async () => { controller.abort(); return { activityType: "com.apple.UIKit.activity.Message" }; });
    await expect(shareForIosTicketReward(context, controller.signal)).rejects.toMatchObject({ code: "cancelled" });
    expect(readPendingIosShareReward(context)).toBeUndefined();
  });
  it("does not open an arbitrary URL as the rewarded app link", async () => {
    vi.stubEnv("VITE_SHARE_URL", "https://unrelated.example/");
    await expect(shareForIosTicketReward(context)).rejects.toMatchObject({ code: "invalidConfiguration" });
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
