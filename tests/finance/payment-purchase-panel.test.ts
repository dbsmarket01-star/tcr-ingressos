import React from "react";
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PaymentPurchasePanel } from "@/components/admin/PaymentPurchasePanel";
import { summarizePaymentPurchases } from "@/features/payments/payment-purchase-summary";
const summary = summarizePaymentPurchases([{ id: "1", status: "PAID", totalInCents: 12000, subtotalInCents: 10000, serviceFeeInCents: 2000, cardInterestInCents: 0, payment: { provider: "ASAAS", rawPayload: { billingType: "CREDIT_CARD", installmentCount: 3 }, pixQrCodePayload: null } }]);
it("restricts the visible amounts to tickets for sales viewers", () => {
  const html = renderToStaticMarkup(React.createElement(PaymentPurchasePanel, {summary, ticketsOnly: true}));
  expect(html).toContain("100,00"); expect(html).not.toContain("120,00");
  expect(html).toContain("1 compra paga"); expect(html).toContain("100%");
});
it("renders a finite empty state", () => {
  const empty = renderToStaticMarkup(React.createElement(PaymentPurchasePanel, {summary: summarizePaymentPurchases([])}));
  expect(empty).toContain("Nenhuma compra paga no cartão"); expect(empty).not.toContain("NaN");
});
