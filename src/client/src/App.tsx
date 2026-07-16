import { useEffect, useLayoutEffect } from "react";
import { setDeviceOrientation } from "@apps-in-toss/web-framework";
import { TimingGame } from "./components/TimingGame";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { isAppsInTossWebView } from "./bridge/toss";
import { installAppsInTossViewport } from "./bridge/viewport";
import {
  readSoundEnabled,
  resumeAudioAfterForeground,
  suspendAudioForBackground,
} from "./sound/soundEffects";

export function App() {
  useLayoutEffect(() => installAppsInTossViewport(), []);

  useEffect(() => {
    if (isAppsInTossWebView()) {
      void setDeviceOrientation({ type: "portrait" }).catch(() => {
        // Older Toss clients can lack this bridge; the portrait layout still remains usable.
      });
    }

    const syncAudioWithVisibility = () => {
      if (document.visibilityState === "visible") {
        void resumeAudioAfterForeground(readSoundEnabled()).catch(() => {
          // AudioContext can remain suspended until the next explicit user gesture.
        });
        return;
      }

      void suspendAudioForBackground().catch(() => {
        // Some WebViews close the context while navigating away.
      });
    };

    const suspendAudio = () => {
      void suspendAudioForBackground().catch(() => {
        // The page may already be tearing down.
      });
    };

    document.addEventListener("visibilitychange", syncAudioWithVisibility);
    window.addEventListener("pagehide", suspendAudio);
    window.addEventListener("pageshow", syncAudioWithVisibility);

    return () => {
      document.removeEventListener("visibilitychange", syncAudioWithVisibility);
      window.removeEventListener("pagehide", suspendAudio);
      window.removeEventListener("pageshow", syncAudioWithVisibility);
      suspendAudio();
    };
  }, []);

  return (
    <ErrorBoundary>
      <TimingGame />
    </ErrorBoundary>
  );
}
