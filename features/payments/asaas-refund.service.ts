import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { evaluateAsaasRefund, type RefundCharge } from "./asaas-refund-policy";
import { fetchAsaasRefundCharges } from "./asaas-refund-source";
import { recordOrderFinancialState } from "@/features/finance/ledger/payment-ledger";
import { updateHomeListStatusForOrder } from "@/features/hospitality/home-list.service";

const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export async function inspectAsaasRefund(
  paymentId: string,
  organizationId?: string,
  period?: { from: Date; to: Date },
) {
  const payment = await prisma.payment.findFirst({
    where: {
      id: paymentId,
      provider: "ASAAS",
      ...(organizationId ? { order: { event: { organizationId } } } : {}),
    },
    include: {
      order: { include: { event: { include: { organization: true } } } },
    },
  });
  if (!payment?.externalId) throw Error("ASAAS_REFUND_LOCAL_LINK_MISSING");
  const charges = await fetchAsaasRefundCharges(
    payment.order.event.organization,
    payment.externalId,
    payment.asaasAccountScope,
  );
  const decision = evaluateAsaasRefund(
    charges,
    {
      code: payment.order.code,
      totalInCents: payment.order.totalInCents,
      externalId: payment.externalId,
    },
    period,
  );
  return { payment, charges, decision };
}

