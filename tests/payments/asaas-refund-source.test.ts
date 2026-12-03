import { afterEach, describe, it, expect, vi } from "vitest";
vi.mock("@/features/payments/payment-organization-config", () => ({
  getAsaasConfigForOrganization: () => ({
    apiUrl: "https://api.asaas.com/v3",
    accessToken: "test-secret",
  }),
}));
import { fetchAsaasRefundCharges } from "@/features/payments/asaas-refund-source";
afterEach(() => vi.unstubAllGlobals());
describe("read-only refund source", () => {
  it("fetches the complete installment collection, not just the linked charge", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "p1", installment: "i" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [{ id: "p1" }, { id: "p2" }],
          totalCount: 2,
          hasMore: false,
        }),
      });
    vi.stubGlobal("fetch", fetch);
    expect(
      await fetchAsaasRefundCharges({ id: "org", slug: "tcr-ingressos" }, "p1"),
    ).toHaveLength(2);
    for (const [, options] of fetch.mock.calls)
      expect(options).toMatchObject({
        method: "GET",
        redirect: "error",
        cache: "no-store",
      });
  });
  it("rejects incomplete pages rather than refunding an incomplete installment", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: "p1", installment: "i" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: [{ id: "p1" }],
            totalCount: 2,
            hasMore: false,
          }),
        }),
    );
    await expect(fetchAsaasRefundCharges({ id: "org" }, "p1")).rejects.toThrow(
      "INCOMPLETE_INSTALLMENTS",
    );
  });
  it("surfaces rate limiting without retrying blindly or exposing credentials", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 429 });
    vi.stubGlobal("fetch", fetch);
    await expect(fetchAsaasRefundCharges({ id: "org" }, "p1")).rejects.toThrow(
      "ASAAS_REFUND_READ_FAILED:429",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
