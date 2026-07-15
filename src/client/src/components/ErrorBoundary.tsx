import { Component, type ErrorInfo, type ReactNode } from "react";
import { recordClientTelemetry } from "../telemetry";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Timing client crashed", error, info.componentStack);
    recordClientTelemetry("client_error", {
      code: "react_error_boundary",
      name: error.name,
    });
  }

  private reload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] text-center text-white">
        <div className="clay-card-dark w-full rounded-[2rem] px-6 py-8" role="alert">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-3xl bg-rose-500/15 text-3xl" aria-hidden="true">
            ⏱️
          </div>
          <h1 className="text-2xl font-black">화면을 다시 불러올게요</h1>
          <p className="mt-3 text-sm leading-6 text-[#b8b8c3]">
            예상하지 못한 문제가 발생했습니다. 완료된 기록은 유지되며, 화면을 새로 불러와 다시 이어갈 수 있어요.
          </p>
          <button className="clay-button-blue mt-7" type="button" onClick={this.reload}>
            다시 불러오기
          </button>
        </div>
      </main>
    );
  }
}
