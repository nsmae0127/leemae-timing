/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SERVER_WS_URL?: string;
  readonly VITE_AUTH_MODE?: "development" | "toss-qa" | "toss" | "apple";
  readonly VITE_PLATFORM?: "toss" | "ios";
  readonly VITE_IOS_REWARDED_AD_ID?: string;
  readonly VITE_IOS_INTERSTITIAL_AD_ID?: string;
  readonly VITE_IOS_TEST_ADS?: string;
  readonly VITE_DEV_AUTH_TOKEN?: string;
  readonly VITE_ENABLE_CLIENT_FALLBACK?: "true" | "false";
  readonly VITE_SHARE_URL?: string;
  readonly VITE_CONTACTS_VIRAL_MODULE_ID?: string;
  readonly VITE_RANKING_PROMOTION_ENABLED?: "true" | "false";
  readonly VITE_RANKING_PROMOTION_CODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __TIMING_APP_VERSION__: string;
declare const __TIMING_IOS_SIMULATOR__: boolean;
