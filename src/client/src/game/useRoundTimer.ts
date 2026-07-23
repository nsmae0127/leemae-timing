import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { RoundStartedPayload } from "../protocol";
import type { GameState } from "./stateMachine";

interface RoundTimerParams {
  gameState: GameState;
  activeRound?: RoundStartedPayload;
  startTimeRef: RefObject<number>;
  phaseThresholdsMs: readonly number[];
}

export function anchorRoundStartPerformanceMs(
  initialElapsedMs: number,
  observedAtPerformanceMs: number,
): number {
  return observedAtPerformanceMs - Math.max(0, initialElapsedMs);
}

export function readAnchoredRoundElapsedMs(
  startedAtPerformanceMs: number,
  observedAtPerformanceMs: number,
  frozenElapsedMs?: number,
): number {
  if (frozenElapsedMs !== undefined) return Math.max(0, frozenElapsedMs);
  return Math.max(0, observedAtPerformanceMs - startedAtPerformanceMs);
}

export function useRoundTimer({
  gameState,
  activeRound,
  startTimeRef,
  phaseThresholdsMs,
}: RoundTimerParams) {
  // This state is intentionally updated only at gameplay phase boundaries.
  // The visible stopwatch reads the live value through getElapsedMs so the
  // large game tree does not render on every animation frame.
  const [elapsedMs, setElapsedMs] = useState(0);
  const frozenElapsedMsRef = useRef<number | undefined>(undefined);

  const getElapsedMs = useCallback(() => {
    return readAnchoredRoundElapsedMs(
      startTimeRef.current,
      performance.now(),
      frozenElapsedMsRef.current,
    );
  }, [startTimeRef]);

  const startRoundTimer = useCallback((
    initialElapsedMs: number,
    observedAtPerformanceMs = performance.now(),
  ) => {
    const normalizedInitialElapsedMs = Math.max(0, initialElapsedMs);
    // Calibrate once against server time, then stay on one monotonic local
    // clock so a background clock-sync refresh cannot jump the visible timer.
    startTimeRef.current = anchorRoundStartPerformanceMs(
      normalizedInitialElapsedMs,
      observedAtPerformanceMs,
    );
    frozenElapsedMsRef.current = undefined;
    setElapsedMs(normalizedInitialElapsedMs);
  }, [startTimeRef]);

  const freezeRoundTimer = useCallback((inputAtPerformanceMs: number) => {
    const frozenElapsedMs = readAnchoredRoundElapsedMs(
      startTimeRef.current,
      inputAtPerformanceMs,
    );
    frozenElapsedMsRef.current = frozenElapsedMs;
    return frozenElapsedMs;
  }, [startTimeRef]);

  const resetRoundTimer = useCallback(() => {
    frozenElapsedMsRef.current = undefined;
    startTimeRef.current = 0;
    setElapsedMs(0);
  }, [startTimeRef]);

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

  return {
    elapsedMs,
    getElapsedMs,
    startRoundTimer,
    freezeRoundTimer,
    resetRoundTimer,
  };
}