export async function applyVerifiedAsaasRefund(
  paymentId: string,
  charges: RefundCharge[],
  organizationId: string,
  period?: { from: Date; to: Date },
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id"=${paymentId} FOR UPDATE`;
          const payment = await tx.payment.findFirst({
            where: {
              id: paymentId,
              provider: "ASAAS",
              order: { event: { organizationId } },
            },
            include: {
              order: {
                include: {
                  event: true,
                  items: { include: { lot: true, lotOption: true } },
                  tickets: {
                    include: { checkIns: { where: { status: "APPROVED" } } },
                  },
                  orderSeats: {
                    where: { releasedAt: null },
                    include: {
                      seat: {
                        include: {
                          reservations: {
                            where: {
                              releasedAt: null,
                              expiresAt: { gt: new Date() },
                            },
                          },
                          tickets: {
                            where: { status: { in: ["ACTIVE", "USED"] } },
                          },
                        },
                      },
                    },
                  },
                  paymentRefunds: true,
                },
              },
            },
          });
          if (!payment?.externalId)
            throw Error("ASAAS_REFUND_LOCAL_LINK_MISSING");
          const order = payment.order;
          const decision = evaluateAsaasRefund(
            charges,
            {
              code: order.code,
              totalInCents: order.totalInCents,
              externalId: payment.externalId,
            },
            period,
          );
          if (!decision.eligible)
            return {
              applied: false,
              reason: decision.reason,
              canceledTickets: 0,
              releasedQuantity: 0,
              payment,
            };
          const before = json({
            orderStatus: order.status,
            paymentStatus: payment.status,
            refundedInCents: order.refundedInCents,
            items: order.items.map((i) => ({
              id: i.id,
              lotId: i.lotId,
              lotOptionId: i.lotOptionId,
              quantity: i.quantity,
              soldQuantity: i.lot.soldQuantity,
              optionSoldQuantity: i.lotOption?.soldQuantity,
            })),
            seats: order.orderSeats.map(s=>({id:s.id,seatId:s.seatId,status:s.seat.status,releasedAt:s.releasedAt})),
            tickets: order.tickets.map((t) => ({
              id: t.id,
              status: t.status,
              usedAt: t.usedAt,
            })),
          });
          const already = order.status === "REFUNDED";
          if (decision.amountInCents < order.refundedInCents)
            return {
              applied: false,
              reason: "REFUND_REGRESSION_REQUIRES_REVIEW",
              canceledTickets: 0,
              releasedQuantity: 0,
              payment,
            };
          const changed =
            decision.amountInCents > order.refundedInCents || !already;
          if (
            !already &&
            (order.status !== "PAID" || payment.status !== "APPROVED")
          )
            return {
              applied: false,
              reason: "LOCAL_STATE_REQUIRES_REVIEW",
              canceledTickets: 0,
              releasedQuantity: 0,
              payment,
            };
          const hasCanceled = order.tickets.some(
            (t) => t.status === "CANCELED",
          );
          const hasUsed = order.tickets.some(
            (t) => t.status === "USED" || t.usedAt || t.checkIns.length,
          );
          const unsafeSeat = order.orderSeats.some(
            (s) =>
              s.seat.status !== "SOLD" ||
              s.seat.eventId !== order.eventId ||
              s.seat.tickets.some((t) => t.orderId !== order.id) ||
              s.seat.reservations.some((r) => r.orderId !== order.id),
          );
          const lotTotals = new Map<string, number>(),
            optionTotals = new Map<string, number>();
          for (const item of order.items) {
            lotTotals.set(
              item.lotId,
              (lotTotals.get(item.lotId) ?? 0) + item.quantity,
            );
            if (item.lotOptionId)
              optionTotals.set(
                item.lotOptionId,
                (optionTotals.get(item.lotOptionId) ?? 0) + item.quantity,
              );
          }
          const quantitiesSafe = order.items.every(
            (i) =>
              i.quantity > 0 &&
              i.lot.eventId === order.eventId &&
              i.lot.soldQuantity >= (lotTotals.get(i.lotId) ?? i.quantity) &&
              (!i.lotOption ||
                (i.lotOption.lotId === i.lotId &&
                  i.lotOption.soldQuantity >=
                    (optionTotals.get(i.lotOptionId!) ?? i.quantity))),
          );
          const open =
            order.event.status === "PUBLISHED" &&
            order.event.startsAt > new Date();
          const holdReason = !order.tickets.length && !already
            ? "PAID_UNFULFILLED_STOCK_HELD"
            : hasUsed
            ? "USED_TICKET_STOCK_HELD"
            : hasCanceled && !already
              ? "PREVIOUSLY_CANCELED_TICKET_STOCK_HELD"
              : unsafeSeat
                ? "SEAT_OWNERSHIP_CONFLICT"
                : !quantitiesSafe
                  ? "STOCK_COUNTER_REQUIRES_REVIEW"
                  : !open
                    ? "EVENT_NOT_OPEN_STOCK_HELD"
                    : null;
          let releasedQuantity = 0;
          if (!already && !holdReason) {
            for (const item of order.items) {
              const result = await tx.ticketLot.updateMany({
                where: { id: item.lotId, soldQuantity: { gte: item.quantity } },
                data: { soldQuantity: { decrement: item.quantity } },
              });
              if (result.count !== 1) throw Error("REFUND_STOCK_RACE");
              if (item.lotOptionId) {
                const option = await tx.ticketLotOption.updateMany({
                  where: {
                    id: item.lotOptionId,
                    lotId: item.lotId,
                    soldQuantity: { gte: item.quantity },
                  },
                  data: { soldQuantity: { decrement: item.quantity } },
                });
                if (option.count !== 1) throw Error("REFUND_OPTION_STOCK_RACE");
              }
              releasedQuantity += item.quantity;
            }
            const releasedSeats = await tx.seat.updateMany({
              where: {
                id: { in: order.orderSeats.map((s) => s.seatId) },
                eventId: order.eventId,
                status: "SOLD",
                tickets: {
                  none: {
                    orderId: { not: order.id },
                    status: { in: ["ACTIVE", "USED"] },
                  },
                },
              },
              data: { status: "AVAILABLE" },
            });
            if (releasedSeats.count !== order.orderSeats.length)
              throw Error("REFUND_SEAT_STOCK_RACE");
            if (order.orderSeats.length) {
              const links = await tx.orderSeat.updateMany({
                where: { orderId: order.id, releasedAt: null },
                data: { releasedAt: new Date() },
              });
              if (links.count !== order.orderSeats.length)
                throw Error("REFUND_SEAT_LINK_RACE");
            }
          }
          const canceled = await tx.ticket.updateMany({
            where: {
              orderId: order.id,
              status: { in: ["ACTIVE", "USED", "INVALID"] },
            },
            data: { status: "CANCELED", canceledAt: new Date() },
          });
          for (const charge of decision.charges) {
            const existing = order.paymentRefunds.find(
              (r) => r.externalPaymentId === charge.id,
            );
            const evidence = charges.find((c) => c.id === charge.id)!;
            await tx.paymentRefund.upsert({
              where: {
                orderId_externalPaymentId: {
                  orderId: order.id,
                  externalPaymentId: charge.id,
                },
              },
              create: {
                orderId: order.id,
                externalPaymentId: charge.id,
                amountInCents: charge.amountInCents,
                refundedAt: charge.refundedAt,
                refundDateSource: charge.dateSource,
                rawPayload: json(evidence),
                reconciliation: json({
                  observedAt: new Date(),
                  providerAmountInCents: decision.providerAmountInCents,
                  roundingAdjustmentInCents: decision.roundingAdjustmentInCents,
                  holdReason,
                  releasedQuantity,
                  canceledTickets: canceled.count,
                  completedSplitRefundInCents: charge.splitRefundInCents,
                  before,
                }),
              },
              update: {
                amountInCents: charge.amountInCents,
                refundedAt: charge.refundedAt,
                refundDateSource: charge.dateSource,
                rawPayload: json(evidence),
                ...(!existing?.reconciliation
                  ? {
                      reconciliation: json({
                        observedAt: new Date(),
                        holdReason: already
                          ? "LEGACY_REFUND_STOCK_NOT_REAPPLIED"
                          : holdReason,
                        releasedQuantity,
                        canceledTickets: canceled.count,
                        completedSplitRefundInCents: charge.splitRefundInCents,
                      }),
                    }
                  : {}),
              },
            });
          }
          await tx.order.update({
            where: { id: order.id },
            data: {
              status: "REFUNDED",
              refundedInCents: decision.amountInCents,
              refundedAt: decision.refundedAt,
              ...(!already ? { canceledAt: new Date() } : {}),
            },
          });
          const updated = await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: "REFUNDED",
              refundLastCheckedAt: new Date(),
              refundReconcileError: holdReason,
              failureReason: "Estorno integral DONE confirmado no Asaas.",
              rawPayload: json({
                ...charges.find((c) => c.id === payment.externalId),
                refunds: charges.flatMap((c) => c.refunds ?? []),
                reconciledPaymentIds: charges.map((c) => c.id),
              reconciledCharges: charges,
              }),
            },
          });
          await updateHomeListStatusForOrder(tx, order.id, "CANCELED");
          await recordOrderFinancialState(tx, order.id);
          return {
            applied: changed,
            reason: holdReason,
            canceledTickets: canceled.count,
            releasedQuantity,
            payment: updated,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 20000,
        },
      );
    } catch (error) {
      if (
        attempt < 2 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      )
        continue;
      throw error;
    }
  }
}

