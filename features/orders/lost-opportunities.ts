import { OrderStatus, PaymentStatus, Prisma } from "@prisma/client";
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

type CustomerIdentity = {
  id: string;
  email: string;
  document: string | null;
  phone: string | null;
};

type Candidate = {
  id: string;
  eventId: string;
  createdAt: Date;
  expiresAt: Date | null;
  status: OrderStatus;
  subtotalInCents: number;
  discountInCents: number;
  totalInCents: number;
  customer: CustomerIdentity;
  payment?: { status: PaymentStatus } | null;
  items: Array<{ quantity: number; admissionsPerUnit: number | null }>;
};

type PaidBuyer = { eventId: string; customer: CustomerIdentity };

export type LostOpportunityRow = {
  eventId: string;
  eventTitle: string;
  people: number;
  orders: number;
  admissions: number;
  ticketPotentialInCents: number;
  feePotentialInCents: number;
  potentialInCents: number;
};

function digits(value: string | null) {
  return (value ?? "").replace(/\D/g, "");
}

function normalizedPhone(value: string | null) {
  let phone = digits(value);
  if ((phone.length === 12 || phone.length === 13) && phone.startsWith("55")) phone = phone.slice(2);
  if (phone.length !== 10 && phone.length !== 11) return "";
  if (/^(\d)\1+$/.test(phone)) return "";
  // Some buyers omit the ninth mobile digit. Both versions must match.
  return phone.length === 11 && phone[2] === "9" ? phone.slice(0, 2) + phone.slice(3) : phone;
}

export function customerContactKeys(customer: CustomerIdentity) {
  const document = digits(customer.document);
  const email = customer.email.trim().toLowerCase();
  const phone = normalizedPhone(customer.phone);
  return [
    ...(document.length === 11 || document.length === 14 ? [`document:${document}`] : []),
    ...(email && email.includes("@") ? [`email:${email}`] : []),
    ...(phone ? [`phone:${phone}`] : [])
  ];
}

// Kept for consumers that need one stable display/grouping key, not for matching
// purchases: a later purchase may use a different CPF but the same contact.
export function buyerKey(customer: CustomerIdentity) {
  return customerContactKeys(customer)[0] ?? `customer:${customer.id}`;
}

export function summarizeLostOpportunities(
  candidates: Candidate[],
  paidBuyers: PaidBuyer[],
  eventTitles: Map<string, string>,
  now = new Date()
): LostOpportunityRow[] {
  const paidKeys = new Set(paidBuyers.flatMap((buyer) =>
    customerContactKeys(buyer.customer).map((key) => `${buyer.eventId}:${key}`)
  ));
  const eligible = candidates.filter((order) => {
    if (order.payment?.status === PaymentStatus.APPROVED || order.payment?.status === PaymentStatus.REFUNDED) return false;
    const deadline = order.expiresAt ?? new Date(order.createdAt.getTime() + 24 * 60 * 60 * 1000);
    if (deadline > now || order.createdAt > now) return false;
    return true;
  });

  // Connected contacts are one opportunity per event, even if the person
  // changed CPF, e-mail or telephone between several unpaid attempts.
  const parent = eligible.map((_, index) => index);
  function root(index: number): number {
    if (parent[index] !== index) parent[index] = root(parent[index]);
    return parent[index];
  }
  const firstByKey = new Map<string, number>();
  eligible.forEach((order, index) => {
    const keys = customerContactKeys(order.customer);
    if (!keys.length) keys.push(`customer:${order.customer.id}`);
    for (const key of keys) {
      const scopedKey = `${order.eventId}:${key}`;
      const first = firstByKey.get(scopedKey);
      if (first === undefined) firstByKey.set(scopedKey, index);
      else parent[root(index)] = root(first);
    }
  });

  const groups = new Map<number, { latest: Candidate; orders: number; converted: boolean; unresolved: boolean }>();
  eligible.forEach((order, index) => {
    const key = root(index);
    const converted = customerContactKeys(order.customer).some((contact) => paidKeys.has(`${order.eventId}:${contact}`));
    const unresolved = (
      (order.status !== OrderStatus.EXPIRED && order.status !== OrderStatus.CANCELED) ||
      (order.payment?.status !== PaymentStatus.CANCELED && order.payment?.status !== PaymentStatus.FAILED)
    );
    const group = groups.get(key);
    if (!group) groups.set(key, { latest: order, orders: 1, converted, unresolved });
    else {
      group.orders++;
      group.converted ||= converted;
      group.unresolved ||= unresolved;
      if (order.createdAt > group.latest.createdAt) group.latest = order;
    }
  });

  const rows = new Map<string, LostOpportunityRow>();
  for (const group of groups.values()) {
    if (group.converted || group.unresolved) continue;
    const order = group.latest;
    const row = rows.get(order.eventId) ?? {
      eventId: order.eventId,
      eventTitle: eventTitles.get(order.eventId) ?? "Evento",
      people: 0,
      orders: 0,
      admissions: 0,
      ticketPotentialInCents: 0,
      feePotentialInCents: 0,
      potentialInCents: 0
    };
    const ticketPotential = Math.max(0, Math.min(order.totalInCents, order.subtotalInCents - order.discountInCents));
    row.people++;
    row.orders += group.orders;
    row.admissions += getAdmissionCount(order.items);
    row.ticketPotentialInCents += ticketPotential;
    row.feePotentialInCents += order.totalInCents - ticketPotential;
    row.potentialInCents += order.totalInCents;
    rows.set(order.eventId, row);
  }
  return [...rows.values()].sort((a, b) =>
    b.ticketPotentialInCents - a.ticketPotentialInCents || a.eventTitle.localeCompare(b.eventTitle, "pt-BR")
  );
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
      id: true, eventId: true, createdAt: true, expiresAt: true, status: true,
      subtotalInCents: true, discountInCents: true, totalInCents: true,
      customer: { select: { id: true, email: true, document: true, phone: true } },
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
        { payment: { is: { status: { in: [PaymentStatus.APPROVED, PaymentStatus.REFUNDED] } } } }
      ]
    },
    select: { eventId: true, customer: { select: { id: true, email: true, document: true, phone: true } } }
  });
  return summarizeLostOpportunities(candidates, buyers, new Map(events.map((event) => [event.id, event.title])));
}
