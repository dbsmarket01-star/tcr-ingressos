import { describe, expect, it } from "vitest";
import { buildRecurringCustomerRows, type RecurringReportOrder } from "@/features/dashboard/recurring-customer-report";

function order(code: string, buyer: string, eventId: string, overrides: Partial<RecurringReportOrder> = {}): RecurringReportOrder {
  return {
    code, customerId: buyer, customer: { name: buyer, email: `${buyer}@example.test`, document: null },
    status: "PAID", paidAt: new Date("2026-12-30T12:00:00Z"), subtotalInCents: 1000,
    totalInCents: 1100, refundedInCents: 0, discountInCents: 0, pixDiscountInCents: 0,
    serviceFeeInCents: 100, cardInterestInCents: 0,
    payment: { provider: "ASAAS", rawPayload: { billingType: "PIX" }, pixQrCodePayload: null },
    event: { id: eventId, title: `Evento ${eventId}` },
    items: [{ quantity: 1, admissionsPerUnit: 1 }], ...overrides
  };
}

describe("recurring customer detail report", () => {
  it("matches the dashboard for repeat purchases inside the selected period", () => {
    const result = buildRecurringCustomerRows([
      order("1", "ana", "a", { items: [{ quantity: 1, admissionsPerUnit: 2 }] }),
      order("2", "ana", "b", { items: [{ quantity: 2, admissionsPerUnit: 1 }] }),
      order("3", "bia", "a")
    ], []);
    expect(result.recurringCustomers).toBe(1);
    expect(result.rows[0]).toMatchObject({ name: "ana", orderCount: 2, commercialUnits: 3, admissions: 4, historicalOrders: 2, historicalAdmissions: 4 });
    expect(result.rows[0].periodEvents.map(event => event.title)).toEqual(["Evento a", "Evento b"]);
  });

  it("includes prior purchases for classification and separate historical counts", () => {
    const result = buildRecurringCustomerRows([
      order("2", "ana", "b", { items: [{ quantity: 1, admissionsPerUnit: 10 }] })
    ], [order("1", "ana", "a")]);
    expect(result.recurringCustomers).toBe(1);
    expect(result.rows[0]).toMatchObject({ orderCount: 1, commercialUnits: 1, admissions: 10, historicalOrders: 2, historicalAdmissions: 11 });
    expect(result.rows[0].historicalEvents).toEqual(["Evento a", "Evento b"]);
  });

  it("groups valid CPF but never merges missing documents by name or email", () => {
    const current = order("2", "new-record", "a", { customer: { name: "Ana", email: "ana@example.test", document: "529.982.247-25" } });
    const earlier = order("1", "old-record", "a", { customer: { name: "Ana", email: "other@example.test", document: "52998224725" } });
    const linked = buildRecurringCustomerRows([current], [earlier]);
    expect(linked.recurringCustomers).toBe(1);
    expect(linked.rows[0].identity).toContain("CPF válido");
    expect(linked.rows[0].associatedEmails).toEqual(["ana@example.test", "other@example.test"]);
    expect(buildRecurringCustomerRows([order("2", "new-record", "a")], [order("1", "old-record", "a")]).recurringCustomers).toBe(0);
  });

  it("excludes courtesy and fully refunded purchases from recurrence and ticket totals", () => {
    const result = buildRecurringCustomerRows([
      order("1", "ana", "a"),
      order("2", "ana", "a", { subtotalInCents: 0, totalInCents: 0 }),
      order("3", "ana", "a", { refundedInCents: 1100 })
    ], []);
    expect(result.rows).toEqual([]);
  });

  it("counts a distinct buyer once across several qualifying purchases", () => {
    const result = buildRecurringCustomerRows([order("1", "ana", "a"), order("2", "ana", "a"), order("3", "ana", "b")], []);
    expect(result.recurringCustomers).toBe(1);
    expect(result.rows[0].orderCount).toBe(3);
    expect(result.rows[0].periodEvents).toHaveLength(2);
  });

  it("filters purchases by event while keeping recurrence across all events", () => {
    const result = buildRecurringCustomerRows([order("1", "ana", "a"), order("2", "ana", "b")], [], "b");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ orderCount: 1, ticketAmountInCents: 1000, admissions: 1 });
    expect(result.rows[0].purchases.map((purchase) => purchase.code)).toEqual(["2"]);
  });

  it("distinguishes events that have the same title but different dates", () => {
    const first = order("1", "ana", "a", { event: { id: "a", title: "Rodrigo em Sorocaba", startsAt: new Date("2026-11-30T23:00:00Z") } });
    const second = order("2", "ana", "b", { event: { id: "b", title: "Rodrigo em Sorocaba", startsAt: new Date("2027-04-10T23:00:00Z") } });
    const result = buildRecurringCustomerRows([first, second], []);
    expect(result.rows[0].periodEvents.map((event) => event.title)).toEqual(expect.arrayContaining([
      "Rodrigo em Sorocaba · 30/11/2026", "Rodrigo em Sorocaba · 10/04/2027"
    ]));
  });

  it("shows only ticket value after discounts and refund allocation, never fees or interest", () => {
    const result = buildRecurringCustomerRows([
      order("1", "ana", "a", { subtotalInCents: 10000, discountInCents: 1000, pixDiscountInCents: 500, totalInCents: 10000, payment: { provider: "ASAAS", rawPayload: { billingType: "PIX" }, pixQrCodePayload: null } }),
      order("2", "ana", "a", { subtotalInCents: 20000, discountInCents: 0, totalInCents: 25000, serviceFeeInCents: 2000, cardInterestInCents: 3000, payment: { provider: "ASAAS", rawPayload: { billingType: "CREDIT_CARD" }, pixQrCodePayload: null } })
    ], []);
    expect(result.rows[0].ticketAmountInCents).toBe(28500);
    expect(result.rows[0].purchases.map((purchase) => purchase.paymentMethod)).toEqual(["Pix", "Cartão"]);
  });
});