export async function reconcileAsaasRefund(
  paymentId: string,
  organizationId?: string,
  period?: { from: Date; to: Date },
) {
  try {
    const inspected = await inspectAsaasRefund(
      paymentId,
      organizationId,
      period,
    );
    if (!inspected.decision.eligible) {
      await prisma.payment.update({
        where: { id: paymentId },
        data: {
          refundLastCheckedAt: new Date(),
          refundReconcileError:
            inspected.decision.reason === "NO_COMPLETED_REFUND"
              ? null
              : inspected.decision.reason,
        },
      });
      return {
        applied: false,
        reason: inspected.decision.reason,
        canceledTickets: 0,
        releasedQuantity: 0,
        payment: inspected.payment,
      };
    }
    const outcome = await applyVerifiedAsaasRefund(
      paymentId,
      inspected.charges,
      inspected.payment.order.event.organizationId,
      period,
    );
    if (!outcome.applied) {
      await prisma.payment.updateMany({
        where: { id: paymentId, order: { event: { organizationId: inspected.payment.order.event.organizationId } } },
        data: { refundLastCheckedAt: new Date(), refundReconcileError: outcome.reason },
      });
    }
    return outcome;
  } catch (error) {
    await prisma.payment.updateMany({
      where: {
        id: paymentId,
        ...(organizationId ? { order: { event: { organizationId } } } : {}),
      },
      data: {
        refundLastCheckedAt: new Date(),
        refundReconcileError:
          error instanceof Error
            ? error.message
            : "REFUND_RECONCILIATION_FAILED",
      },
    });
    throw error;
  }
}

