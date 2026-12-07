import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/finance/ledger/payment-ledger", () => ({ recordOrderFinancialState: vi.fn() }));

const prismaMock = {
  $transaction: vi.fn(),
  payment: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn()
  },
  order: {
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  },
  seatReservation: { findMany: vi.fn() },
  orderSeat: { findMany: vi.fn() },
  ticket: {
    updateMany: vi.fn(),
    create: vi.fn()
  },
  ticketLot: { findUnique: vi.fn() },
  ticketLotOption: { findUnique: vi.fn() },
  coupon: {
    update: vi.fn()
  },
  paymentRefund: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    aggregate: vi.fn()
  },
  $executeRaw: vi.fn()
};

const sendTicketsEmailMock = vi.fn();
const trackMetaPurchaseMock = vi.fn();
const updateHomeListStatusForOrderMock = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock
}));

vi.mock("@/features/email/email.service", () => ({
  createPublicTicketUrl: vi.fn(() => "https://tickets.local/teste"),
  sendTicketsEmail: sendTicketsEmailMock
}));

vi.mock("@/features/orders/order.service", () => ({
  expirePendingOrderByCode: vi.fn()
}));

vi.mock("@/features/hospitality/home-list.service", () => ({
  createHomeListEntriesForApprovedOrder: vi.fn(),
  updateHomeListStatusForOrder: updateHomeListStatusForOrderMock
}));

vi.mock("@/features/tracking/meta-conversions.service", () => ({
  trackMetaPurchaseForPaidOrder: trackMetaPurchaseMock
}));

vi.mock("@/features/tickets/ticket-code", () => ({
  createQrCodeToken: vi.fn(() => "qr-token"),
  createTicketCode: vi.fn(() => "ticket-code")
}));

vi.mock("@/features/pricing/pricing", () => ({
  calculateCardInterestInCents: vi.fn(() => 0)
}));

vi.mock("@/features/payments/asaas-split.service", () => ({
  buildAsaasSplitsForOrder: vi.fn(async () => undefined)
}));

vi.mock("@/features/payments/payment-provider", () => ({
  getAsaasProvider: vi.fn(),
  getPaymentProvider: vi.fn()
}));

