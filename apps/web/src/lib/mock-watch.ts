import { useSyncExternalStore } from "react";

/**
 * Staging/local-only "sample watch data" hook.
 *
 * App registers a handler only when the server reports `features.mockWatch`
 * (ENABLE_MOCK_WATCH=true). Production never registers one, so the UI never
 * renders the button there.
 */
type MockWatchHandler = () => Promise<void>;

let handler: MockWatchHandler | null = null;
const listeners = new Set<() => void>();

export function setMockWatchHandler(next: MockWatchHandler | null): void {
  handler = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMockWatchHandler(): MockWatchHandler | null {
  return useSyncExternalStore(
    subscribe,
    () => handler,
    () => handler,
  );
}
