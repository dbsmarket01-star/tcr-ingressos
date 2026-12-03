import { prisma } from "@/lib/prisma";
import { allocateOrderAmountsAfterRefund } from "@/features/finance/order-refund-allocation";
export async function getEventRefundSummary(
  eventId: string,
  organizationId: string,
  allowedEventIds?: string[] | null,
) {
  const orders = await prisma.order.findMany({
    where: {
      eventId,
      event: {
        organizationId,
        ...(allowedEventIds ? { id: { in: allowedEventIds } } : {}),
      },
      status: { in: ["PAID", "REFUNDED"] },
      payment: { status: { in: ["APPROVED", "REFUNDED"] } },
    },
    select: {
      totalInCents: true,
      refundedInCents: true,
      serviceFeeInCents: true,
      cardInterestInCents: true,
    },
  });
  return orders.reduce(
    (s, o) => {
      s.grossInCents += o.totalInCents;
      const refunded = allocateOrderAmountsAfterRefund({
        ...o,
        subtotalInCents: o.totalInCents - o.serviceFeeInCents - o.cardInterestInCents,
        refundedInCents: o.totalInCents - o.refundedInCents,
      });
      s.refundedInCents += refunded.totalInCents;
      s.refundedServiceFeesInCents += refunded.serviceFeeInCents;
      s.refundedCardInterestInCents += refunded.cardInterestInCents;
      s.refundedTicketSalesInCents += refunded.totalInCents - refunded.serviceFeeInCents - refunded.cardInterestInCents;
      s.refundedOrders += Number(o.refundedInCents > 0);
      return s;
    },
    {
      grossInCents: 0,
      refundedInCents: 0,
      refundedTicketSalesInCents: 0,
      refundedServiceFeesInCents: 0,
      refundedCardInterestInCents: 0,
      refundedOrders: 0,
    },
  );
}
