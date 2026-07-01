import { getOperationalEnvironment, getUserKeyForGame, share } from "@apps-in-toss/web-framework";

const developmentUserKey = "timing.developmentUserId";
const randomAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export type AppsInTossRuntime = "toss" | "sandbox" | "browser";

type AppsInTossGameUserKeyToken = {
  scheme: "appsInTossGameUserKey";
  hash: string;
  runtime: AppsInTossRuntime;
  issuedAtUnixMs: number;
};

type AppsInTossWindow = Window &
  typeof globalThis & {
    ReactNativeWebView?: {
      postMessage: (message: string) => void;
    };
  };

export function isAppsInTossWebView(): boolean {
  if (typeof window === "undefined") return false;
  return typeof (window as AppsInTossWindow).ReactNativeWebView?.postMessage === "function";
}

export function getAppsInTossRuntime(): AppsInTossRuntime {
  if (!isAppsInTossWebView()) return "browser";

  try {
    return getOperationalEnvironment();
  } catch {
    return "browser";
  }
}

export async function createAuthenticationToken(): Promise<string> {
  if (import.meta.env.VITE_DEV_AUTH_TOKEN) {
    return import.meta.env.VITE_DEV_AUTH_TOKEN;
  }

  if (import.meta.env.VITE_AUTH_MODE === "toss") {
    return createAppsInTossGameUserKeyToken();
  }

  let userId = localStorage.getItem(developmentUserKey);
  if (!userId) {
    userId = `web-${createRandomId(12)}`;
    localStorage.setItem(developmentUserKey, userId);
  }

  return `dev:${userId}`;
}

async function createAppsInTossGameUserKeyToken(): Promise<string> {
  if (!isAppsInTossWebView()) {
    throw new Error("토스 사용자 인증은 앱인토스 WebView 안에서만 사용할 수 있습니다.");
  }

  const result = await getUserKeyForGame();
  if (!result) {
    throw new Error("토스 앱 버전이 낮아 사용자 식별키를 받을 수 없습니다. 토스 앱 업데이트가 필요합니다.");
  }

  if (result === "INVALID_CATEGORY") {
    throw new Error("앱인토스 콘솔에서 게임 카테고리 설정을 확인해 주세요.");
  }

  if (result === "ERROR") {
    throw new Error("토스 사용자 식별키를 가져오지 못했습니다.");
  }

  if (result.type !== "HASH" || result.hash.trim().length === 0) {
    throw new Error("토스 사용자 식별키 응답이 올바르지 않습니다.");
  }

  const token: AppsInTossGameUserKeyToken = {
    scheme: "appsInTossGameUserKey",
    hash: result.hash,
    runtime: getAppsInTossRuntime(),
    issuedAtUnixMs: Date.now(),
  };

  return JSON.stringify(token);
}

export async function shareResult(scoreMs: number, rank?: number): Promise<void> {
  const rankText = rank ? ` 주간 ${rank}위!` : "";
  await shareMessage(withShareUrl(`타이밍에서 ${scoreMs.toFixed(3)}ms 오차를 기록했어요.${rankText}`));
}

export async function shareForTicketReward(): Promise<string> {
  if (import.meta.env.VITE_AUTH_MODE === "toss") {
    throw new Error("운영 공유 보상은 서버 검증 콜백 연동 후 활성화해야 합니다.");
  }

  await shareMessage(withShareUrl("타이밍에서 내 감각으로 목표 시간을 맞춰보세요."));
  return createDevelopmentShareReceipt();
}

export function createDevelopmentShareReceipt(): string {
  if (import.meta.env.VITE_AUTH_MODE === "toss") {
    throw new Error("운영 공유 보상은 서버 검증 콜백 연동 후 활성화해야 합니다.");
  }

  return `dev-share:${createRandomId(32)}`;
}

function createRandomId(length: number): string {
  const cryptoApi = typeof crypto !== "undefined" ? crypto : undefined;
  const bytes = new Uint8Array(length);

  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let value = "";
  for (const byte of bytes) {
    value += randomAlphabet[byte % randomAlphabet.length];
  }

  return value;
}

function withShareUrl(message: string) {
  return `${message}\n${resolveShareUrl()}`;
}

function resolveShareUrl() {
  const configuredUrl = import.meta.env.VITE_SHARE_URL?.trim();
  if (configuredUrl) return configuredUrl;

  if (typeof window !== "undefined" && window.location.origin.startsWith("http")) {
    return window.location.origin;
  }

  return "https://client-five-sepia-27.vercel.app";
}

async function shareMessage(message: string): Promise<void> {
  if (isAppsInTossWebView()) {
    await share({ message });
    return;
  }

  if (navigator.share) {
    await navigator.share({ text: message });
    return;
  }

  if (navigator.clipboard) {
    await navigator.clipboard.writeText(message);
    return;
  }

  throw new Error("공유 기능을 사용할 수 없는 브라우저입니다.");
}
