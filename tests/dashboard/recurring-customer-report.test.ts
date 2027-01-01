import { describe, expect, it } from "vitest";
import { buildRecurringCustomerRows, type RecurringReportOrder } from "@/features/dashboard/recurring-customer-report";

function order(code: string, buyer: string, eventId: string, overrides: Partial<RecurringReportOrder> = {}): RecurringReportOrder {
  return {
    code, customerId: buyer, customer: { name: buyer, email: `${buyer}@example.test`, document: null },
    status: "PAID", paidAt: new Date("2026-12-30T12:00:00Z"), subtotalInCents: 1000,
    totalInCents: 1100, refundedInCents: 0, event: { id: eventId, title: `Evento ${eventId}` },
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
    expect(buildRecurringCustomerRows([current], [earlier]).recurringCustomers).toBe(1);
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
});
