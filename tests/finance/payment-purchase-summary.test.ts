import { describe, expect, it } from "vitest";
import { readPurchaseInstallments, summarizePaymentPurchases } from "@/features/payments/payment-purchase-summary";
const order = (id: string, payload: unknown, extra = {}) => ({ id, status: "PAID", totalInCents: 12000, subtotalInCents: 10000, serviceFeeInCents: 1500, cardInterestInCents: 500, refundedInCents: 0, event: { slug: "show" }, payment: { provider: "ASAAS" as const, rawPayload: payload, pixQrCodePayload: null }, ...extra });
describe("paid purchase distribution", () => {
  it("counts one card purchase once, never its installments or tickets", () => {
    const card = order("card", { billingType: "CREDIT_CARD", installmentCount: 10 });
    const result = summarizePaymentPurchases([card, card, order("pix", { billingType: "PIX" }), order("pending", { billingType: "PIX" }, { status: "PENDING_PAYMENT" }), order("refund", { billingType: "PIX" }, { status: "REFUNDED" })]);
    expect(result.card.count).toBe(1); expect(result.pix.count).toBe(1);
    expect(result.totalRevenueInCents).toBe(24000); expect(result.card.rate).toBe(50);
    expect(result.installments.find(x => x.installments === 10)).toMatchObject({ count: 1, rate: 100 });
    expect(result.installments.reduce((sum, x) => sum + x.count, 0)).toBe(result.card.count);
  });
  it("uses the card count denominator including unknown installments and preserves refunds", () => {
    const result = summarizePaymentPurchases([
      order("1", { payment: { billingType: "CREDIT_CARD", installmentCount: "2" } }),
      order("2", { billingType: "CREDIT_CARD", installment: "ins_abc" }),
      order("3", { billingType: "PIX" }, { refundedInCents: 6000 })
    ]);
    expect(result.installments.filter(x => x.count).map(x => x.rate)).toEqual([50, 50]);
    expect(result.pix.revenueInCents).toBe(6000); expect(result.totalRevenueInCents).toBe(30000);
  });
  it("preserves event limits and historical higher installments", () => {
    const six = order("6", { billingType: "CREDIT_CARD", installmentCount: 6 }, { event: { slug: "a2-imergidos-conectados" } });
    expect(summarizePaymentPurchases([six]).installments).toHaveLength(6);
    expect(summarizePaymentPurchases([{ ...six, payment: { ...six.payment, rawPayload: { billingType: "CREDIT_CARD", installmentCount: 12 } } }]).installments).toHaveLength(12);
  });
  it("returns finite zero totals for an empty period and keeps missing methods in Others", () => {
    const empty = summarizePaymentPurchases([]); expect(empty.totalRevenueInCents).toBe(0); expect(empty.card.rate).toBe(0);
    expect(summarizePaymentPurchases([order("unknown", null)]).other.count).toBe(1);
  });
  it.each([
    [{ installmentCount: 1 }, 0, 1],
    [{ payment: { description: "Parcela 2 de 5" } }, 0, 5],
    [{ billingType: "CREDIT_CARD", id: "pay_1" }, 0, 1],
    [{ billingType: "CREDIT_CARD", id: "pay_1", installment: "ins_1" }, 0, null],
    [{ billingType: "CREDIT_CARD", id: "pay_1" }, 500, null],
    [{ installmentCount: 99 }, 0, null],
    [null, 0, null]
  ])("reads reliable installment evidence %j", (payload, interest, expected) => {
    expect(readPurchaseInstallments(payload, interest as number)).toBe(expected);
  });
});