describe("payment webhook conflict handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.paymentRefund.findUnique.mockResolvedValue(null);
    prismaMock.seatReservation.findMany.mockResolvedValue([]);
    prismaMock.orderSeat.findMany.mockResolvedValue([]);
    prismaMock.order.findMany.mockResolvedValue([]);
    sendTicketsEmailMock.mockResolvedValue({
      provider: "resend",
      providerId: "email_expired",
      status: "accepted",
      from: "A2 Imergidos <ingressos@a2imergidos.com.br>"
    });
  });

  it("records payment after manual cancellation for review without consuming stock or issuing tickets", async () => {
    const payment = {
      id: "pay_canceled", orderId: "order_canceled", status: "CANCELED", amountInCents: 71160,
      externalId: "asaas_canceled",
      order: {
        id: "order_canceled", code: "ING-CANCELED", eventId: "event_future", couponId: null,
        status: "CANCELED", expiresAt: new Date(Date.now() + 86_400_000),
        ticketsEmailSentAt: null, ticketsEmailStatus: null,
        customer: { email: "buyer@example.com", name: "Buyer" },
        items: [{ id: "item_canceled", lotId: "lot_shared", quantity: 4, admissionsPerUnit: 1, inventoryReserved: false, lotOptionId: null }],
        event: {
          title: "Evento futuro", startsAt: new Date(Date.now() + 86_400_000), endsAt: null, status: "PUBLISHED",
          venueName: "Local", autoPurchaseApprovedEmailEnabled: true,
          organization: { slug: "tcr-ingressos", name: "TCR", publicDomain: "tcringressos.app.br", adminDomain: "produtor.tcringressos.app.br", primaryColor: "#115533" }
        }, orderSeats: [], tickets: []
      }
    };
    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock as never));
    prismaMock.payment.findFirst.mockResolvedValue(payment);
    prismaMock.payment.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.payment.findUniqueOrThrow.mockResolvedValue({ ...payment, status: "APPROVED" });
    const { handlePaymentWebhook } = await import("@/features/payments/payment.service");
    await handlePaymentWebhook({ externalId: payment.externalId, status: "APPROVED", rawPayload: { id: payment.externalId, value: 711.6 } });
    expect(prismaMock.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { failureReason: "PAID_AFTER_CANCELLATION_REQUIRES_REVIEW" } }));
    expect(prismaMock.ticket.create).not.toHaveBeenCalled();
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
  });

  it("accepts the second paid closed camarote without issuing duplicate tickets or changing stock", async () => {
    const payment = {
      id: "pay_camarote_2",
      orderId: "order_camarote_2",
      status: "PENDING",
      amountInCents: 159790,
      externalId: "asaas_camarote_2",
      order: {
        id: "order_camarote_2",
        code: "ING-CAMAROTE-2",
        eventId: "event_future",
        couponId: null,
        status: "PENDING_PAYMENT",
        expiresAt: new Date(Date.now() - 60_000),
        ticketsEmailSentAt: null,
        ticketsEmailStatus: null,
        customer: { email: "buyer@example.com", name: "Buyer" },
        items: [{ id: "item_camarote_2", lotId: "lot_camarote", quantity: 1, admissionsPerUnit: 10, inventoryReserved: false, lotOptionId: "option_12" }],
        event: {
          title: "Evento futuro", startsAt: new Date(Date.now() + 86_400_000), endsAt: null, status: "PUBLISHED",
          venueName: "Local", autoPurchaseApprovedEmailEnabled: true,
          organization: { slug: "tcr-ingressos", name: "TCR", publicDomain: "tcringressos.app.br", adminDomain: "produtor.tcringressos.app.br", primaryColor: "#115533" }
        },
        orderSeats: [], tickets: []
      }
    };
    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock as never));
    prismaMock.payment.findFirst.mockResolvedValue(payment);
    prismaMock.payment.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.payment.findUniqueOrThrow.mockResolvedValue({ ...payment, status: "APPROVED" });
    prismaMock.ticketLot.findUnique.mockResolvedValue({ totalQuantity: 1, soldQuantity: 1, reservedQuantity: 0, status: "ACTIVE" });
    prismaMock.ticketLotOption.findUnique.mockResolvedValue({ soldQuantity: 1, reservedQuantity: 0, status: "ACTIVE" });

    const { handlePaymentWebhook } = await import("@/features/payments/payment.service");
    const result = await handlePaymentWebhook({ externalId: payment.externalId, status: "APPROVED", rawPayload: { id: payment.externalId, value: 1597.9 } });

    expect(result.status).toBe("APPROVED");
    expect(prismaMock.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { failureReason: "PAID_CAMAROTE_CONFLICT_REQUIRES_REVIEW" } }));
    expect(prismaMock.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "PAID" }) }));
    expect(prismaMock.ticket.create).not.toHaveBeenCalled();
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
    expect(sendTicketsEmailMock).not.toHaveBeenCalled();
  });

  it("confirms an expired order when Asaas later reports a received Pix", async () => {
    const expiredOrderPayment = {
      id: "pay_2",
      orderId: "order_2",
      status: "CANCELED",
      amountInCents: 10000,
      externalId: "ext_2",
      order: {
        id: "order_2",
        code: "PED999",
        eventId: "event_1",
        couponId: null,
        status: "EXPIRED",
        ticketsEmailSentAt: null,
        ticketsEmailStatus: null,
        customer: {
          email: "buyer@example.com",
          name: "Buyer"
        },
        items: [
          {
            id: "item_1",
            lotId: "lot_1",
            quantity: 2
          }
        ],
        event: {
          title: "Evento",
          startsAt: new Date("2026-01-01T20:00:00.000Z"),
          venueName: "Local",
          autoPurchaseApprovedEmailEnabled: true,
          organization: {
            name: "A2 Imergidos",
            publicDomain: "a2imergidos.com.br",
            adminDomain: "produtor.a2imergidos.com.br",
            primaryColor: "#0f5f8c"
          }
        },
        orderSeats: [],
        tickets: []
      }
    };

    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) =>
      callback(prismaMock as never)
    );
    prismaMock.payment.findFirst.mockResolvedValue(expiredOrderPayment);
    prismaMock.payment.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.$executeRaw.mockResolvedValue(1);
    prismaMock.ticket.create
      .mockResolvedValueOnce({
        code: "TICKET-1",
        lot: {
          name: "Pista"
        }
      })
      .mockResolvedValueOnce({
        code: "TICKET-2",
        lot: {
          name: "Pista"
        }
      });
    prismaMock.order.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.payment.findUniqueOrThrow.mockResolvedValue({
      ...expiredOrderPayment,
      status: "APPROVED",
      rawPayload: { id: "ext_2" }
    });

    const { handlePaymentWebhook } = await import("@/features/payments/payment.service");

    const result = await handlePaymentWebhook({
      externalId: "ext_2",
      status: "APPROVED",
      rawPayload: { id: "ext_2", value: 100 }
    });

    expect(prismaMock.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: "pay_2",
        status: {
          in: ["CREATED", "PENDING", "CANCELED", "FAILED"]
        }
      },
      data: expect.objectContaining({
        status: "APPROVED",
        externalId: "ext_2",
        amountInCents: 10000
      })
    });
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: "order_2",
        status: {
          in: ["PENDING_PAYMENT", "EXPIRED", "CANCELED"]
        }
      },
      data: expect.objectContaining({
        status: "PAID",
        canceledAt: null
      })
    });
    expect(prismaMock.ticket.create).toHaveBeenCalledTimes(2);
    expect(sendTicketsEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "buyer@example.com",
        orderCode: "PED999",
        tickets: [
          expect.objectContaining({ code: "TICKET-1" }),
          expect.objectContaining({ code: "TICKET-2" })
        ]
      })
    );
    expect(prismaMock.order.update).toHaveBeenCalledWith({
      where: { id: "order_2" },
      data: {
        ticketsEmailSentAt: expect.any(Date),
        ticketsEmailProviderId: "email_expired",
        ticketsEmailStatus: "accepted",
        ticketsEmailLastCheckedAt: expect.any(Date),
        ticketsEmailLastError: null,
        ticketsEmailAttempts: {
          increment: 1
        }
      }
    });
    expect(result).toEqual(expect.objectContaining({ status: "APPROVED" }));
  });

  it("treats repeated REFUNDED webhook as no-op when payment and order are already refunded", async () => {
    const refundedPayment = {
      id: "pay_3",
      orderId: "order_3",
      status: "REFUNDED",
      amountInCents: 10000,
      externalId: "ext_3",
      order: {
        id: "order_3",
        code: "PED888",
        eventId: "event_1",
        couponId: null,
        status: "REFUNDED",
        ticketsEmailSentAt: new Date(),
        customer: {
          email: "buyer@example.com",
          name: "Buyer"
        },
        items: [
          {
            id: "item_1",
            lotId: "lot_1",
            quantity: 2
          }
        ],
        event: {
          title: "Evento",
          startsAt: new Date("2026-01-01T20:00:00.000Z"),
          venueName: "Local",
          autoPurchaseApprovedEmailEnabled: true,
          organization: {
            name: "A2 Imergidos",
            publicDomain: "a2imergidos.com.br"
          }
        },
        tickets: [
          {
            id: "ticket_1",
            code: "TK1",
            lot: {
              name: "Pista"
            }
          }
        ]
      }
    };

    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) =>
      callback(prismaMock as never)
    );
    prismaMock.payment.findFirst.mockResolvedValue(refundedPayment);

    const { handlePaymentWebhook } = await import("@/features/payments/payment.service");

    const result = await handlePaymentWebhook({
      externalId: "ext_3",
      status: "REFUNDED",
      rawPayload: { id: "ext_3", status: "REFUNDED" }
    });

    expect(prismaMock.payment.update).not.toHaveBeenCalled();
    expect(prismaMock.payment.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.payment.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prismaMock.order.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.ticket.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.$executeRaw).not.toHaveBeenCalled();
    expect(sendTicketsEmailMock).not.toHaveBeenCalled();
    expect(result).toBe(refundedPayment);
  });

  it("removes a paid sale from inventory and cancels tickets when Asaas reports refund or chargeback", async () => {
    const approvedPayment = {
      id: "pay_4",
      orderId: "order_4",
      status: "APPROVED",
      amountInCents: 249700,
      externalId: "ext_4",
      order: {
        id: "order_4",
        code: "PED777",
        eventId: "event_1",
        couponId: null,
        status: "PAID",
        totalInCents: 249700,
        ticketsEmailSentAt: new Date(),
        customer: {
          email: "buyer@example.com",
          name: "Buyer"
        },
        items: [
          {
            id: "item_1",
            lotId: "lot_1",
            quantity: 2
          }
        ],
        event: {
          title: "Evento",
          startsAt: new Date("2026-01-01T20:00:00.000Z"),
          venueName: "Local",
          autoPurchaseApprovedEmailEnabled: true,
          organization: {
            name: "A2 Imergidos",
            publicDomain: "a2imergidos.com.br"
          }
        },
        tickets: [
          {
            id: "ticket_1",
            code: "TK1",
            lot: {
              name: "Pista"
            }
          },
          {
            id: "ticket_2",
            code: "TK2",
            lot: {
              name: "Pista"
            }
          }
        ]
      }
    };
    const refundedPayment = {
      ...approvedPayment,
      status: "REFUNDED"
    };

    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) =>
      callback(prismaMock as never)
    );
    prismaMock.payment.findFirst.mockResolvedValue(approvedPayment);
    prismaMock.paymentRefund.aggregate.mockResolvedValue({ _sum: { amountInCents: 249700 } });
    prismaMock.payment.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.order.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.payment.findUniqueOrThrow.mockResolvedValue(refundedPayment);

    const { handlePaymentWebhook } = await import("@/features/payments/payment.service");

    await handlePaymentWebhook({
      externalId: "ext_4",
      status: "REFUNDED",
      reason: "PAYMENT_CHARGEBACK_REQUESTED",
      rawPayload: { event: "PAYMENT_CHARGEBACK_REQUESTED", payment: { id: "ext_4", status: "CONFIRMED" } }
    });

    expect(prismaMock.payment.updateMany).toHaveBeenCalledWith({
      where: {
        id: "pay_4",
        status: "APPROVED"
      },
      data: expect.objectContaining({
        status: "REFUNDED",
        externalId: "ext_4",
        failureReason: "PAYMENT_CHARGEBACK_REQUESTED"
      })
    });
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prismaMock.ticket.updateMany).toHaveBeenCalledWith({
      where: {
        orderId: "order_4",
        status: {
          in: ["ACTIVE", "INVALID", "USED"]
        }
      },
      data: expect.objectContaining({
        status: "CANCELED"
      })
    });
    expect(prismaMock.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: "order_4",
        status: {
          in: ["PAID", "PENDING_PAYMENT", "EXPIRED", "CANCELED"]
        }
      },
      data: expect.objectContaining({
        status: "REFUNDED"
      })
    });
    expect(updateHomeListStatusForOrderMock).toHaveBeenCalledWith(prismaMock, "order_4", "CANCELED");
    expect(sendTicketsEmailMock).not.toHaveBeenCalled();
  });

  it("includes approved Asaas payments in reconciliation so missed refunds can be found", async () => {
    prismaMock.payment.findMany.mockResolvedValue([]);

    const { reconcileAsaasPayments } = await import("@/features/payments/payment.service");

    const result = await reconcileAsaasPayments({
      organizationId: "org_a2",
      lookbackHours: 24
    });

    expect(result.checked).toBe(0);
    expect(prismaMock.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            {
              status: {
                in: ["CREATED", "PENDING", "CANCELED", "FAILED", "APPROVED"]
              }
            },
            {
              order: {
                status: {
                  in: ["PENDING_PAYMENT", "EXPIRED", "CANCELED", "PAID"]
                }
              }
            }
          ])
        })
      })
    );
  });

  it("can limit the frequent reconciliation to non-finalized payments", async () => {
    prismaMock.payment.findMany.mockResolvedValue([]);

    const { reconcileAsaasPayments } = await import("@/features/payments/payment.service");

    const result = await reconcileAsaasPayments({
      organizationId: "org_a2",
      includeFinalized: false,
      requestDelayMs: 0
    });

    expect(result.rateLimited).toBe(false);
    expect(prismaMock.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            {
              status: {
                in: ["CREATED", "PENDING", "CANCELED", "FAILED"]
              }
            },
            {
              order: {
                status: {
                  in: ["PENDING_PAYMENT", "EXPIRED", "CANCELED"]
                }
              }
            }
          ])
        })
      })
    );
  });
  it.each([30, 60, 80])("never decreases a cumulative refund when a notification reports %s reais", async refundedValue => {
    const payment = {
      id: "pay_partial", orderId: "order_partial", externalId: "ext_partial", status: "APPROVED",
      order: { id: "order_partial", status: "PAID", totalInCents: 10000, refundedInCents: 6000 }
    };
    prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock));
    prismaMock.payment.findFirst.mockResolvedValue(payment);
    prismaMock.paymentRefund.findUnique.mockResolvedValue({ amountInCents: 6000 });
    prismaMock.paymentRefund.aggregate.mockResolvedValue({ _sum: { amountInCents: Math.max(6000, refundedValue * 100) } });
    prismaMock.payment.update.mockResolvedValue(payment);
    const { handlePaymentWebhook } = await import("@/features/payments/payment.service");
    await handlePaymentWebhook({ externalId: "ext_partial", status: "PARTIALLY_REFUNDED", rawPayload: { payment: { refundedValue } } });
    if (refundedValue <= 60) expect(prismaMock.paymentRefund.upsert).not.toHaveBeenCalled();
    else expect(prismaMock.paymentRefund.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ amountInCents: 8000 }) }));
    if (refundedValue <= 60) {
      expect(prismaMock.order.update).not.toHaveBeenCalled();
      expect(prismaMock.payment.update).not.toHaveBeenCalled();
    } else {
      expect(prismaMock.order.update).toHaveBeenCalledWith({ where: { id: "order_partial" }, data: { refundedInCents: 8000 } });
    }
    expect(prismaMock.ticket.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: "Serializable" }));
  });

});
