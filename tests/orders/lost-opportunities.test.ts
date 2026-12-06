import { describe, expect, it } from "vitest";
import { OrderStatus, PaymentStatus } from "@prisma/client";
import { buyerKey, customerContactKeys, summarizeLostOpportunities } from "@/features/orders/lost-opportunities";

const now = new Date("2026-12-06T15:00:00.000Z");
const customer = { id: "buyer-1", email: "BUYER@EXAMPLE.COM", document: "123.456.789-01", phone: "+55 (11) 98765-4321" };
type Candidate = Parameters<typeof summarizeLostOpportunities>[0][number];
const base: Candidate = {
  id: "first",
  eventId: "event-a",
  createdAt: new Date("2026-11-10T15:00:00.000Z"),
  expiresAt: new Date("2026-11-11T15:00:00.000Z"),
  status: OrderStatus.EXPIRED,
  subtotalInCents: 8000,
  discountInCents: 0,
  totalInCents: 10000,
  customer,
  payment: { status: PaymentStatus.CANCELED },
  items: [{ quantity: 2, admissionsPerUnit: 1 }]
};
const titles = new Map([["event-a", "Evento A"]]);
const report = (candidates: Candidate[], paid: Array<{ eventId: string; customer: typeof customer }> = []) =>
  summarizeLostOpportunities(candidates, paid, titles, now);

describe("lost opportunities", () => {
  it("normalizes CPF, email and mobile phones with country code or missing ninth digit", () => {
    expect(buyerKey(customer)).toBe("document:12345678901");
    expect(customerContactKeys(customer)).toEqual(["document:12345678901", "email:buyer@example.com", "phone:1187654321"]);
    expect(customerContactKeys({ ...customer, phone: "11 8765-4321" })[2]).toBe("phone:1187654321");
  });

  it("counts one contact, the latest attempt and separates tickets from fees", () => {
    expect(report([
      base,
      { ...base, id: "second", createdAt: new Date("2026-11-12T15:00:00.000Z"), subtotalInCents: 15000, totalInCents: 20000, items: [{ quantity: 1, admissionsPerUnit: 2 }] }
    ])).toEqual([{ eventId: "event-a", eventTitle: "Evento A", people: 1, orders: 2, admissions: 2, ticketPotentialInCents: 15000, feePotentialInCents: 5000, potentialInCents: 20000 }]);
  });

  it.each(["document", "phone", "email"] as const)("removes a later purchase with the same %s even under another name", (field) => {
    const other = { ...customer, id: "buyer-2", document: "98765432100", phone: "22 99999-0000", email: "other@example.com" };
    if (field === "document") other.document = customer.document;
    if (field === "phone") other.phone = "11 8765-4321";
    if (field === "email") other.email = "buyer@example.com";
    expect(report([base], [{ eventId: "event-a", customer: other }])).toEqual([]);
  });

  it("removes a connected group if one of its unpaid attempts matches a later buyer", () => {
    const secondCustomer = { ...customer, id: "buyer-2", document: "98765432100", email: "second@example.com" };
    const paidCustomer = { ...secondCustomer, id: "buyer-3", phone: "22 99999-0000" };
    expect(report([base, { ...base, id: "second", customer: secondCustomer }], [{ eventId: "event-a", customer: paidCustomer }])).toEqual([]);
  });

  it("does not call a pending charge or an open reservation lost", () => {
    expect(report([{ ...base, payment: { status: PaymentStatus.PENDING } }])).toEqual([]);
    expect(report([{ ...base, status: OrderStatus.PENDING_PAYMENT }])).toEqual([]);
    expect(report([{ ...base, expiresAt: new Date("2026-12-07T15:00:00.000Z") }])).toEqual([]);
  });

  it("does not count a canceled sibling while the same contact has a pending charge", () => {
    expect(report([base, { ...base, id: "pending", payment: { status: PaymentStatus.PENDING } }])).toEqual([]);
  });

  it("keeps different events separate", () => {
    expect(report([base], [{ eventId: "event-b", customer }])).toHaveLength(1);
  });
});
