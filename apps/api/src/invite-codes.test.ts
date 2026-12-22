import { describe, expect, it } from "vitest";
import { formatShareCode, generateShareCode, normalizeInviteInput } from "./invite-codes.js";

describe("invite codes", () => {
  it("generates 8-character codes without look-alike characters", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateShareCode()).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    }
  });

  it("formats with a hyphen and normalizes loose input, links and legacy codes", () => {
    expect(formatShareCode("K7QX2MXP")).toBe("K7QX-2MXP");
    expect(normalizeInviteInput(" k7qx-2mxp ")).toBe("K7QX2MXP");
    expect(normalizeInviteInput("k7qx 2mxp")).toBe("K7QX2MXP");
    expect(normalizeInviteInput("https://app.fantasyfitness.club/?join=K7QX-2MXP")).toBe(
      "K7QX2MXP",
    );
    expect(normalizeInviteInput("Join my league: https://x.test/?tab=leagues&join=k7qx2mxp")).toBe(
      "K7QX2MXP",
    );
    expect(normalizeInviteInput("ff_inv_AbC-12_xYz")).toBe("ff_inv_AbC-12_xYz");
    expect(normalizeInviteInput("https://x.test/?join=ff_inv_AbC%2B1")).toBe("ff_inv_AbC+1");
  });
});
