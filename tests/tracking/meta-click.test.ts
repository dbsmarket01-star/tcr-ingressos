import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fbcFromFbclid, firstTouchFromUrl, parseFirstTouchCookie } from "@/features/tracking/meta-click";
import { hashMetaExternalId } from "@/features/tracking/meta-identifiers";

describe("Meta click attribution", () => {
  it("creates a valid fbc only for a valid click identifier", () => {
    expect(fbcFromFbclid("abc_123", 1_780_000_000_000)).toBe("fb.1.1780000000000.abc_123");
    expect(fbcFromFbclid("bad value")).toBeNull();
    expect(fbcFromFbclid("bad\nvalue")).toBeNull();
  });

  it("captures the first tracked landing path and UTMs without unrelated query data", () => {
    const touch = firstTouchFromUrl(new URL("https://www.tcringressos.com.br/evento/show?fbclid=abc_123&utm_source=meta&utm_campaign=123&email=private@example.com"), 1_780_000_000_000);
    expect(touch).toMatchObject({
      landingPath: "/evento/show?fbclid=abc_123&utm_source=meta&utm_campaign=123",
      utmSource: "meta",
      utmCampaign: "123",
      fbc: "fb.1.1780000000000.abc_123"
    });
    expect(touch?.landingPath).not.toContain("private@example.com");
    expect(firstTouchFromUrl(new URL("https://www.tcringressos.com.br/evento/show"))).toBeNull();
  });

  it("rejects forged or invalid timestamp data before checkout", () => {
    expect(parseFirstTouchCookie(JSON.stringify({ landingPath: "/", capturedAt: 1 }))).toBeNull();
    expect(parseFirstTouchCookie(JSON.stringify({ landingPath: "https://evil.example/", capturedAt: Date.now() }))).toBeNull();
    expect(parseFirstTouchCookie(JSON.stringify({ landingPath: "/", capturedAt: Date.now() + 60 * 60_000 }))).toBeNull();
  });

  it("hashes the stable customer identifier for Meta advanced matching", () => {
    expect(hashMetaExternalId("customer-1")).toBe(createHash("sha256").update("customer-1").digest("hex"));
  });
});
