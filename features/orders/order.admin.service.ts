import { summarizePaymentPurchases } from "@/features/payments/payment-purchase-summary";
import { activeOrderEventWhere, orderEventActivityWhere } from "./event-activity";
import { EventStatus, OrderStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { expirePendingOrders } from "./order.service";
import { allocateOrderAmountsAfterRefund } from "@/features/finance/order-refund-allocation";

export type AdminOrderFilters = {
  eventActivity?: string;
  eventId?: string;
  lotId?: string;
  status?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  city?: string;
  state?: string;
  origin?: string;
};

type EventScope = string[] | null | undefined;

type OrderReferenceDate = {
  status: OrderStatus;
  paidAt: Date | null;
  createdAt: Date;
  refundedAt?: Date | null;
  canceledAt?: Date | null;
};

export function getOrderReferenceDate(order: OrderReferenceDate) {
  if(order.status === OrderStatus.REFUNDED) return order.refundedAt ?? order.canceledAt ?? order.createdAt;
  return order.status === OrderStatus.PAID && order.paidAt ? order.paidAt : order.createdAt;
}

export function sortOrdersByReferenceDateDesc<T extends OrderReferenceDate>(orders: T[]) {
  return [...orders].sort((left, right) => {
    const referenceDifference = getOrderReferenceDate(right).getTime() - getOrderReferenceDate(left).getTime();

    return referenceDifference || right.createdAt.getTime() - left.createdAt.getTime();
  });
}

function parseStartDate(value?: string) {
  if (!value) {
    return undefined;
  }

  return new Date(`${value}T00:00:00-03:00`);
}

function parseEndDate(value?: string) {
  if (!value) {
    return undefined;
  }

  return new Date(`${value}T23:59:59.999-03:00`);
}

function parseStatus(value?: string) {
  const normalizedValue = value?.trim().toUpperCase();

  if (!normalizedValue || normalizedValue === "ALL" || !Object.values(OrderStatus).includes(normalizedValue as OrderStatus)) {
    return undefined;
  }

  return normalizedValue as OrderStatus;
}

function buildDateRangeWhere(startDate?: Date, endDate?: Date) {
  return {
    ...(startDate ? { gte: startDate } : {}),
    ...(endDate ? { lte: endDate } : {})
  };
}

function buildOrderDateWhere(
  startDate: Date | undefined,
  endDate: Date | undefined,
  status: OrderStatus | undefined
): Prisma.OrderWhereInput {
  if (!startDate && !endDate) {
    return {};
  }

  const dateRange = buildDateRangeWhere(startDate, endDate);

  if(status === OrderStatus.REFUNDED) return {OR:[{refundedAt:dateRange},{refundedAt:null,canceledAt:dateRange}]};

  if (status === OrderStatus.PAID) {
    return {
      paidAt: dateRange
    };
  }

  if (status) {
    return {
      createdAt: dateRange
    };
  }

  return {
    OR: [
      {
        status: OrderStatus.PAID,
        paidAt: dateRange
      },
      {
        status: {
          not: OrderStatus.PAID
        },
        createdAt: dateRange
      }
    ]
  };
}

function buildOrderEventWhere(organizationId: string, allowedEventIds?: EventScope): Prisma.EventWhereInput {
  return {
    organizationId,
    status: {
      not: EventStatus.DRAFT
    },
    ...(allowedEventIds ? { id: { in: allowedEventIds } } : {})
  };
}

function buildOrderWhere(
  filters: AdminOrderFilters,
  organizationId: string,
  allowedEventIds?: EventScope
): Prisma.OrderWhereInput {
  const startDate = parseStartDate(filters.startDate);
  const endDate = parseEndDate(filters.endDate);
  const status = parseStatus(filters.status);
  const search = filters.search?.trim();
  const dateWhere = buildOrderDateWhere(startDate, endDate, status);
  const searchWhere: Prisma.OrderWhereInput = search
    ? {
        OR: [
          { code: { contains: search, mode: "insensitive" } },
          { couponCode: { contains: search, mode: "insensitive" } },
          { customer: { name: { contains: search, mode: "insensitive" } } },
          { customer: { email: { contains: search, mode: "insensitive" } } },
          { customer: { phone: { contains: search, mode: "insensitive" } } },
          { customer: { document: { contains: search, mode: "insensitive" } } },
          { churchName: { contains: search, mode: "insensitive" } },
          { event: { title: { contains: search, mode: "insensitive" } } }
        ]
      }
    : {};
  const eventWhere: Prisma.EventWhereInput = {
    ...buildOrderEventWhere(organizationId, allowedEventIds),
    AND: [orderEventActivityWhere(filters.eventActivity)],
    ...(filters.city ? { city: filters.city } : {}),
    ...(filters.state ? { state: filters.state } : {})
  };

  return {
    event: eventWhere,
    ...(filters.origin === "paid_whatsapp" ? {
      utmSource: { equals: "whatsapp", mode: "insensitive" as const },
      utmMedium: { equals: "meta_ads", mode: "insensitive" as const },
      utmTerm: "verified_meta_referral"
    } : {}),
    ...(filters.eventId ? { eventId: filters.eventId } : {}),
    ...(filters.lotId ? { items: { some: { lotId: filters.lotId } } } : {}),
    ...(status ? { status } : {}),
    ...((startDate || endDate) && search ? { AND: [dateWhere, searchWhere] } : {}),
    ...((startDate || endDate) && !search ? dateWhere : {}),
    ...(search && !startDate && !endDate ? searchWhere : {})
  };
}

function mergeOrderIdExclusion(where: Prisma.OrderWhereInput, excludedIds: string[]) {
  if (excludedIds.length === 0) {
    return where;
  }

  return {
    ...where,
    id: {
      notIn: excludedIds
    }
  };
}

export async function buildReportOrderWhere(
  filters: AdminOrderFilters,
  organizationId: string,
  allowedEventIds?: EventScope
) {
  const where = buildOrderWhere(filters, organizationId, allowedEventIds);
  const requestedStatus = parseStatus(filters.status);

  if (requestedStatus !== OrderStatus.PENDING_PAYMENT) {
    return where;
  }

  const pendingOrders = await prisma.order.findMany({
    where,
    select: {
      id: true,
      customerId: true,
      eventId: true
    }
  });

  if (pendingOrders.length === 0) {
    return where;
  }

  const customerIds = Array.from(new Set(pendingOrders.map((order) => order.customerId)));
  const eventIds = Array.from(new Set(pendingOrders.map((order) => order.eventId)));
  const paidOrders = await prisma.order.findMany({
    where: {
      status: OrderStatus.PAID,
      customerId: {
        in: customerIds
      },
      eventId: {
        in: eventIds
      },
      event: buildOrderEventWhere(organizationId, allowedEventIds)
    },
    select: {
      customerId: true,
      eventId: true
    }
  });
  const paidKeys = new Set(paidOrders.map((order) => `${order.customerId}:${order.eventId}`));
  const convertedPendingIds = pendingOrders
    .filter((order) => paidKeys.has(`${order.customerId}:${order.eventId}`))
    .map((order) => order.id);

  return mergeOrderIdExclusion(where, convertedPendingIds);
}

export async function listOrderFilterEvents() {
  return prisma.event.findMany({
    orderBy: [{ startsAt: "desc" }, { title: "asc" }],
    select: {
      id: true,
      title: true,
      city: true,
      state: true
    }
  });
}

export async function listOrderFilterEventsScoped(allowedEventIds?: EventScope) {
  return prisma.event.findMany({
    where: allowedEventIds ? { id: { in: allowedEventIds } } : undefined,
    orderBy: [{ startsAt: "desc" }, { title: "asc" }],
    select: {
      id: true,
      title: true
    }
  });
}

export async function listOrderFilterEventsForOrganization(organizationId: string, allowedEventIds?: EventScope) {
  const [events, active] = await Promise.all([
    prisma.event.findMany({
      where: buildOrderEventWhere(organizationId, allowedEventIds),
      orderBy: [{ startsAt: "desc" }, { title: "asc" }],
      select: { id: true, title: true, city: true, state: true }
    }),
    prisma.event.findMany({
      where: { AND: [buildOrderEventWhere(organizationId, allowedEventIds), activeOrderEventWhere()] },
      select: { id: true }
    })
  ]);
  const activeIds = new Set(active.map(event => event.id));
  return events.map(event => ({ ...event, active: activeIds.has(event.id) }));
}

export async function listAdminOrders(
  filters: AdminOrderFilters = {},
  organizationId: string,
  allowedEventIds?: EventScope
) {
  await expirePendingOrders({ limit: 100, organizationId, allowedEventIds });

  const where = await buildReportOrderWhere(filters, organizationId, allowedEventIds);

  const [orderReferences, totalCount] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: {
        createdAt: "desc"
      },
      take: 5000,
      select: { id: true, status: true, paidAt: true, createdAt: true }
    }),
    prisma.order.count({ where })
  ]);

  const visibleIds = sortOrdersByReferenceDateDesc(orderReferences).slice(0, 100).map((order) => order.id);
  if (visibleIds.length === 0) return { orders: [], totalCount };

  const orders = await prisma.order.findMany({
    where: { ...where, id: { in: visibleIds } },
    include: {
      customer: true,
      event: true,
      payment: true,
      items: {
        include: {
          lot: true,
          lotOption: true
        }
      }
    }
  });

  return { orders: sortOrdersByReferenceDateDesc(orders).slice(0, 100), totalCount };
}

