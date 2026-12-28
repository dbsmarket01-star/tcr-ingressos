import { describe, expect, it } from "vitest";
import { getCanonicalPublicBaseUrl } from "@/features/seo/public-url";
import type { OrganizationContext } from "@/features/organizations/organization.service";

describe("event canonical public URL", () => {
  it("uses the current TCR domain even when the legacy publicDomain is configured", () => {
    const context = {
      organization: { slug: "tcr-ingressos" },
      publicBaseUrl: "https://tcringressos.app.br"
    } as OrganizationContext;

    expect(getCanonicalPublicBaseUrl(context)).toBe("https://tcringressos.com.br");
  });

  it("keeps each other organization's own domain", () => {
    const context = {
      organization: { slug: "a2-imergidos" },
      publicBaseUrl: "https://a2imergidos.com.br/"
    } as OrganizationContext;

    expect(getCanonicalPublicBaseUrl(context)).toBe("https://a2imergidos.com.br");
  });
});