export async function reconcileAsaasRefundByIdentity(
  externalId: string,
  orderCode?: string,
) {
  const payment = await prisma.payment.findFirst({
    where: {
      provider: "ASAAS",
      ...(orderCode ? { order: { code: orderCode } } : { externalId }),
    },
  });
  if (!payment) throw Error("Pagamento nao encontrado para o webhook.");
  const inspected = await inspectAsaasRefund(payment.id);
  if (!inspected.charges.some((c) => c.id === externalId))
    throw Error("ASAAS_REFUND_WEBHOOK_LINK_MISMATCH");
  if (!inspected.decision.eligible) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        refundLastCheckedAt: new Date(),
        refundReconcileError: inspected.decision.reason,
      },
    });
    return payment;
  }
  return (
    await applyVerifiedAsaasRefund(
      payment.id,
      inspected.charges,
      inspected.payment.order.event.organizationId,
    )
  ).payment;
}

export async function reconcileAsaasRefundBatch(
  organizationId: string,
  limit = 10,
  startedAt?: Date,
) {
  const payments = await prisma.payment.findMany({
    where: {
      provider: "ASAAS",
      externalId: { not: null },
      order: { status: {in:["PAID","REFUNDED"]}, event: { organizationId } },
      AND: [{OR:[{refundReconcileError:null},{refundReconcileError:{not:"LEGACY_PROVIDER_ACCOUNT_CONFIRMED"}}]}],
      ...(startedAt
        ? {
            OR: [
              { refundLastCheckedAt: null },
              { refundLastCheckedAt: { lt: startedAt } },
            ],
          }
        : {}),
    },
    orderBy: [
      { refundLastCheckedAt: { sort: "asc", nulls: "first" } },
      { id: "asc" },
    ],
    take: Math.min(Math.max(limit, 1), 10),
    select: { id: true },
  });
  const result = {
    checked: 0,
    applied: 0,
    canceledTickets: 0,
    releasedQuantity: 0,
    errors: 0,
    remaining: 0,
  };
  const started = Date.now();
  for (const p of payments) {
    if (Date.now() - started > 45000) break;
    try {
      const r = await reconcileAsaasRefund(p.id, organizationId, {
        from: new Date("2026-11-01T00:00:00-03:00"),
        to: new Date(),
      });
      result.applied += Number(r.applied);
      result.canceledTickets += r.canceledTickets;
      result.releasedQuantity += r.releasedQuantity;
    } catch {
      result.errors++;
      result.checked++;
      break;
    }
    result.checked++;
    await new Promise((r) => setTimeout(r, 1500));
  }
  result.remaining = startedAt
    ? await prisma.payment.count({
        where: {
          provider: "ASAAS",
          externalId: { not: null },
          order: { status: {in:["PAID","REFUNDED"]}, event: { organizationId } },
          AND: [{OR:[{refundReconcileError:null},{refundReconcileError:{not:"LEGACY_PROVIDER_ACCOUNT_CONFIRMED"}}]}],
          OR: [
            { refundLastCheckedAt: null },
            { refundLastCheckedAt: { lt: startedAt } },
          ],
        },
      })
    : 0;
  return result;
}
