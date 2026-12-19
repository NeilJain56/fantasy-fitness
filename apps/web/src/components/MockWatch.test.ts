import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setMockWatchHandler } from "../lib/mock-watch.js";
import { WatchConnectPanel } from "./WatchConnectPanel.js";

function render(): string {
  return renderToStaticMarkup(
    createElement(WatchConnectPanel, {
      timezone: "America/Los_Angeles",
      selectedBrand: "apple_watch",
      onSelectBrand: () => {},
      isNativeOverride: false,
      platformOverride: "web",
    }),
  );
}

describe("Sample watch data button (testing only)", () => {
  afterEach(() => setMockWatchHandler(null));

  it("is hidden by default (production never registers a handler)", () => {
    expect(render()).not.toContain("mock-watch-sync");
    expect(render()).not.toContain("sample watch data");
  });

  it("shows only after a handler is registered", () => {
    setMockWatchHandler(async () => {});
    expect(render()).toContain('data-testid="mock-watch-sync"');
    expect(render()).toContain("Load sample watch data (testing only)");
  });
});
