import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logRequestError } from "./server.js";

describe("logRequestError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs one ERROR line with the cause and the path without the query string", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."), { code: 8 });
    logRequestError(
      {
        method: "GET",
        url: "/api/me/metrics?timeZone=America%2FChicago&token=secret",
      } as IncomingMessage,
      err,
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(spy.mock.calls[0]?.[0]));
    expect(line.severity).toBe("ERROR");
    expect(line.path).toBe("/api/me/metrics");
    expect(line.error.code).toBe("8");
    expect(line.message).toContain("RESOURCE_EXHAUSTED");
    expect(JSON.stringify(line)).not.toContain("secret");
  });

  it("handles non-Error throws", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logRequestError({ method: "POST", url: "/api/x" } as IncomingMessage, "boom");
    expect(JSON.parse(String(spy.mock.calls[0]?.[0])).error.message).toBe("boom");
  });
});
