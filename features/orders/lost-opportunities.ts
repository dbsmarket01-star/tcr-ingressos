import { OrderStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getAdmissionCount } from "@/features/tickets/admission-count";
import { orderEventActivityWhere } from "./event-activity";

type Filters = {
  eventId?: string;
  startDate?: string;
  endDate?: string;
  city?: string;
  state?: string;
  eventActivity?: string;
};

type Candidate = {
  id: string;
  eventId: string;
  createdAt: Date;
  expiresAt: Date | null;
  status: OrderStatus;
  totalInCents: number;
  customer: { id: string; email: string; document: string | null };
  payment?: { status: string } | null;
  items: Array<{ quantity: number; admissionsPerUnit: number | null }>;
};

export type LostOpportunityRow = {
  eventId: string;
  eventTitle: string;
  people: number;
  orders: number;
  admissions: number;
  potentialInCents: number;
};

export function buyerKey(customer: Candidate["customer"]) {
  const document = customer.document?.replace(/\D/g, "");
  if (document && (document.length === 11 || document.length === 14)) return `document:${document}`;
  const email = customer.email.trim().toLowerCase();
  return email ? `email:${email}` : `customer:${customer.id}`;
}

export function summarizeLostOpportunities(
  candidates: Candidate[],
  paidBuyers: Set<string>,
  eventTitles: Map<string, string>,
  now = new Date()
): LostOpportunityRow[] {
  const rows = new Map<string, LostOpportunityRow>();
  const latestByBuyer = new Map<string, Candidate>();
  for (const order of candidates) {
    if (order.payment?.status === "APPROVED" || order.payment?.status === "REFUNDED") continue;
    const deadline = order.expiresAt ?? new Date(order.createdAt.getTime() + 24 * 60 * 60 * 1000);
    if (deadline > now || order.createdAt > now) continue;
    const key = `${order.eventId}:${buyerKey(order.customer)}`;
    if (paidBuyers.has(key)) continue;
    const previous = latestByBuyer.get(key);
    if (!previous || previous.createdAt < order.createdAt) latestByBuyer.set(key, order);
    const row = rows.get(order.eventId) ?? {
      eventId: order.eventId,
      eventTitle: eventTitles.get(order.eventId) ?? "Evento",
      people: 0,
      orders: 0,
      admissions: 0,
      potentialInCents: 0
    };
    row.orders += 1;
    rows.set(order.eventId, row);
  }
  for (const order of latestByBuyer.values()) {
    const row = rows.get(order.eventId)!;
    row.people += 1;
    row.admissions += getAdmissionCount(order.items);
    row.potentialInCents += order.totalInCents;
  }
  return [...rows.values()].sort((a, b) => b.potentialInCents - a.potentialInCents || a.eventTitle.localeCompare(b.eventTitle, "pt-BR"));
}

export async function getLostOpportunities(
  filters: Filters,
  organizationId: string,
  allowedEventIds?: string[] | null
) {
  const eventWhere: Prisma.EventWhereInput = {
    organizationId,
    status: { notIn: ["DRAFT", "CANCELED"] },
    ...(allowedEventIds ? { id: { in: allowedEventIds } } : {}),
    ...(filters.city ? { city: filters.city } : {}),
    ...(filters.state ? { state: filters.state } : {}),
    AND: [orderEventActivityWhere(filters.eventActivity)]
  };
  const createdAt = {
    ...(filters.startDate ? { gte: new Date(`${filters.startDate}T00:00:00-03:00`) } : {}),
    ...(filters.endDate ? { lte: new Date(`${filters.endDate}T23:59:59.999-03:00`) } : {})
  };
  const events = await prisma.event.findMany({
    where: { ...eventWhere, ...(filters.eventId ? { id: filters.eventId } : {}) },
    select: { id: true, title: true }
  });
  if (!events.length) return [];
  const eventIds = events.map((event) => event.id);
  const candidates = await prisma.order.findMany({
    where: {
      eventId: { in: eventIds },
      status: { in: [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELED] },
      paidAt: null,
      createdAt
    },
    select: {
      id: true, eventId: true, createdAt: true, expiresAt: true, status: true, totalInCents: true,
      customer: { select: { id: true, email: true, document: true } },
      payment: { select: { status: true } },
      items: { select: { quantity: true, admissionsPerUnit: true } }
    }
  });
  if (!candidates.length) return [];
  const candidateEventIds = [...new Set(candidates.map((order) => order.eventId))];
  const buyers = await prisma.order.findMany({
    where: {
      eventId: { in: candidateEventIds },
      OR: [
        { status: { in: [OrderStatus.PAID, OrderStatus.REFUNDED] } },
        { paidAt: { not: null } },
        { payment: { is: { status: { in: ["APPROVED", "REFUNDED"] } } } }
      ]
    },
    select: { eventId: true, customer: { select: { id: true, email: true, document: true } } }
  });
  const paidBuyers = new Set(buyers.map((order) => `${order.eventId}:${buyerKey(order.customer)}`));
  return summarizeLostOpportunities(candidates, paidBuyers, new Map(events.map((event) => [event.id, event.title])));
}
