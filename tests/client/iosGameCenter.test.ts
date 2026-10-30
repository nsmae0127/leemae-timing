import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGameCenterSync } from "../../src/client/src/platform/ios/gameCenterSync";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("waits until the game is idle and coalesces rapid results", async () => {
  const sync = vi.fn().mockResolvedValue({});
  const controller = createGameCenterSync(sync, () => Date.now());
  controller.request();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sync).not.toHaveBeenCalled();
  controller.setIdle(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).toHaveBeenCalledTimes(1);
  controller.request(); controller.request(); controller.request();
  await vi.advanceTimersByTimeAsync(14_999);
  expect(sync).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(sync.mock.calls).toEqual([[], []]);
  controller.dispose();
});

it("pauses a queued retry when play resumes or the app is backgrounded", async () => {
  const sync = vi.fn().mockResolvedValue({});
  const controller = createGameCenterSync(sync, () => Date.now());
  controller.setIdle(true); controller.request();
  await vi.advanceTimersByTimeAsync(0);
  controller.request(); controller.setIdle(false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sync).toHaveBeenCalledTimes(1);
  controller.setIdle(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).toHaveBeenCalledTimes(2);
  controller.dispose();
});

it("keeps a new result received during an in-flight sync without concurrent requests", async () => {
  let finish!: () => void;
  const sync = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue({});
  const controller = createGameCenterSync(sync, () => Date.now());
  controller.setIdle(true); controller.request();
  await vi.advanceTimersByTimeAsync(0);
  controller.request();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sync).toHaveBeenCalledTimes(1);
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).toHaveBeenCalledTimes(2);
  controller.dispose();
});

it("retries network failures with a bound and allows a later result to retry again", async () => {
  const sync = vi.fn().mockRejectedValue(new Error("offline"));
  const controller = createGameCenterSync(sync, () => Date.now());
  controller.setIdle(true); controller.request();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(sync).toHaveBeenCalledTimes(3);
  sync.mockResolvedValue({});
  controller.request();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).toHaveBeenCalledTimes(4);
  controller.dispose();
});

it("does not repeatedly ask Game Center to log in when it is unavailable", async () => {
  const sync = vi.fn().mockResolvedValue({ authenticated: false, synced: false });
  const controller = createGameCenterSync(sync, () => Date.now());
  controller.setIdle(true); controller.request();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(sync).toHaveBeenCalledTimes(1);
  controller.dispose();
});

it("never reschedules after disposal, including an in-flight rejection", async () => {
  let fail!: (error: Error) => void;
  const sync = vi.fn().mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  const controller = createGameCenterSync(sync, () => Date.now());
  controller.setIdle(true); controller.request();
  await vi.advanceTimersByTimeAsync(0);
  controller.request(); controller.dispose(); fail(new Error("offline"));
  await vi.advanceTimersByTimeAsync(300_000);
  expect(sync).toHaveBeenCalledTimes(1);
});
