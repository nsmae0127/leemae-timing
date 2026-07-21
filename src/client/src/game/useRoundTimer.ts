import {
  useCallback,
  useEffect,
  useState,
  type RefObject,
} from "react";
import type { RoundStartedPayload } from "../protocol";
import type { TimingSocket } from "../network/TimingSocket";
import type { GameState } from "./stateMachine";

interface RoundTimerParams {
  gameState: GameState;
  activeRound?: RoundStartedPayload;
  socketRef: RefObject<TimingSocket | undefined>;
  serverStartedAtUnixMs: RefObject<number | undefined>;
  startTimeRef: RefObject<number>;
  phaseThresholdsMs: readonly number[];
}

export function useRoundTimer({
  gameState,
  activeRound,
  socketRef,
  serverStartedAtUnixMs,
  startTimeRef,
  phaseThresholdsMs,
}: RoundTimerParams) {
  // This state is intentionally updated only at gameplay phase boundaries.
  // The visible stopwatch reads the live value through getElapsedMs so the
  // large game tree does not render on every animation frame.
  const [elapsedMs, setElapsedMs] = useState(0);

  const getElapsedMs = useCallback(() => {
    const serverStartedAt = serverStartedAtUnixMs.current;
    const socket = socketRef.current;
    const elapsed =
      serverStartedAt && socket
        ? socket.estimatedServerUnixMs - serverStartedAt
        : performance.now() - startTimeRef.current;
    return Math.max(0, elapsed);
  }, [serverStartedAtUnixMs, socketRef, startTimeRef]);

  useEffect(() => {
    if (gameState !== "PLAYING" || !activeRound) return;

    const initialElapsedMs = getElapsedMs();
    setElapsedMs(initialElapsedMs);

    const timeoutIds = [...new Set(phaseThresholdsMs)]
      .filter(thresholdMs => Number.isFinite(thresholdMs) && thresholdMs >= 0)
      .map(thresholdMs => window.setTimeout(() => {
        // Use the threshold as a floor so a timer firing a fraction early can
        // never delay the corresponding gimmick phase by another render.
        setElapsedMs(Math.max(thresholdMs, getElapsedMs()));
      }, Math.max(0, Math.ceil(thresholdMs - initialElapsedMs))));

    return () => timeoutIds.forEach(window.clearTimeout);
  }, [activeRound, gameState, getElapsedMs, phaseThresholdsMs]);

  return { elapsedMs, setElapsedMs, getElapsedMs };
}
