import { describe, expect, it } from "vitest";
import { buildRecurringCustomersPdf } from "@/features/reports/recurring-customers-pdf";

describe("recurring customers PDF", () => {
  it("renders each buyer and event with a valid PDF header", () => {
    const pdf = buildRecurringCustomersPdf({
      period: { startDate: "2026-12-26", endDate: "2027-01-01" }, recurringCustomers: 1,
      rows: [{ key: "customer:1", name: "Ana Silva", email: "ana@example.test", orderCount: 2,
        identity: "CPF válido · final 1234", associatedEmails: ["ana@example.test"],
        commercialUnits: 2, admissions: 11, ticketAmountInCents: 20000,
        historicalOrders: 3, historicalAdmissions: 12,
        periodEvents: [{ id: "e1", title: "Rodrigo Teaser em Santo Andre", orders: 2, admissions: 11, ticketAmountInCents: 20000 }],
        purchases: [{ code: "ING-1", paidAt: new Date("2026-12-30T12:00:00Z"), eventId: "e1", eventTitle: "Rodrigo Teaser em Santo Andre", commercialUnits: 2, admissions: 11, ticketAmountInCents: 20000, paymentMethod: "Pix" }],
        historicalEvents: ["Geriatricus", "Rodrigo Teaser em Santo Andre"] }]
    });
    expect(pdf.subarray(0, 8).toString()).toBe("%PDF-1.4");
    expect(pdf.toString()).toContain("Ana Silva");
    expect(pdf.toString()).toContain("Rodrigo Teaser em Santo Andre");
    expect(pdf.toString()).toContain("11 ingresso\\(s\\)");
    expect(pdf.toString()).toContain("Pix");
    expect(pdf.toString()).toContain("200,00");
  });
});
