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
    expect(roundTimerSource).toContain("phaseThresholdsMs");
    expect(stopwatchSource).toContain("elementRef.current.textContent = nextText");
    expect(stopwatchSource).toContain("window.requestAnimationFrame(update)");
    expect(gameSource).toContain("readElapsedMs={game.blind ? undefined : game.getElapsedMs}");
    expect(gameSource).not.toContain("game.elapsedMs");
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
