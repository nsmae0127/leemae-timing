import { useEffect, useRef } from "react";
import { isIosApp } from "../runtime";
import type { GameCenterSyncController } from "./gameCenterSync";

export function useGameCenter(authenticated: boolean, gameState: string, roundId?: string) {
  const controller = useRef<GameCenterSyncController | null>(null);
  const idle = gameState === "READY" || gameState === "RESULT" || gameState === "RANKING";
  const idleRef = useRef(idle);
  const activeRef = useRef(true);
  idleRef.current = idle;

  useEffect(() => {
    if (!isIosApp || !authenticated) return;
    let disposed = false;
    let active = !document.hidden;
    activeRef.current = active;
    const foreground = () => { activeRef.current = active = true; controller.current?.request(); controller.current?.setIdle(idleRef.current); };
    const background = () => { activeRef.current = active = false; controller.current?.setIdle(false); };
    const visibility = () => document.hidden ? background() : foreground();
    const gameCenterReady = () => controller.current?.request();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("timing-app-active", foreground);
    window.addEventListener("timing-app-background", background);
    window.addEventListener("timing-game-center-ready", gameCenterReady);

    void Promise.all([import("./native"), import("./gameCenterSync")]).then(async ([{ TimingNative }, { createGameCenterSync }]) => {
      if (disposed) return;
      const sync = createGameCenterSync(() => TimingNative.gameCenter({ action: "sync" }));
      controller.current = sync;
      // Initialization never opens a login sheet. Users opt into that from the
      // account menu, and unavailable Game Center never fails game login.
      await TimingNative.gameCenter({ action: "initialize" }).catch(() => undefined);
      if (disposed) return;
      sync.request();
      sync.setIdle(active && idleRef.current);
    }).catch(() => undefined);

    return () => {
      disposed = true;
      controller.current?.dispose();
      controller.current = null;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("timing-app-active", foreground);
      window.removeEventListener("timing-app-background", background);
      window.removeEventListener("timing-game-center-ready", gameCenterReady);
    };
  }, [authenticated]);

  useEffect(() => {
    if (!isIosApp) return;
    controller.current?.setIdle(idle && activeRef.current && !document.hidden);
  }, [idle]);

  useEffect(() => {
    if (isIosApp && authenticated && roundId) controller.current?.request();
  }, [authenticated, roundId]);
}
