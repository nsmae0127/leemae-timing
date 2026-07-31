import {
  loadFullScreenAd,
  showFullScreenAd,
} from "@apps-in-toss/web-framework";

export const AIT_TEST_INTERSTITIAL_AD_GROUP_ID =
  "ait-ad-test-interstitial-id";

const defaultLoadTimeoutMs = 30_000;
const defaultShowTimeoutMs = 120_000;
const defaultUnavailableReloadDelayMs = 1_500;

export type StoryInterstitialAdStatus =
  | "disabled"
  | "unavailable"
  | "idle"
  | "loading"
  | "ready"
  | "showing";
export type StoryInterstitialAdPhase = "load" | "show";
export type StoryInterstitialAdShowResult =
  | "shown"
  | "dismissed"
  | "failed"
  | "skipped";
export type StoryInterstitialAdLifecycleEvent =
  | "load_started"
  | "load_succeeded"
  | "load_failed"
  | "show_requested"
  | "impression"
  | "dismissed"
  | "show_failed";

type LoadAdEvent = { type: "loaded" };
type ShowAdEvent =
  | { type: "requested" }
  | { type: "show" }
  | { type: "impression" }
  | { type: "clicked" }
  | { type: "dismissed" }
  | { type: "failedToShow" }
  | {
      type: "userEarnedReward";
      data: { unitType: string; unitAmount: number };
    };

type LoadAdBridge = {
  (params: {
    options: { adGroupId: string };
    onEvent: (event: LoadAdEvent) => void;
    onError: (error: Error) => void;
  }): () => void;
  isSupported: () => boolean;
};

type ShowAdBridge = {
  (params: {
    options: { adGroupId: string };
    onEvent: (event: ShowAdEvent) => void;
    onError: (error: Error) => void;
  }): () => void;
  isSupported: () => boolean;
};

export interface StoryInterstitialAdControllerOptions {
  adGroupId?: string;
  loadAd?: LoadAdBridge;
  showAd?: ShowAdBridge;
  loadTimeoutMs?: number;
  showTimeoutMs?: number;
  unavailableReloadDelayMs?: number;
  onDiagnostic?: (phase: StoryInterstitialAdPhase, error: unknown) => void;
  onLifecycleEvent?: (event: StoryInterstitialAdLifecycleEvent) => void;
}

export class StoryInterstitialAdController {
  private readonly adGroupId?: string;
  private readonly loadAd: LoadAdBridge;
  private readonly showAd: ShowAdBridge;
  private readonly loadTimeoutMs: number;
  private readonly showTimeoutMs: number;
  private readonly unavailableReloadDelayMs: number;
  private readonly onDiagnostic?: (
    phase: StoryInterstitialAdPhase,
    error: unknown,
  ) => void;
  private readonly onLifecycleEvent?: (
    event: StoryInterstitialAdLifecycleEvent,
  ) => void;
  private readonly listeners = new Set<() => void>();

  private status: StoryInterstitialAdStatus;
  private loadCleanup?: () => void;
  private showCleanup?: () => void;
  private loadTimeout?: ReturnType<typeof setTimeout>;
  private showTimeout?: ReturnType<typeof setTimeout>;
  private unavailableReloadTimeout?: ReturnType<typeof setTimeout>;
  private settleActiveShow?: (result: StoryInterstitialAdShowResult) => void;
  private nativeLifecycleCompletion: Promise<void> = Promise.resolve();
  private resolveNativeLifecycle?: () => void;
  private unavailableReloadAttempted = false;
  private disposed = false;

