import { App } from "@capacitor/app";
import { readSoundEnabled, resumeAudioAfterForeground, suspendAudioForBackground } from "../../sound/soundEffects";

export async function installIosLifecycle() {
  await App.addListener("appStateChange", ({ isActive }) => {
    window.dispatchEvent(new Event(isActive ? "timing-app-active" : "timing-app-background"));
    void (isActive ? resumeAudioAfterForeground(readSoundEnabled()) : suspendAudioForBackground()).catch(() => undefined);
  });
}
