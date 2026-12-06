import { describe, expect, it } from "vitest";
import { OrderStatus } from "@prisma/client";
import { buyerKey, summarizeLostOpportunities } from "@/features/orders/lost-opportunities";

const now = new Date("2026-12-06T15:00:00.000Z");
const customer = { id: "buyer-1", email: "BUYER@EXAMPLE.COM", document: "123.456.789-01" };
const base = {
  eventId: "event-a",
  createdAt: new Date("2026-11-10T15:00:00.000Z"),
  expiresAt: new Date("2026-11-11T15:00:00.000Z"),
  status: OrderStatus.EXPIRED,
  totalInCents: 10000,
  customer,
  items: [{ quantity: 2, admissionsPerUnit: 1 }]
};
const titles = new Map([["event-a", "Evento A"]]);

describe("lost opportunities", () => {
  it("recognizes the same buyer by normalized document", () => {
    expect(buyerKey(customer)).toBe("document:12345678901");
    expect(buyerKey({ id: "buyer-2", email: "other@example.com", document: "12345678901" })).toBe(buyerKey(customer));
  });

  it("counts one person and latest potential, but all unpaid orders", () => {
    const rows = summarizeLostOpportunities([
      { ...base, id: "first" },
      { ...base, id: "second", createdAt: new Date("2026-11-12T15:00:00.000Z"), totalInCents: 20000, items: [{ quantity: 1, admissionsPerUnit: 2 }] }
    ], new Set(), titles, now);
    expect(rows).toEqual([{ eventId: "event-a", eventTitle: "Evento A", people: 1, orders: 2, admissions: 2, potentialInCents: 20000 }]);
  });

  it("removes the buyer after any paid order in that event", () => {
    expect(summarizeLostOpportunities([{ ...base, id: "old" }], new Set([`event-a:${buyerKey(customer)}`]), titles, now)).toEqual([]);
  });

  it("does not call an open 24-hour reservation lost", () => {
    expect(summarizeLostOpportunities([{ ...base, id: "open", expiresAt: new Date("2026-12-07T15:00:00.000Z") }], new Set(), titles, now)).toEqual([]);
  });

  it("does not call an approved payment lost even before the order is updated", () => {
    expect(summarizeLostOpportunities([{ ...base, id: "processing", payment: { status: "APPROVED" } }], new Set(), titles, now)).toEqual([]);
  });
});
