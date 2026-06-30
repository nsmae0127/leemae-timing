import { useEffect, useRef, useState, type RefObject } from "react";
import type { RoundStartedPayload } from "../protocol";
import type { TimingSocket } from "../network/TimingSocket";
import type { GameState } from "./stateMachine";

interface RoundTimerParams {
  gameState: GameState;
  activeRound?: RoundStartedPayload;
  socketRef: RefObject<TimingSocket | undefined>;
  serverStartedAtUnixMs: RefObject<number | undefined>;
  startTimeRef: RefObject<number>;
}

export function useRoundTimer({
  gameState,
  activeRound,
  socketRef,
  serverStartedAtUnixMs,
  startTimeRef,
}: RoundTimerParams) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const animationFrame = useRef<number>(0);

  useEffect(() => {
    if (gameState !== "PLAYING" || !activeRound) {
      cancelAnimationFrame(animationFrame.current);
      return;
    }

    const update = () => {
      const serverStartedAt = serverStartedAtUnixMs.current;
      const socket = socketRef.current;
      const elapsed =
        serverStartedAt && socket
          ? socket.estimatedServerUnixMs - serverStartedAt
          : performance.now() - startTimeRef.current;
      setElapsedMs(Math.max(0, elapsed));
      animationFrame.current = requestAnimationFrame(update);
    };

    animationFrame.current = requestAnimationFrame(update);
    return () => cancelAnimationFrame(animationFrame.current);
  }, [gameState, activeRound, serverStartedAtUnixMs, socketRef, startTimeRef]);

  return { elapsedMs, setElapsedMs };
}
