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

it('recognizes only a full provider refund with a documented two-cent installment adjustment',()=>{
 const charges=[{id:'a',externalReference:'ORDER',installment:'i',value:50.01,refunds:[{status:'DONE',value:50.01,dateCreated:'2026-11-20'}]},{id:'b',externalReference:'ORDER',installment:'i',value:50.01,refunds:[{status:'DONE',value:50.01,dateCreated:'2026-11-20'}]}];
 const result=evaluateAsaasRefund(charges,{code:'ORDER',totalInCents:10000,externalId:'a'});
 expect(result).toMatchObject({eligible:true,amountInCents:10000,providerAmountInCents:10002,roundingAdjustmentInCents:2});
 charges[1].refunds[0].value=49.99;
 expect(evaluateAsaasRefund(charges,{code:'ORDER',totalInCents:10000,externalId:'a'}).reason).toBe('PARTIAL_REFUND_REQUIRES_REVIEW');
});
it('keeps a negative cent adjustment explicit and rejects differences of one real or more',()=>{
 const charge={id:'a',externalReference:'ORDER',value:99.99,refunds:[{status:'DONE',value:99.99,dateCreated:'2026-11-20'}]};
 expect(evaluateAsaasRefund([charge],{code:'ORDER',totalInCents:10000,externalId:'a'})).toMatchObject({eligible:true,amountInCents:10000,providerAmountInCents:9999,roundingAdjustmentInCents:-1});
 charge.value=99;charge.refunds[0].value=99;
 expect(evaluateAsaasRefund([charge],{code:'ORDER',totalInCents:10000,externalId:'a'}).reason).toBe('CHARGE_ORDER_AMOUNT_MISMATCH');
});
it('accepts the verified three-cent difference without mistaking a partial refund for full',()=>{
 const local={code:'ORDER',totalInCents:134213,externalId:'a'};
 const full={id:'a',externalReference:'ORDER',value:1342.10,refunds:[{status:'DONE',value:1342.10,dateCreated:'2026-11-13'}]};
 expect(evaluateAsaasRefund([full],local)).toMatchObject({eligible:true,amountInCents:134213,providerAmountInCents:134210,roundingAdjustmentInCents:-3});
 expect(evaluateAsaasRefund([{...full,refunds:[{status:'DONE',value:1342.09,dateCreated:'2026-11-13'}]}],local)).toMatchObject({eligible:false,reason:'PARTIAL_REFUND_REQUIRES_REVIEW'});
});
