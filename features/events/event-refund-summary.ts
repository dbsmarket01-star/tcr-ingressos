import { prisma } from "@/lib/prisma";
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
      s.refundedInCents += Math.min(o.totalInCents, o.refundedInCents);
      s.refundedOrders += Number(o.refundedInCents > 0);
      return s;
    },
    { grossInCents: 0, refundedInCents: 0, refundedOrders: 0 },
  );
}
