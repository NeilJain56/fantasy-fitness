import { APP_VERSION } from "./app-version.js";
import { getApiBaseUrl, getNativePlatform } from "./native-platform.js";

export type ClientErrorSource = "error-boundary" | "window-error" | "unhandledrejection";

export interface ClientErrorPayload {
  source: ClientErrorSource;
  message: string;
  stack?: string | undefined;
  path: string;
  appVersion: string;
  platform: string;
}

/** Most reports one page load sends; a render loop must not flood the endpoint. */
const MAX_REPORTS_PER_SESSION = 10;

const sentKeys = new Set<string>();
let sentCount = 0;

function describeError(error: unknown): { message: string; stack?: string | undefined } {
  if (error instanceof Error) {
    return { message: `${error.name}: ${error.message}`, stack: error.stack };
  }
  if (typeof error === "string") return { message: error };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

/**
 * Builds the report sent to POST /api/client-errors. No user id, email, or query string: only the
 * error text, the page path, the app version and the platform. The server redacts again.
 */
export function buildClientErrorPayload(
  source: ClientErrorSource,
  error: unknown,
  pathname: string,
): ClientErrorPayload {
  const { message, stack } = describeError(error);
  return {
    source,
    message: message.slice(0, 500),
    ...(stack ? { stack: stack.slice(0, 4000) } : {}),
    path: pathname.slice(0, 200),
    appVersion: APP_VERSION,
    platform: getNativePlatform(),
  };
}

/** Best-effort, de-duplicated, capped per session. Never throws. */
export function reportClientError(source: ClientErrorSource, error: unknown): void {
  try {
    if (sentCount >= MAX_REPORTS_PER_SESSION) return;
    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    const payload = buildClientErrorPayload(source, error, pathname);
    const key = `${payload.source}|${payload.message}`;
    if (sentKeys.has(key)) return;
    sentKeys.add(key);
    sentCount += 1;
    void fetch(`${getApiBaseUrl()}/api/client-errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {
      // Offline or blocked: nothing else to do.
    });
  } catch {
    // Reporting must never cause another error.
  }
}

let installed = false;

/** Reports uncaught errors and unhandled promise rejections. Safe to call more than once. */
export function installGlobalErrorHandlers(target: Window = window): void {
  if (installed) return;
  installed = true;
  target.addEventListener("error", (event: ErrorEvent) => {
    // Resource load failures (img/script) have no error object and are noise here.
    if (!event.error && !event.message) return;
    reportClientError("window-error", event.error ?? event.message);
  });
  target.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    reportClientError("unhandledrejection", event.reason);
  });
}

/** Test hook: forget what this session already sent. */
export function resetClientErrorReporterForTests(): void {
  sentKeys.clear();
  sentCount = 0;
  installed = false;
}
