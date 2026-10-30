import { afterEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock("../../src/client/node_modules/@capacitor/core/dist/index.cjs.js", () => ({ registerPlugin: () => native }));
afterEach(() => { vi.resetAllMocks(); vi.resetModules(); });

it.each(["networkUnavailable", "serviceUnavailable"])("retries transient native authentication failure %s and reuses the saved session", async code => {
  native.authenticate.mockRejectedValueOnce({ code }).mockResolvedValueOnce({ token: "saved-session" });
  const { createIosAuthenticationToken } = await import("../../src/client/src/platform/ios/native");
  await expect(createIosAuthenticationToken()).rejects.toMatchObject({ retryable: true });
  await expect(createIosAuthenticationToken()).resolves.toBe("saved-session");
  expect(native.authenticate).toHaveBeenCalledTimes(2);
});

it.each(["signInCancelled", "signInFailed", undefined])("does not reopen Apple login automatically for %s", async code => {
  native.authenticate.mockRejectedValueOnce({ code });
  const { createIosAuthenticationToken } = await import("../../src/client/src/platform/ios/native");
  await expect(createIosAuthenticationToken()).rejects.toMatchObject({ retryable: false });
  expect(native.authenticate).toHaveBeenCalledTimes(1);
});

it("shares an in-flight native login between concurrent reconnects", async () => {
  let finish!: (result: { token: string }) => void;
  native.authenticate.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { createIosAuthenticationToken } = await import("../../src/client/src/platform/ios/native");
  const first = createIosAuthenticationToken();
  const second = createIosAuthenticationToken();
  expect(first).toBe(second);
  expect(native.authenticate).toHaveBeenCalledTimes(1);
  finish({ token: "saved-session" });
  await expect(first).resolves.toBe("saved-session");
});
