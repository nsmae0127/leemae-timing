import { useEffect, useLayoutEffect } from "react";
import { TimingGame } from "./components/TimingGame";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installGameAppLifecycle } from "./bridge/appLifecycle";
import { installAppsInTossViewport } from "./bridge/viewport";

export function App() {
  useLayoutEffect(() => installAppsInTossViewport(), []);

  useEffect(() => installGameAppLifecycle(), []);

  return (
    <ErrorBoundary>
      <TimingGame />
    </ErrorBoundary>
  );
}
