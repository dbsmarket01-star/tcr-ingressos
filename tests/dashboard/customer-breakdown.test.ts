import { describe, expect, it } from 'vitest';
import { computeCustomerBreakdown, type CustomerPurchase } from '@/features/dashboard/customer-breakdown';
const purchase = (id: string, overrides: Partial<CustomerPurchase> = {}): CustomerPurchase => ({
  customerId: id, customer: {document: null}, status: 'PAID', paidAt: new Date('2026-12-30T12:00:00Z'),
  subtotalInCents: 1000, totalInCents: 1100, refundedInCents: 0, ...overrides
});
describe('dashboard buyer recurrence', () => {
  it('counts repeat purchases within the period once, independently of order ordering', () => {
    const orders = [purchase('a'), purchase('b'), purchase('a'), purchase('a')];
    expect(computeCustomerBreakdown(orders, [])).toEqual({uniqueCustomers:2,newCustomers:1,recurringCustomers:1,newCustomerRate:50,recurringCustomerRate:50});
    expect(computeCustomerBreakdown(orders.reverse(), [])).toEqual(computeCustomerBreakdown(orders, []));
  });
  it('cannot lose recurring buyers when the start moves earlier with the same end', () => {
    const history = [purchase('a'),purchase('b'),purchase('b'),purchase('c')];
    const current = [purchase('a'),purchase('d'),purchase('d')];
    const short=computeCustomerBreakdown(current,history);
    const long=computeCustomerBreakdown([...history,...current],[]);
    expect(short.recurringCustomers).toBe(2); expect(long.recurringCustomers).toBe(3);
  });
  it('consolidates validated CPF across customer records including formatting', () => {
    const a=purchase('a',{customer:{document:'529.982.247-25'}});
    const b=purchase('b',{customer:{document:'52998224725'}});
    expect(computeCustomerBreakdown([a,b],[]).recurringCustomers).toBe(1);
    expect(computeCustomerBreakdown([b],[a]).newCustomers).toBe(0);
  });
  it('does not merge buyers by invalid or missing document, name or shared email', () => {
    expect(computeCustomerBreakdown([purchase('a'),purchase('b')],[]).uniqueCustomers).toBe(2);
    const bad={customer:{document:'11111111111'}};
    expect(computeCustomerBreakdown([purchase('a',bad),purchase('b',bad)],[]).recurringCustomers).toBe(0);
  });
  it.each([
    {status:'REFUNDED'}, {status:'CANCELED'}, {status:'PENDING'}, {paidAt:null},
    {subtotalInCents:0,totalInCents:0}, {refundedInCents:1100}, {refundedInCents:1200}
  ])('excludes non purchases in both current and previous history: %j', overrides => {
    const excluded=purchase('a',overrides);
    expect(computeCustomerBreakdown([purchase('a'),excluded],[]).recurringCustomers).toBe(0);
    expect(computeCustomerBreakdown([purchase('a')],[excluded]).recurringCustomers).toBe(0);
  });
  it('keeps partially refunded purchases with a remaining paid value', () => {
    expect(computeCustomerBreakdown([purchase('a',{refundedInCents:500})],[purchase('a')]).recurringCustomers).toBe(1);
  });
  it('counts one order with multiple admissions as one purchase', () => {
    expect(computeCustomerBreakdown([purchase('a')],[]).recurringCustomers).toBe(0);
  });
  it('returns zero rates for an empty period', () => {
    expect(computeCustomerBreakdown([], [purchase('a')])).toEqual({uniqueCustomers:0,newCustomers:0,recurringCustomers:0,newCustomerRate:0,recurringCustomerRate:0});
  });
});
