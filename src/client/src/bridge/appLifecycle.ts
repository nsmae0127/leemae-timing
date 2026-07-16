import { setDeviceOrientation } from "@apps-in-toss/web-framework";
import { isAppsInTossWebView } from "./toss";
import {
  readSoundEnabled,
  resumeAudioAfterForeground,
  suspendAudioForBackground,
} from "../sound/soundEffects";

type DocumentLifecycleTarget = Pick<
  Document,
  "visibilityState" | "addEventListener" | "removeEventListener"
>;

type WindowLifecycleTarget = Pick<Window, "addEventListener" | "removeEventListener">;

export interface GameAppLifecycleOptions {
  embedded?: boolean;
  documentTarget?: DocumentLifecycleTarget;
  windowTarget?: WindowLifecycleTarget;
  setPortrait?: () => Promise<unknown>;
  readSoundSetting?: () => boolean;
  resumeAudio?: (enabled: boolean) => Promise<void>;
  suspendAudio?: () => Promise<void>;
}

function ignoreBridgeFailure() {
  // Older WebViews can lack a bridge or tear down audio while navigating away.
}

export function installGameAppLifecycle(options: GameAppLifecycleOptions = {}) {
  const documentTarget = options.documentTarget ?? document;
  const windowTarget = options.windowTarget ?? window;
  const embedded = options.embedded ?? isAppsInTossWebView();
  const setPortrait = options.setPortrait ?? (() => setDeviceOrientation({ type: "portrait" }));
  const readSoundSetting = options.readSoundSetting ?? readSoundEnabled;
  const resumeAudio = options.resumeAudio ?? resumeAudioAfterForeground;
  const suspendAudio = options.suspendAudio ?? suspendAudioForBackground;

  if (embedded) {
    void setPortrait().catch(ignoreBridgeFailure);
  }

  const syncAudioWithVisibility = () => {
    if (documentTarget.visibilityState === "visible") {
      void resumeAudio(readSoundSetting()).catch(ignoreBridgeFailure);
      return;
    }

    void suspendAudio().catch(ignoreBridgeFailure);
  };

  const suspendAudioForNavigation = () => {
    void suspendAudio().catch(ignoreBridgeFailure);
  };

  documentTarget.addEventListener("visibilitychange", syncAudioWithVisibility);
  windowTarget.addEventListener("pagehide", suspendAudioForNavigation);
  windowTarget.addEventListener("pageshow", syncAudioWithVisibility);

  return () => {
    documentTarget.removeEventListener("visibilitychange", syncAudioWithVisibility);
    windowTarget.removeEventListener("pagehide", suspendAudioForNavigation);
    windowTarget.removeEventListener("pageshow", syncAudioWithVisibility);
    suspendAudioForNavigation();
  };
}
