import { beforeEach, describe, it, expect, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  prisma: { $transaction: vi.fn(), payment: {findFirst:vi.fn(),updateMany:vi.fn(),findMany:vi.fn()} },
  source: vi.fn(),
  ledger: vi.fn(),
  home: vi.fn(),
}));
vi.mock("@/features/payments/asaas-refund-source", () => ({fetchAsaasRefundCharges:mocks.source}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/features/finance/ledger/payment-ledger", () => ({
  recordOrderFinancialState: mocks.ledger,
}));
vi.mock("@/features/hospitality/home-list.service", () => ({
  updateHomeListStatusForOrder: mocks.home,
}));
import { applyVerifiedAsaasRefund, reconcileAsaasRefund, reconcileAsaasRefundBatch } from "@/features/payments/asaas-refund.service";
let payment: any;
let tx: any;
const charge = {
  id: "remote",
  externalReference: "ORDER",
  value: 100,
  status: "REFUNDED",
  refunds: [{ status: "DONE", value: 100, dateCreated: "2026-11-20 10:00:00" }],
};
beforeEach(() => {
  vi.clearAllMocks();
  payment = {
    id: "payment",
    provider: "ASAAS",
    externalId: "remote",
    status: "APPROVED",
    order: {
      id: "order",
      code: "ORDER",
      eventId: "event",
      status: "PAID",
      totalInCents: 10000,
      refundedInCents: 0,
      event: {
        id: "event",
        organizationId: "org",
        status: "PUBLISHED",
        startsAt: new Date("2099-01-01"),
      },
      items: [
        {
          id: "item",
          lotId: "lot",
          lotOptionId: "opt",
          quantity: 1,
          admissionsPerUnit: 10,
          lot: { eventId: "event", soldQuantity: 1 },
          lotOption: { lotId: "lot", soldQuantity: 1 },
        },
      ],
      tickets: Array.from({ length: 10 }, (_, i) => ({
        id: `ticket${i}`,
        orderId: "order",
        status: "ACTIVE",
        usedAt: null,
        checkIns: [],
      })),
      orderSeats: [],
      paymentRefunds: [],
    },
  };
  tx = {
    $queryRaw: vi.fn(),
    payment: {
      findFirst: vi.fn(async () => payment),
      update: vi.fn(async ({ data }) => Object.assign(payment, data)),
    },
    order: {
      update: vi.fn(async ({ data }) => Object.assign(payment.order, data)),
    },
    ticketLot: {
      updateMany: vi.fn(async ({ data }) => {
        payment.order.items[0].lot.soldQuantity -= data.soldQuantity.decrement;
        return { count: 1 };
      }),
    },
    ticketLotOption: {
      updateMany: vi.fn(async ({ data }) => {
        payment.order.items[0].lotOption.soldQuantity -=
          data.soldQuantity.decrement;
        return { count: 1 };
      }),
    },
    seat: { updateMany: vi.fn(async () => ({ count: 0 })) },
    ticket: {
      updateMany: vi.fn(async ({ data }) => {
        let count = 0;
        for (const t of payment.order.tickets) {
          if (t.status !== "CANCELED") {
            Object.assign(t, data);
            count++;
          }
        }
        return { count };
      }),
    },
    paymentRefund: {
      upsert: vi.fn(async ({ create, update }) => {
        const existing = payment.order.paymentRefunds.find(
          (r: any) => r.externalPaymentId === create.externalPaymentId,
        );
        if (existing) Object.assign(existing, update);
        else payment.order.paymentRefunds.push(create);
      }),
    },
  };
  mocks.prisma.$transaction.mockImplementation(async (fn) => fn(tx));
});
describe("confirmed refund transitions", () => {
  it("cancels ten admissions but releases only one exclusive box, once", async () => {
    const first = await applyVerifiedAsaasRefund("payment", [charge], "org");
    const again = await applyVerifiedAsaasRefund("payment", [charge], "org");
    expect(first).toMatchObject({
      applied: true,
      canceledTickets: 10,
      releasedQuantity: 1,
    });
    expect(again).toMatchObject({
      applied: false,
      canceledTickets: 0,
      releasedQuantity: 0,
    });
    expect(payment.order.status).toBe("REFUNDED");
    expect(payment.status).toBe("REFUNDED");
    expect(payment.order.items[0].lot.soldQuantity).toBe(0);
    expect(payment.order.paymentRefunds).toHaveLength(1);
    expect(
      payment.order.tickets.every((t: any) => t.status === "CANCELED"),
    ).toBe(true);
    expect(mocks.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: "Serializable" }),
    );
  });
  it("releases the purchased quantity for a shared box", async () => {
    payment.order.items[0].quantity = 4;
    payment.order.items[0].admissionsPerUnit = 1;
    payment.order.items[0].lot.soldQuantity = 10;
    payment.order.items[0].lotOption.soldQuantity = 10;
    const result = await applyVerifiedAsaasRefund("payment", [charge], "org");
    expect(result.releasedQuantity).toBe(4);
    expect(payment.order.items[0].lotOption.soldQuantity).toBe(6);
  });
  it.each(["USED", "APPROVED_LOG"])(
    "never resells a used admission (%s)",
    async (mode) => {
      if (mode === "USED") payment.order.tickets[0].status = "USED";
      else payment.order.tickets[0].checkIns = [{ status: "APPROVED" }];
      const result = await applyVerifiedAsaasRefund("payment", [charge], "org");
      expect(result).toMatchObject({
        applied: true,
        releasedQuantity: 0,
        reason: "USED_TICKET_STOCK_HELD",
      });
      expect(tx.ticketLot.updateMany).not.toHaveBeenCalled();
      expect(payment.order.tickets[0].status).toBe("CANCELED");
    },
  );
  it("corrects ended-event finance and QR without reopening inventory", async () => {
    payment.order.event.status = "FINISHED";
    expect(
      await applyVerifiedAsaasRefund("payment", [charge], "org"),
    ).toMatchObject({
      applied: true,
      releasedQuantity: 0,
      reason: "EVENT_NOT_OPEN_STOCK_HELD",
    });
    expect(payment.order.event.status).toBe("FINISHED");
    expect(payment.order.refundedInCents).toBe(10000);
  });
  it("does not release a seat also owned by another order", async () => {
    payment.order.orderSeats = [
      {
        seatId: "seat",
        seat: {
          status: "SOLD",
          eventId: "event",
          reservations: [],
          tickets: [{ orderId: "other" }],
        },
      },
    ];
    expect(
      await applyVerifiedAsaasRefund("payment", [charge], "org"),
    ).toMatchObject({ releasedQuantity: 0, reason: "SEAT_OWNERSHIP_CONFLICT" });
    expect(tx.seat.updateMany).not.toHaveBeenCalled();
  });
  it("holds inconsistent stock while canceling refunded QR", async () => {
    payment.order.items[0].lot.soldQuantity = 0;
    expect(
      await applyVerifiedAsaasRefund("payment", [charge], "org"),
    ).toMatchObject({
      applied: true,
      reason: "STOCK_COUNTER_REQUIRES_REVIEW",
      releasedQuantity: 0,
    });
  });
  it("refuses partial or foreign monetary evidence without state changes", async () => {
    for (const wrong of [
      { ...charge, externalReference: "OTHER" },
      { ...charge, refunds: [{ ...charge.refunds[0], value: 50 }] },
    ]) {
      expect(
        (await applyVerifiedAsaasRefund("payment", [wrong], "org")).applied,
      ).toBe(false);
    }
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.ticket.updateMany).not.toHaveBeenCalled();
  });
  it("fails closed on a tenant mismatch", async () => {
    tx.payment.findFirst.mockResolvedValue(null);
    await expect(
      applyVerifiedAsaasRefund("payment", [charge], "foreign"),
    ).rejects.toThrow("LOCAL_LINK_MISSING");
    expect(tx.ticket.updateMany).not.toHaveBeenCalled();
  });
  it("retains usedAt and check-in history after canceling the QR", async () => {
    const usedAt = new Date("2026-11-01T10:00:00Z");
    payment.order.tickets[0].status = "USED";
    payment.order.tickets[0].usedAt = usedAt;
    payment.order.tickets[0].checkIns = [{ status: "APPROVED" }];
    await applyVerifiedAsaasRefund("payment", [charge], "org");
    expect(payment.order.tickets[0]).toMatchObject({
      status: "CANCELED",
      usedAt,
      checkIns: [{ status: "APPROVED" }],
    });
    expect(
      payment.order.paymentRefunds[0].reconciliation.before.tickets[0].status,
    ).toBe("USED");
  });
  it("does not count a pre-canceled ticket as newly released stock", async () => {
    payment.order.tickets[0].status = "CANCELED";
    expect(
      await applyVerifiedAsaasRefund("payment", [charge], "org"),
    ).toMatchObject({
      releasedQuantity: 0,
      reason: "PREVIOUSLY_CANCELED_TICKET_STOCK_HELD",
    });
  });
  it("preserves audit evidence before changing state", async () => {
    await applyVerifiedAsaasRefund("payment", [charge], "org");
    const audit = payment.order.paymentRefunds[0].reconciliation;
    expect(audit.before.orderStatus).toBe("PAID");
    expect(audit.before.items[0].soldQuantity).toBe(1);
    expect(audit.before.tickets[0].status).toBe("ACTIVE");
  });
});

