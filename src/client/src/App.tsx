import { TimingGame } from "./components/TimingGame";
import { ErrorBoundary } from "./components/ErrorBoundary";

export function App() {
  return (
    <ErrorBoundary>
      <TimingGame />
    </ErrorBoundary>
  );
}
