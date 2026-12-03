import { describe, it, expect } from "vitest";
import {
  evaluateAsaasRefund,
  asaasRefundDate,
  type RefundCharge,
} from "@/features/payments/asaas-refund-policy";
const order = { code: "TEST-ORDER", totalInCents: 12000, externalId: "pay_1" };
const charge: RefundCharge = {
  id: "pay_1",
  externalReference: order.code,
  status: "REFUNDED",
  value: 120,
  refunds: [
    {
      status: "DONE",
      value: 120,
      dateCreated: "2026-11-15 10:00:00",
      refundedSplits: [
        { id: "s1", value: 1.5, done: true },
        { id: "s2", value: 10, done: false },
      ],
    },
  ],
};
describe("authoritative Asaas refund evidence", () => {
  it("accepts full DONE and counts only actually completed split reversals", () => {
    expect(evaluateAsaasRefund([charge], order)).toMatchObject({
      eligible: true,
      full: true,
      amountInCents: 12000,
      charges: [{ splitRefundInCents: 150 }],
    });
  });
  it.each(["PENDING", "CANCELLED", "DENIED"])(
    "never releases a %s refund",
    (status) =>
      expect(
        evaluateAsaasRefund(
          [{ ...charge, refunds: [{ ...charge.refunds![0], status }] }],
          order,
        ).eligible,
      ).toBe(false),
  );
  it("rejects chargeback disputes even if a refund-like value exists", () =>
    expect(
      evaluateAsaasRefund([{ ...charge, status: "CHARGEBACK_DISPUTE" }], order)
        .eligible,
    ).toBe(false));
  it("supports partial financial reconciliation without marking full", () =>
    expect(
      evaluateAsaasRefund(
        [{ ...charge, refunds: [{ ...charge.refunds![0], value: 50 }] }],
        order,
      ),
    ).toMatchObject({
      eligible: false,
      reason: "PARTIAL_REFUND_REQUIRES_REVIEW",
    }));
  it("handles unequal installment rounding without inventing repeated refunds", () => {
    const a = {
      ...charge,
      value: 60.01,
      installment: "ins",
      refunds: [{ ...charge.refunds![0], value: 60.01 }],
    };
    const b = {
      ...charge,
      id: "pay_2",
      value: 59.99,
      installment: "ins",
      refunds: [{ ...charge.refunds![0], value: 59.99 }],
    };
    expect(evaluateAsaasRefund([a, b], order)).toMatchObject({
      eligible: true,
      amountInCents: 12000,
    });
  });
  it("requires every installment value and same external reference", () => {
    const a = {
      ...charge,
      value: 60,
      installment: "ins",
      refunds: [{ ...charge.refunds![0], value: 60 }],
    };
    const b = { ...a, id: "pay_2" };
    expect(evaluateAsaasRefund([a, b], order)).toMatchObject({
      eligible: true,
      full: true,
    });
    expect(evaluateAsaasRefund([a], order).eligible).toBe(false);
    expect(
      evaluateAsaasRefund([a, { ...b, externalReference: "other" }], order)
        .eligible,
    ).toBe(false);
    expect(evaluateAsaasRefund([a, a], order).eligible).toBe(false);
  });
  it("does not make a partial installment refund into a full order refund", () => {
    const a = {
      ...charge,
      value: 60,
      installment: "ins",
      refunds: [{ ...charge.refunds![0], value: 60 }],
    };
    expect(
      evaluateAsaasRefund([a, { ...a, id: "pay_2", refunds: [] }], order),
    ).toMatchObject({
      eligible: false,
      reason: "PARTIAL_REFUND_REQUIRES_REVIEW",
    });
  });
  it("uses refund evidence date in Brasilia, not sale date or observation date", () => {
    expect(asaasRefundDate("2026-11-15 10:00:00")?.toISOString()).toBe(
      "2026-11-15T13:00:00.000Z",
    );
    expect(
      evaluateAsaasRefund([charge], order, {
        from: new Date("2026-11-16T00:00:00-03:00"),
        to: new Date("2026-12-03T23:59:59-03:00"),
      }).eligible,
    ).toBe(false);
  });
  it("prefers the effective refund date to the request date", () =>
    expect(
      evaluateAsaasRefund(
        [
          {
            ...charge,
            refunds: [
              { ...charge.refunds![0], effectiveDate: "2026-11-17 10:00:00" },
            ],
          },
        ],
        order,
      ),
    ).toMatchObject({
      eligible: true,
      refundedAt: new Date("2026-11-17T13:00:00Z"),
    }));
  it("requires dated monetary evidence and rejects excess", () => {
    for (const refunds of [
      [{ status: "DONE", value: 120 }],
      [{ status: "DONE", value: 121, dateCreated: "2026-11-15" }],
    ])
      expect(
        evaluateAsaasRefund([{ ...charge, refunds }], order).eligible,
      ).toBe(false);
  });
});
