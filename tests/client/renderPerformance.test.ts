import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const readClientSource = (relativePath: string) => readFile(
  new URL(`../../src/client/src/${relativePath}`, import.meta.url),
  "utf8",
);

describe("gameplay render performance", () => {
  it("keeps animation-frame updates inside the live LCD element", async () => {
    const [roundTimerSource, stopwatchSource, gameSource] = await Promise.all([
      readClientSource("game/useRoundTimer.ts"),
      readClientSource("components/StopwatchLCD.tsx"),
      readClientSource("components/TimingGame.tsx"),
    ]);

    expect(roundTimerSource).not.toContain("requestAnimationFrame");
    expect(roundTimerSource).not.toContain("estimatedServerUnixMs");
    expect(roundTimerSource).not.toContain("TimingSocket");
    expect(roundTimerSource).toContain("phaseThresholdsMs");
    expect(stopwatchSource).toContain("digitRefs.current[index]!.textContent = nextText[index]");
    expect(stopwatchSource).toContain("window.requestAnimationFrame(update)");
    expect(gameSource).toContain("readElapsedMs={game.blind ? undefined : game.getElapsedMs}");
    expect(gameSource).not.toContain("game.elapsedMs");
  });

  it("queues the stop packet before sound, React state, and analytics work", async () => {
    const [componentSource, timingGameSource] = await Promise.all([
      readClientSource("components/TimingGame.tsx"),
      readClientSource("game/useTimingGame.ts"),
    ]);

    const componentHandler = componentSource.slice(
      componentSource.indexOf("const handleStopRound = useCallback"),
      componentSource.indexOf("const handleSelectMode"),
    );
    expect(componentHandler.indexOf("game.stopRound(inputAtPerformanceMs)"))
      .toBeLessThan(componentHandler.indexOf("activateAudio()"));
    expect(componentHandler.indexOf("game.stopRound(inputAtPerformanceMs)"))
      .toBeLessThan(componentHandler.indexOf('playSound("stop")'));

    const pointerHandler = componentSource.slice(
      componentSource.indexOf("onPointerDown={(event) =>"),
      componentSource.indexOf("onClick={() => handleStopRound()}"),
    );
    expect(pointerHandler.indexOf("const inputAtPerformanceMs = performance.now()"))
      .toBeLessThan(pointerHandler.indexOf("event.preventDefault()"));
    expect(pointerHandler.indexOf("event.preventDefault()"))
      .toBeLessThan(pointerHandler.indexOf("handleStopRound(inputAtPerformanceMs)"));

    const stopFlow = timingGameSource.slice(
      timingGameSource.indexOf("const stopRound = useCallback"),
      timingGameSource.indexOf("const retry = useCallback"),
    );
    expect(stopFlow.indexOf("freezeRoundTimer(normalizedInputAtPerformanceMs)"))
      .toBeLessThan(stopFlow.indexOf("socket.stopRound(currentRound.roundId)"));
    expect(stopFlow.indexOf("socket.stopRound(currentRound.roundId)"))
      .toBeLessThan(stopFlow.indexOf('dispatch("STOP_REQUESTED")'));
    expect(stopFlow.indexOf('dispatch("STOP_REQUESTED")'))
      .toBeLessThan(stopFlow.indexOf('recordClientTelemetry("round_stop_requested"'));
    expect(stopFlow).toContain("inputToSendMs");
    expect(timingGameSource).toContain("serverClientElapsedDeltaMs");
  });

  it("loads secondary screens and celebration effects outside the initial chunk", async () => {
    const [gameSource, resultSource] = await Promise.all([
      readClientSource("components/TimingGame.tsx"),
      readClientSource("components/ResultView.tsx"),
    ]);

    expect(gameSource).toContain('lazy(() => import("./ResultView")');
    expect(gameSource).toContain('lazy(() => import("./CollectionView")');
    expect(gameSource).toContain('lazy(() => import("./StorySelectScreen")');
    expect(resultSource).toContain('import("canvas-confetti")');
    expect(resultSource).not.toContain('import confetti from "canvas-confetti"');
  });

  it("reuses the app-level title catalog", async () => {
    const [catalogSource, collectionSource, resultSource] = await Promise.all([
      readClientSource("game/useTitleCatalog.ts"),
      readClientSource("components/CollectionView.tsx"),
      readClientSource("components/ResultView.tsx"),
    ]);

    expect(catalogSource).toContain('fetch("/data/titles.json")');
    expect(collectionSource).not.toContain('fetch("/data/titles.json")');
    expect(resultSource).not.toContain('fetch("/data/titles.json")');
  });
});
