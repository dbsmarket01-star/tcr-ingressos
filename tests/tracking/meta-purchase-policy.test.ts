import { describe, expect, it } from "vitest";
import { isRealPaidPurchase } from "@/features/tracking/meta-purchase-policy";

describe("Meta Purchase eligibility", () => {
  it("accepts only positive-value provider-approved paid orders", () => {
    expect(isRealPaidPurchase({ status: "PAID", totalInCents: 10000, payment: { provider: "ASAAS", status: "APPROVED" } })).toBe(true);
    expect(isRealPaidPurchase({ status: "PAID", totalInCents: 10000, payment: { provider: "MERCADO_PAGO", status: "APPROVED" } })).toBe(true);
    expect(isRealPaidPurchase({ status: "PAID", totalInCents: 0, payment: { provider: "SIMULATED", status: "APPROVED" } })).toBe(false);
    expect(isRealPaidPurchase({ status: "PAID", totalInCents: 10000, payment: { provider: "SIMULATED", status: "APPROVED" } })).toBe(false);
    expect(isRealPaidPurchase({ status: "PENDING_PAYMENT", totalInCents: 10000, payment: { provider: "ASAAS", status: "PENDING" } })).toBe(false);
    expect(isRealPaidPurchase({ status: "REFUNDED", totalInCents: 10000, payment: { provider: "ASAAS", status: "REFUNDED" } })).toBe(false);
  });
});
