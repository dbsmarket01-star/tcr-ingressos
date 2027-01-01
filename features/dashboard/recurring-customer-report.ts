import { buyerKey, computeCustomerBreakdown, isPurchase, type CustomerPurchase } from "@/features/dashboard/customer-breakdown";
import { buildDashboardEventWhere } from "@/features/dashboard/dashboard.service";
import { prisma } from "@/lib/prisma";
import { getReportPeriod } from "@/features/reports/report-period";
import { allocateOrderAmountsAfterRefund } from "@/features/finance/order-refund-allocation";
import { extractBillingType } from "@/features/payments/payment-purchase-summary";
import type { PaymentProvider } from "@prisma/client";

export type RecurringReportOrder = CustomerPurchase & {
  code: string;
  customer: { document: string | null; name: string; email: string };
  event: { id: string; title: string; startsAt?: Date };
  discountInCents: number;
  pixDiscountInCents: number;
  serviceFeeInCents: number;
  cardInterestInCents: number;
  payment: { provider: PaymentProvider; rawPayload: unknown; pixQrCodePayload: string | null } | null;
  items: Array<{ quantity: number; admissionsPerUnit: number }>;
};

export type RecurringPurchase = {
  code: string; paidAt: Date; eventId: string; eventTitle: string;
  commercialUnits: number; admissions: number; ticketAmountInCents: number;
  paymentMethod: "Pix" | "Cartão" | "Outro";
};

export type RecurringCustomerRow = {
  key: string;
  name: string;
  email: string;
  identity: string;
  associatedEmails: string[];
  orderCount: number;
  commercialUnits: number;
  admissions: number;
  ticketAmountInCents: number;
  periodEvents: Array<{ id: string; title: string; orders: number; admissions: number; ticketAmountInCents: number }>;
  purchases: RecurringPurchase[];
  historicalOrders: number;
  historicalAdmissions: number;
  historicalEvents: string[];
};

function quantities(order: RecurringReportOrder) {
  const commercialUnits = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const admissions = order.items.reduce((sum, item) => sum + item.quantity * Math.max(item.admissionsPerUnit, 1), 0);
  return { commercialUnits, admissions };
}

function eventTitle(order: RecurringReportOrder) {
  if (!order.event.startsAt) return order.event.title;
  const date = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(order.event.startsAt);
  return `${order.event.title} · ${date}`;
}

function purchase(order: RecurringReportOrder): RecurringPurchase {
  const amounts = allocateOrderAmountsAfterRefund(order);
  const method = extractBillingType(order.payment?.rawPayload, order.payment?.provider ?? "SIMULATED", Boolean(order.payment?.pixQrCodePayload));
  return {
    code: order.code, paidAt: order.paidAt!, eventId: order.event.id, eventTitle: eventTitle(order),
    ...quantities(order),
    ticketAmountInCents: Math.max(0, amounts.subtotalInCents - amounts.discountInCents - amounts.pixDiscountInCents),
    paymentMethod: method === "PIX" ? "Pix" : method === "CREDIT_CARD" ? "Cartão" : "Outro"
  };
}

