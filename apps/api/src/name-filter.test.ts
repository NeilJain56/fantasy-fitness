import { describe, expect, it } from "vitest";
import { isObjectionableName } from "./name-filter.js";

describe("isObjectionableName", () => {
  it("blocks listed words, including common character swaps and separators", () => {
    expect(isObjectionableName("Shit Squad")).toBe(true);
    expect(isObjectionableName("$h1t Squad")).toBe(true);
    expect(isObjectionableName("f.u.c.k")).toBe(true);
    expect(isObjectionableName("Team F U C K")).toBe(true);
  });

  it("allows ordinary names that only contain a blocked word inside another word", () => {
    for (const name of [
      "Scunthorpe United",
      "Spicy Sprinters",
      "Cockburn Crew",
      "Essex Runners",
      "Dickinson",
      "Grape Escape",
      "Hospice Heroes",
    ]) {
      expect(isObjectionableName(name), name).toBe(false);
    }
  });
});