it("advances the reconciliation cursor for a completed refund with unsafe local state",async()=>{
 payment.order.status="CANCELED";
 mocks.prisma.payment.findFirst.mockResolvedValue(payment);
 mocks.source.mockResolvedValue([charge]);
 const result=await reconcileAsaasRefund("payment","org");
 expect(result.reason).toBe("LOCAL_STATE_REQUIRES_REVIEW");
 expect(mocks.prisma.payment.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{refundLastCheckedAt:expect.any(Date),refundReconcileError:"LOCAL_STATE_REQUIRES_REVIEW"}}));
 expect(tx.ticket.updateMany).not.toHaveBeenCalled();
 expect(tx.ticketLot.updateMany).not.toHaveBeenCalled();
});

it("rotates scoped paid/refunded candidates and excludes a verified legacy account",async()=>{
 mocks.prisma.payment.findMany.mockResolvedValue([]);
 await reconcileAsaasRefundBatch("org");
 expect(mocks.prisma.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({order:{status:{in:["PAID","REFUNDED"]},event:{organizationId:"org"}},AND:[{OR:[{refundReconcileError:null},{refundReconcileError:{not:"LEGACY_PROVIDER_ACCOUNT_CONFIRMED"}}]}]}),orderBy:[{refundLastCheckedAt:{sort:"asc",nulls:"first"}},{id:"asc"}],take:10}));
});