export function buildRecurringCustomerRows(periodOrders: RecurringReportOrder[], earlierOrders: RecurringReportOrder[], eventId?: string) {
  const validEarlier = earlierOrders.filter(isPurchase);
  const validPeriod = periodOrders.filter(isPurchase);
  const earlierByBuyer = new Map<string, RecurringReportOrder[]>();
  for (const order of validEarlier) {
    const key = buyerKey(order);
    earlierByBuyer.set(key, [...(earlierByBuyer.get(key) ?? []), order]);
  }
  const periodByBuyer = new Map<string, RecurringReportOrder[]>();
  for (const order of validPeriod) {
    const key = buyerKey(order);
    periodByBuyer.set(key, [...(periodByBuyer.get(key) ?? []), order]);
  }

  const rows: RecurringCustomerRow[] = [];
  for (const [key, current] of periodByBuyer) {
    const earlier = earlierByBuyer.get(key) ?? [];
    if (current.length < 2 && earlier.length === 0) continue;
    const newest = current.reduce((latest, order) =>
      (order.paidAt?.getTime() ?? 0) > (latest.paidAt?.getTime() ?? 0) ? order : latest
    );
    const purchases = current.map(purchase).filter((item) => !eventId || item.eventId === eventId);
    if (!purchases.length) continue;
    const periodEvents = new Map<string, { id: string; title: string; orders: number; admissions: number; ticketAmountInCents: number }>();
    let commercialUnits = 0;
    let admissions = 0;
    let ticketAmountInCents = 0;
    for (const item of purchases) {
      commercialUnits += item.commercialUnits;
      admissions += item.admissions;
      ticketAmountInCents += item.ticketAmountInCents;
      const event = periodEvents.get(item.eventId) ?? { id: item.eventId, title: item.eventTitle, orders: 0, admissions: 0, ticketAmountInCents: 0 };
      event.orders++;
      event.admissions += item.admissions;
      event.ticketAmountInCents += item.ticketAmountInCents;
      periodEvents.set(item.eventId, event);
    }
    const allOrders = [...earlier, ...current];
    const associatedEmails = [...new Set(allOrders.map((order) => order.customer.email.trim().toLowerCase()).filter(Boolean))].sort();
    rows.push({
      key,
      name: newest.customer.name,
      email: newest.customer.email,
      identity: key.startsWith("cpf:") ? `CPF válido · final ${key.slice(-4)}` : "Cadastro individual · CPF não validado",
      associatedEmails,
      orderCount: purchases.length,
      commercialUnits,
      admissions,
      ticketAmountInCents,
      periodEvents: [...periodEvents.values()].sort((a, b) => a.title.localeCompare(b.title, "pt-BR")),
      purchases: purchases.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime()),
      historicalOrders: earlier.length + current.length,
      historicalAdmissions: allOrders.reduce((sum, order) => sum + quantities(order).admissions, 0),
      historicalEvents: [...new Map(allOrders.map((order) => [order.event.id, eventTitle(order)])).values()]
        .sort((a, b) => a.localeCompare(b, "pt-BR"))
    });
  }
  rows.sort((a, b) => b.admissions - a.admissions || a.name.localeCompare(b.name, "pt-BR"));
  const breakdown = computeCustomerBreakdown(periodOrders, earlierOrders);
  if (!eventId && rows.length !== breakdown.recurringCustomers) {
    throw new Error("A listagem de recorrentes não confere com o indicador do dashboard.");
  }
  return { rows, recurringCustomers: rows.length };
}

export async function getRecurringCustomerReport(
  organizationId: string,
  filters: { startDate?: string; endDate?: string; eventId?: string },
  allowedEventIds?: string[] | null
) {
  const period = getReportPeriod({ defaultDaysBack: 6, ...filters });
  const orders = await prisma.order.findMany({
    where: {
      status: "PAID",
      event: buildDashboardEventWhere(organizationId, allowedEventIds),
      paidAt: { lte: period.end }
    },
    orderBy: [{ paidAt: "asc" }, { id: "asc" }],
    select: {
      code: true, customerId: true, customer: { select: { name: true, email: true, document: true } },
      status: true, paidAt: true, subtotalInCents: true, totalInCents: true, refundedInCents: true,
      discountInCents: true, pixDiscountInCents: true, serviceFeeInCents: true, cardInterestInCents: true,
      event: { select: { id: true, title: true, startsAt: true } },
      payment: { select: { provider: true, rawPayload: true, pixQrCodePayload: true } },
      items: { select: { quantity: true, admissionsPerUnit: true } }
    }
  });
  const periodOrders = orders.filter((order) => order.paidAt && order.paidAt >= period.start);
  const earlierOrders = orders.filter((order) => order.paidAt && order.paidAt < period.start);
  const events = [...new Map(periodOrders.filter(isPurchase).map((order) => [order.event.id, { id: order.event.id, title: eventTitle(order) }])).values()]
    .sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  const selectedEventId = events.some((event) => event.id === filters.eventId) ? filters.eventId : undefined;
  return { ...buildRecurringCustomerRows(periodOrders, earlierOrders, selectedEventId), events, selectedEventId, period: {
    startDate: period.startDateInput, endDate: period.endDateInput
  } };
}
