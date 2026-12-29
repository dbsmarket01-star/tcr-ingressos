import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("@/components/admin/AdminShell", () => ({ AdminShell: ({ children }: { children: React.ReactNode }) => React.createElement("main", null, children) }));
vi.mock("@/components/admin/SalesViewerChart", () => ({ SalesViewerChart: () => React.createElement("div", null, "Vendas por dia") }));
import { SalesViewerDashboard } from "@/components/admin/SalesViewerDashboard";
import { summarizePaymentPurchases } from "@/features/payments/payment-purchase-summary";
import { canViewPaymentPanel } from "@/features/auth/payment-panel-access";
const dashboard = { period: { startDate: "2026-12-29", endDate: "2026-12-29" }, salesByDay: [], eventSales: [], kpis: { ticketSalesInCents: 10000, paidTickets: 2, paidOrders: 1 }, paymentMethods: summarizePaymentPurchases([]) } as unknown as React.ComponentProps<typeof SalesViewerDashboard>["dashboard"];
it.each(["cmv2i9h8x0001kd1c31q0og58", "cmv2i9hk60004kd1cra1tk752"])("does not render payment overview for restricted account %s", id => {
  const html = renderToStaticMarkup(React.createElement(SalesViewerDashboard, {dashboard, showPaymentPanel: canViewPaymentPanel({id,organizationId:"cmoab7ubu0000kd47aoq4jp15"})}));
  expect(html).not.toContain("Meios de pagamento"); expect(html).not.toContain("Compras no cartão");
  expect(html).toContain("Vendas por dia"); expect(html).toContain("Vendas por evento"); expect(html).toContain("100,00");
});
it("fails closed when no explicit permission was supplied", () => {
  expect(renderToStaticMarkup(React.createElement(SalesViewerDashboard, {dashboard}))).not.toContain("Meios de pagamento");
});