export async function getOrdersSummary(
  filters: AdminOrderFilters = {},
  organizationId: string,
  allowedEventIds?: EventScope
) {
  await expirePendingOrders({ limit: 100, organizationId, allowedEventIds });

  const where = await buildReportOrderWhere(filters, organizationId, allowedEventIds);
  const requestedStatus = parseStatus(filters.status);
  const summaryWhere: Prisma.OrderWhereInput =
    requestedStatus === OrderStatus.REFUNDED
      ? where
      : { ...where, status: requestedStatus ?? { not: OrderStatus.REFUNDED } };
  const financialWhere: Prisma.OrderWhereInput =
    (requestedStatus === OrderStatus.PENDING_PAYMENT || requestedStatus === OrderStatus.REFUNDED)
      ? where
      : {
          ...where,
          ...(requestedStatus && requestedStatus !== OrderStatus.PAID
            ? { id: { in: [] } }
            : { status: OrderStatus.PAID })
        };

  const [statusGroups, financialOrders] = await Promise.all([
    prisma.order.groupBy({
      by: ["status"],
      where: summaryWhere,
      _count: {
        _all: true
      }
    }),
    prisma.order.findMany({
      where: financialWhere,
      select: {
        id: true,
        status: true,
        event: { select: { slug: true } },
        payment: { select: { provider: true, rawPayload: true, pixQrCodePayload: true } },
        totalInCents: true,
        subtotalInCents: true,
        serviceFeeInCents: true,
        cardInterestInCents: true,
        discountInCents: true,
        pixDiscountInCents: true,
        refundedInCents: true
      }
    })
  ]);

  const totals = financialOrders.reduce((sum, order) => {
    const amounts = requestedStatus === OrderStatus.REFUNDED ? allocateOrderAmountsAfterRefund({...order,refundedInCents:order.totalInCents-order.refundedInCents}) : allocateOrderAmountsAfterRefund(order);
    return {
      totalInCents: sum.totalInCents + amounts.totalInCents,
      subtotalInCents: sum.subtotalInCents + amounts.totalInCents - amounts.serviceFeeInCents - amounts.cardInterestInCents,
      serviceFeeInCents: sum.serviceFeeInCents + amounts.serviceFeeInCents,
      cardInterestInCents: sum.cardInterestInCents + amounts.cardInterestInCents,
      discountInCents: sum.discountInCents + amounts.discountInCents,
      pixDiscountInCents: sum.pixDiscountInCents + amounts.pixDiscountInCents
    };
  }, { totalInCents: 0, subtotalInCents: 0, serviceFeeInCents: 0, cardInterestInCents: 0, discountInCents: 0, pixDiscountInCents: 0 });

  const totalOrders = statusGroups.reduce((sum, item) => sum + item._count._all, 0);
  const countByStatus = statusGroups.reduce(
    (acc, item) => ({
      ...acc,
      [item.status]: item._count._all
    }),
    {} as Record<OrderStatus, number>
  );

  return {
    totalOrders,
    paymentMethods: summarizePaymentPurchases(financialOrders),
    paidOrders: countByStatus.PAID ?? 0,
    refundedOrders: countByStatus.REFUNDED ?? 0,
    pendingOrders: countByStatus.PENDING_PAYMENT ?? 0,
    canceledOrders: (countByStatus.CANCELED ?? 0) + (countByStatus.EXPIRED ?? 0),
    totalInCents: totals.totalInCents,
    subtotalInCents: totals.subtotalInCents,
    serviceFeeInCents: totals.serviceFeeInCents,
    cardInterestInCents: totals.cardInterestInCents,
    discountInCents: totals.discountInCents,
    pixDiscountInCents: totals.pixDiscountInCents
  };
}

export async function listOrdersForCsvExport(
  filters: AdminOrderFilters = {},
  organizationId: string,
  allowedEventIds?: EventScope
) {
  await expirePendingOrders({ limit: 500, organizationId, allowedEventIds });

  const orders = await prisma.order.findMany({
    where: await buildReportOrderWhere(filters, organizationId, allowedEventIds),
    orderBy: {
      createdAt: "desc"
    },
    take: 5000,
    include: {
      customer: true,
      event: true,
      payment: true,
      items: {
        include: {
          lot: true,
          lotOption: true
        }
      }
    }
  });

  return sortOrdersByReferenceDateDesc(orders);
}

export async function listOrderFilterLots(filters: AdminOrderFilters, organizationId: string, allowedEventIds?: EventScope) {
  const where = await buildReportOrderWhere({ ...filters, lotId: undefined }, organizationId, allowedEventIds);
  return prisma.ticketLot.findMany({
    where: { event: buildOrderEventWhere(organizationId, allowedEventIds), orderItems: { some: { order: where } } },
    select: { id: true, name: true, event: { select: { title: true } } },
    orderBy: [{ event: { title: "asc" } }, { sortOrder: "asc" }]
  });
}
