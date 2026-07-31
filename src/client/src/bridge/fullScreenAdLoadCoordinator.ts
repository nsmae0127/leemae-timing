import { loadFullScreenAd } from "@apps-in-toss/web-framework";

export type FullScreenAdLoadEvent = { type: "loaded" };

export interface FullScreenAdLoadBridge {
  (params: {
    options: { adGroupId: string };
    onRequestStarted?: () => void;
    onEvent: (event: FullScreenAdLoadEvent) => void;
    onError: (error: Error) => void;
  }): () => void;
  isSupported: () => boolean;
  serializesRequests?: true;
}

type LoadRequest = {
  params: Parameters<FullScreenAdLoadBridge>[0];
  state: "queued" | "active" | "completed" | "cancelled";
  nativeCleanup?: () => void;
  cleaned: boolean;
};

/**
 * Serializes native full-screen ad loads across ad group IDs.
 *
 * Toss Android 5.266.0 can omit load callbacks when two different
 * full-screen placements preload at the same time. A request releases the
 * next queued placement as soon as it loads, fails, is cancelled, or throws.
 */
export function createSerializedFullScreenAdLoadBridge(
  nativeLoadAd: FullScreenAdLoadBridge =
    loadFullScreenAd as FullScreenAdLoadBridge,
): FullScreenAdLoadBridge {
  const queue: LoadRequest[] = [];
  let activeRequest: LoadRequest | undefined;

  const cleanupNative = (request: LoadRequest) => {
    if (request.cleaned) return;
    request.cleaned = true;
    const cleanup = request.nativeCleanup;
    request.nativeCleanup = undefined;
    try {
      cleanup?.();
    } catch {
      // Native listener cleanup is best-effort during WebView teardown.
    }
  };

  const startNext = () => {
    if (activeRequest) return;

    let request = queue.shift();
    while (request?.state === "cancelled") {
      request = queue.shift();
    }
    if (!request) return;

    request.state = "active";
    activeRequest = request;

    const complete = (notify: () => void) => {
      if (request.state !== "active") return;
      request.state = "completed";
      if (activeRequest === request) {
        activeRequest = undefined;
      }

      try {
        notify();
      } finally {
        startNext();
      }
    };

    try {
      request.params.onRequestStarted?.();
      const nativeCleanup = nativeLoadAd({
        options: request.params.options,
        onEvent: event => {
          if (event.type !== "loaded") return;
          complete(() => request.params.onEvent(event));
        },
        onError: error => {
          complete(() => request.params.onError(error));
        },
      });
      request.nativeCleanup = nativeCleanup;
      if (request.cleaned) {
        try {
          nativeCleanup();
        } catch {
          // Cleanup remains best-effort if cancellation raced setup.
        }
      }
    } catch (error) {
      complete(() => {
        request.params.onError(
          error instanceof Error
            ? error
            : new Error("Full-screen ad load bridge failed."),
        );
      });
    }
  };

  const serializedLoadAd = ((params: Parameters<FullScreenAdLoadBridge>[0]) => {
    const request: LoadRequest = {
      params,
      state: "queued",
      cleaned: false,
    };
    queue.push(request);
    startNext();

    return () => {
      if (request.state === "cancelled" || request.cleaned) return;

      if (request.state === "queued") {
        request.state = "cancelled";
        request.cleaned = true;
        return;
      }

      if (request.state === "active") {
        request.state = "cancelled";
        if (activeRequest === request) {
          activeRequest = undefined;
        }
        cleanupNative(request);
        startNext();
        return;
      }

      cleanupNative(request);
    };
  }) as FullScreenAdLoadBridge;

  serializedLoadAd.isSupported = () => nativeLoadAd.isSupported();
  serializedLoadAd.serializesRequests = true;
  return serializedLoadAd;
}
