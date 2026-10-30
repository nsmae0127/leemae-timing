import { registerPlugin } from "@capacitor/core";

export interface NativeSession {
  token: string;
}

export type IosAccountAction = "privacy" | "support" | "adPrivacy" | "logout" | "delete" |
  "gameCenterLeaderboard" | "gameCenterAchievements";

export const TimingNative = registerPlugin<{
  authenticate(): Promise<NativeSession>;
  request(options: { path: string; method?: string; body?: unknown }): Promise<{ data: unknown }>;
  adConsentStatus(): Promise<{ canRequestAds: boolean }>;
  gameCenter(options: { action: "initialize" | "sync" }): Promise<{ authenticated: boolean; synced?: boolean }>;
  account(options?: { action: IosAccountAction }): Promise<void>;
}>("TimingNative");

let authentication: Promise<string> | undefined;
export function createIosAuthenticationToken(): Promise<string> {
  // React StrictMode and reconnects must never open two Apple sheets.
  if (!authentication) {
    authentication = TimingNative.authenticate()
      .then(({ token }) => token)
      .catch((cause: unknown) => {
        const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
        const retryable = code === "networkUnavailable" || code === "serviceUnavailable";
        const error = new Error(retryable ? "서버에 다시 연결하고 있어요." :
          code === "signInCancelled" ? "Apple 로그인을 취소했어요. 다시 연결해 주세요." : "Apple 로그인에 실패했어요. 다시 연결해 주세요.");
        Object.assign(error, { retryable });
        throw error;
      })
      .finally(() => { authentication = undefined; });
  }
  return authentication;
}
