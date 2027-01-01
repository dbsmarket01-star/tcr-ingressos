import { buyerKey, computeCustomerBreakdown, isPurchase, type CustomerPurchase } from "@/features/dashboard/customer-breakdown";
import { buildDashboardEventWhere } from "@/features/dashboard/dashboard.service";
import { prisma } from "@/lib/prisma";
import { getReportPeriod } from "@/features/reports/report-period";

export type RecurringReportOrder = CustomerPurchase & {
  code: string;
  customer: { document: string | null; name: string; email: string };
  event: { id: string; title: string };
  items: Array<{ quantity: number; admissionsPerUnit: number }>;
};

export type RecurringCustomerRow = {
  key: string;
  name: string;
  email: string;
  orderCount: number;
  commercialUnits: number;
  admissions: number;
  periodEvents: Array<{ id: string; title: string; orders: number; admissions: number }>;
  historicalOrders: number;
  historicalAdmissions: number;
  historicalEvents: string[];
};

function quantities(order: RecurringReportOrder) {
  const commercialUnits = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const admissions = order.items.reduce((sum, item) => sum + item.quantity * Math.max(item.admissionsPerUnit, 1), 0);
  return { commercialUnits, admissions };
}

export function buildRecurringCustomerRows(periodOrders: RecurringReportOrder[], earlierOrders: RecurringReportOrder[]) {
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
    const periodEvents = new Map<string, { id: string; title: string; orders: number; admissions: number }>();
    let commercialUnits = 0;
    let admissions = 0;
    for (const order of current) {
      const count = quantities(order);
      commercialUnits += count.commercialUnits;
      admissions += count.admissions;
      const event = periodEvents.get(order.event.id) ?? { id: order.event.id, title: order.event.title, orders: 0, admissions: 0 };
      event.orders++;
      event.admissions += count.admissions;
      periodEvents.set(order.event.id, event);
    }
    rows.push({
      key,
      name: newest.customer.name,
      email: newest.customer.email,
      orderCount: current.length,
      commercialUnits,
      admissions,
      periodEvents: [...periodEvents.values()].sort((a, b) => a.title.localeCompare(b.title, "pt-BR")),
      historicalOrders: earlier.length + current.length,
      historicalAdmissions: [...earlier, ...current].reduce((sum, order) => sum + quantities(order).admissions, 0),
      historicalEvents: [...new Map([...earlier, ...current].map((order) => [order.event.id, order.event.title])).values()]
        .sort((a, b) => a.localeCompare(b, "pt-BR"))
    });
  }
  rows.sort((a, b) => b.admissions - a.admissions || a.name.localeCompare(b.name, "pt-BR"));
  const breakdown = computeCustomerBreakdown(periodOrders, earlierOrders);
  if (rows.length !== breakdown.recurringCustomers) {
    throw new Error("A listagem de recorrentes não confere com o indicador do dashboard.");
  }
  return { rows, recurringCustomers: rows.length };
}

export async function getRecurringCustomerReport(
  organizationId: string,
  filters: { startDate?: string; endDate?: string },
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
      event: { select: { id: true, title: true } },
      items: { select: { quantity: true, admissionsPerUnit: true } }
    }
  });
  const periodOrders = orders.filter((order) => order.paidAt && order.paidAt >= period.start);
  const earlierOrders = orders.filter((order) => order.paidAt && order.paidAt < period.start);
  return { ...buildRecurringCustomerRows(periodOrders, earlierOrders), period: {
    startDate: period.startDateInput, endDate: period.endDateInput
  } };
}