  constructor(options: StoryInterstitialAdControllerOptions = {}) {
    this.adGroupId = normalizeAdGroupId(options.adGroupId);
    this.loadAd = options.loadAd ?? (loadFullScreenAd as LoadAdBridge);
    this.showAd = options.showAd ?? (showFullScreenAd as ShowAdBridge);
    this.loadTimeoutMs = normalizePositiveInteger(
      options.loadTimeoutMs,
      defaultLoadTimeoutMs,
    );
    this.showTimeoutMs = normalizePositiveInteger(
      options.showTimeoutMs,
      defaultShowTimeoutMs,
    );
    this.unavailableReloadDelayMs = normalizePositiveInteger(
      options.unavailableReloadDelayMs,
      defaultUnavailableReloadDelayMs,
    );
    this.onDiagnostic = options.onDiagnostic;
    this.onLifecycleEvent = options.onLifecycleEvent;
    this.status =
      this.adGroupId && this.isBridgeSupported() ? "idle" : "disabled";
  }

  get currentStatus(): StoryInterstitialAdStatus {
    return this.status;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  preload(): boolean {
    if (this.disposed || this.status !== "idle" || !this.adGroupId) {
      return false;
    }

    this.status = "loading";
    this.notify();
    this.reportLifecycle("load_started");
    this.loadTimeout = setTimeout(() => {
      if (this.disposed || this.status !== "loading") return;
      this.cleanupLoad();
      this.status = "unavailable";
      this.reportLifecycle("load_failed");
      this.onDiagnostic?.(
        "load",
        new Error("Story interstitial ad load timed out."),
      );
      this.notify();
    }, this.loadTimeoutMs);

    try {
      const unregister = this.loadAd({
        options: { adGroupId: this.adGroupId },
        onEvent: event => {
          if (
            this.disposed ||
            this.status !== "loading" ||
            event.type !== "loaded"
          ) {
            return;
          }
          this.clearLoadTimeout();
          this.status = "ready";
          this.unavailableReloadAttempted = false;
          this.reportLifecycle("load_succeeded");
          this.notify();
        },
        onError: error => {
          if (this.disposed || this.status !== "loading") return;
          this.cleanupLoad();
          this.status = "unavailable";
          this.reportLifecycle("load_failed");
          this.onDiagnostic?.("load", error);
          this.notify();
        },
      });
      if (this.disposed || this.status !== "loading") {
        safelyCleanup(unregister);
      } else {
        this.loadCleanup = unregister;
      }
      return true;
    } catch (error) {
      this.cleanupLoad();
      this.status = "unavailable";
      this.reportLifecycle("load_failed");
      this.onDiagnostic?.("load", error);
      this.notify();
      return false;
    }
  }

  retryUnavailableOnce(): boolean {
    if (
      this.disposed ||
      this.status !== "unavailable" ||
      this.unavailableReloadAttempted ||
      !this.adGroupId
    ) {
      return false;
    }

    this.unavailableReloadAttempted = true;
    this.unavailableReloadTimeout = setTimeout(() => {
      this.unavailableReloadTimeout = undefined;
      if (this.disposed || this.status !== "unavailable") return;
      this.status = "idle";
      this.notify();
      this.preload();
    }, this.unavailableReloadDelayMs);
    return true;
  }

  waitForNativeLifecycle(): Promise<void> {
    return this.nativeLifecycleCompletion;
  }

  showIfReady(): Promise<StoryInterstitialAdShowResult> {
    if (this.disposed || this.status !== "ready" || !this.adGroupId) {
      return Promise.resolve("skipped");
    }

    this.cleanupLoad();
    this.status = "showing";
    this.notify();
    this.reportLifecycle("show_requested");
    const adGroupId = this.adGroupId;
    this.nativeLifecycleCompletion = new Promise(resolve => {
      this.resolveNativeLifecycle = resolve;
    });

    return new Promise(resolve => {
      let settled = false;
      let impressionReported = false;

      const settle = (
        result: StoryInterstitialAdShowResult,
        nextStatus: StoryInterstitialAdStatus,
        error?: unknown,
      ) => {
        if (settled) return;
        settled = true;
        this.settleActiveShow = undefined;
        this.cleanupShow();
        if (!this.disposed && this.status === "showing") {
          this.status = nextStatus;
          this.notify();
        }
        if (error !== undefined) {
          this.onDiagnostic?.("show", error);
        }
        resolve(result);
      };

      this.settleActiveShow = result => {
        settle(result, "unavailable");
      };
      this.showTimeout = setTimeout(() => {
        this.reportLifecycle("show_failed");
        settle(
          impressionReported ? "shown" : "failed",
          "unavailable",
          new Error("Story interstitial ad event timed out."),
        );
      }, this.showTimeoutMs);

      try {
        const unregister = this.showAd({
          options: { adGroupId },
          onEvent: event => {
            if (this.disposed || settled) return;

            if (event.type === "impression" && !impressionReported) {
              impressionReported = true;
              this.reportLifecycle("impression");
              return;
            }

            if (event.type === "dismissed") {
              this.reportLifecycle("dismissed");
              settle(
                impressionReported ? "shown" : "dismissed",
                "idle",
              );
              return;
            }

            if (event.type === "failedToShow") {
              this.reportLifecycle("show_failed");
              settle(
                impressionReported ? "shown" : "failed",
                "unavailable",
                new Error("Story interstitial ad failed to show."),
              );
              return;
            }

            if (event.type === "userEarnedReward") {
              this.onDiagnostic?.(
                "show",
                new Error(
                  "Story interstitial ad group emitted a rewarded-ad event.",
                ),
              );
            }
          },
          onError: error => {
            if (settled) return;
            this.reportLifecycle("show_failed");
            settle(
              impressionReported ? "shown" : "failed",
              "unavailable",
              error,
            );
          },
        });
        if (settled || this.disposed) {
          safelyCleanup(unregister);
        } else {
          this.showCleanup = unregister;
        }
      } catch (error) {
        this.reportLifecycle("show_failed");
        settle("failed", "unavailable", error);
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearUnavailableReloadTimeout();
    this.cleanupLoad();
    this.cleanupShow();
    this.settleActiveShow?.("skipped");
    this.settleActiveShow = undefined;
    this.listeners.clear();
    this.status = "disabled";
  }

  private isBridgeSupported(): boolean {
    try {
      return this.loadAd.isSupported() && this.showAd.isSupported();
    } catch (error) {
      this.onDiagnostic?.("load", error);
      return false;
    }
  }

  private cleanupLoad(): void {
    this.clearLoadTimeout();
    const cleanup = this.loadCleanup;
    this.loadCleanup = undefined;
    safelyCleanup(cleanup);
  }

  private cleanupShow(): void {
    if (this.showTimeout) {
      clearTimeout(this.showTimeout);
      this.showTimeout = undefined;
    }
    const cleanup = this.showCleanup;
    this.showCleanup = undefined;
    safelyCleanup(cleanup);
    const resolveNativeLifecycle = this.resolveNativeLifecycle;
    this.resolveNativeLifecycle = undefined;
    resolveNativeLifecycle?.();
  }

  private clearLoadTimeout(): void {
    if (!this.loadTimeout) return;
    clearTimeout(this.loadTimeout);
    this.loadTimeout = undefined;
  }

  private clearUnavailableReloadTimeout(): void {
    if (!this.unavailableReloadTimeout) return;
    clearTimeout(this.unavailableReloadTimeout);
    this.unavailableReloadTimeout = undefined;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private reportLifecycle(event: StoryInterstitialAdLifecycleEvent): void {
    try {
      this.onLifecycleEvent?.(event);
    } catch {
      // Product analytics must never affect the native ad lifecycle.
    }
  }
}

function normalizeAdGroupId(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (
    !normalized ||
    normalized.length > 128 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

function normalizePositiveInteger(
  value: number | undefined,
  fallback: number,
): number {
  return Number.isSafeInteger(value) && (value ?? 0) > 0
    ? (value as number)
    : fallback;
}

function safelyCleanup(cleanup: (() => void) | undefined): void {
  try {
    cleanup?.();
  } catch {
    // Native callback cleanup is best-effort during WebView teardown.
  }
}
