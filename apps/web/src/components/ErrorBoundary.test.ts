import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildClientErrorPayload,
  installGlobalErrorHandlers,
  reportClientError,
  resetClientErrorReporterForTests,
} from "../lib/client-errors.js";
import { ErrorBoundary, ErrorFallback } from "./ErrorBoundary.js";

describe("client error reporting", () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

  beforeEach(() => {
    resetClientErrorReporterForTests();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { location: { pathname: "/league/lg_1" } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends only the error text, path, version and platform", () => {
    const payload = buildClientErrorPayload(
      "error-boundary",
      new TypeError("x is undefined"),
      "/a",
    );
    expect(payload).toMatchObject({
      source: "error-boundary",
      message: "TypeError: x is undefined",
      path: "/a",
      platform: "web",
    });
    expect(Object.keys(payload).sort()).toEqual(
      ["appVersion", "message", "path", "platform", "source", "stack"].sort(),
    );
    expect(buildClientErrorPayload("window-error", "z".repeat(900), "/").message).toHaveLength(500);
  });

  it("posts to /api/client-errors, de-duplicates, and caps reports per session", () => {
    reportClientError("window-error", new Error("boom"));
    reportClientError("window-error", new Error("boom"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/client-errors");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ path: "/league/lg_1" });

    for (let i = 0; i < 20; i++) reportClientError("window-error", new Error(`e${i}`));
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it("listens for uncaught errors and unhandled rejections", () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const target = {
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    } as unknown as Window;
    installGlobalErrorHandlers(target);
    listeners.get("unhandledrejection")?.({ reason: new Error("rejected") });
    listeners.get("error")?.({ error: null, message: "" });
    listeners.get("error")?.({ error: new Error("thrown"), message: "thrown" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("ErrorBoundary", () => {
  it("renders children normally and a calm fallback with Reload", () => {
    expect(
      renderToStaticMarkup(createElement(ErrorBoundary, null, createElement("p", null, "league"))),
    ).toBe("<p>league</p>");
    const fallback = renderToStaticMarkup(createElement(ErrorFallback, { onReload: () => {} }));
    expect(fallback).toContain("Something went wrong");
    expect(fallback).toContain("Reload");
    expect(fallback).toContain('role="alert"');
  });

  it("switches to the fallback when a child throws", () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ hasError: true });
  });
});
