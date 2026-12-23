import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "../lib/client-errors.js";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Calm full-screen fallback shown when rendering crashes. */
export function ErrorFallback({ onReload }: { onReload: () => void }) {
  return (
    <main className="error-fallback" role="alert">
      <div className="error-fallback-card">
        <h1 className="error-fallback-title">Something went wrong</h1>
        <p className="error-fallback-body">
          Scrimmage hit an unexpected problem. Your synced data is safe. Reload to pick up where you
          left off.
        </p>
        <button type="button" className="btn btn-primary" onClick={onReload}>
          Reload
        </button>
      </div>
    </main>
  );
}

/** Root boundary: reports the crash (no personal data) and shows ErrorFallback. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    reportClientError("error-boundary", error);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return <ErrorFallback onReload={() => window.location.reload()} />;
    }
    return this.props.children;
  }
}
