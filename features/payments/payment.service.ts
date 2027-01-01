import { assertPaymentSimulatorEnabled } from "./payment-simulator-policy";
import { reconcileAsaasRefundByIdentity } from "./asaas-refund.service";
import { recordOrderFinancialState } from "@/features/finance/ledger/payment-ledger";
import { HomeListStatus, OrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createPublicOrderUrl, createPublicTicketUrl, sendTicketsEmail, type EmailSendResult } from "@/features/email/email.service";
import { createHomeListEntriesForApprovedOrder, updateHomeListStatusForOrder } from "@/features/hospitality/home-list.service";
import { expirePendingOrderByCode } from "@/features/orders/order.service";
import {
  MIN_CARD_INSTALLMENT_AMOUNT_IN_CENTS,
  MIN_CARD_PAYMENT_AMOUNT_IN_CENTS,
  MIN_PIX_PAYMENT_AMOUNT_IN_CENTS,
  calculateCardInterestInCents,
  capDiscountToPayableAmount
} from "@/features/pricing/pricing";
import { getCreditCardInstallmentLimitForEvent } from "@/lib/payment-installments";
import { trackMetaPurchaseForPaidOrder } from "@/features/tracking/meta-conversions.service";
import { createQrCodeToken, createTicketCode } from "@/features/tickets/ticket-code";
import { confirmSeatReservationsForOrder, releaseSeatReservationsForOrder, releaseSoldSeatsForOrder } from "@/features/seat-maps/seat-map.service";
import { buildAsaasSplitsForOrder, sumAsaasSplitsInCents } from "./asaas-split.service";
import { getCompanySettings } from "@/features/settings/company-settings.service";
import {
  calculateCardChargeInCents,
  calculateNetTicketAmountInCents,
  calculatePixChargeInCents
} from "./payment-fee-calculator";
import {
  getEffectivePaymentFeeSettings,
  isFeeFreeOrganization
} from "@/features/pricing/organization-pricing-policy";
import { getAsaasProvider, getPaymentProvider } from "./payment-provider";
import type { AsaasPaymentStatusResponse } from "./payment-provider";
import type { PaymentOrganizationContext } from "./payment-organization-config";
import { getAsaasScopeForNewPayment, getAsaasScopesForRecovery, getPaymentProviderNameForOrganization } from "./payment-organization-config";
import type { CreditCardPaymentInput as CreditCardFormInput } from "./credit-card.schema";

type WebhookPayload = {
  externalId: string;
  orderCode?: string;
  provider?: "ASAAS" | "MERCADO_PAGO" | "SIMULATED";
  status: "APPROVED" | "FAILED" | "CANCELED" | "PENDING" | "REFUNDED" | "PARTIALLY_REFUNDED";
  reason?: string;
  rawPayload?: unknown;
};

type TicketEmailPayload = {
  to: string;
  buyerName: string;
  orderCode: string;
  brandName?: string | null;
  brandPrimaryColor?: string | null;
  organization?: {
    name?: string | null;
    publicDomain?: string | null;
    adminDomain?: string | null;
  } | null;
  eventTitle: string;
  eventDate: Date;
  venueName: string;
  tickets: Array<{
    code: string;
    lotName: string;
    url: string;
  }>;
};

const paymentOrganizationSelect = {
  id: true,
  slug: true,
  name: true
} as const;

async function assertAccountOneReady(organizationId: string) {
  const ledger = await prisma.financialLedgerAccount.findUnique({
    where: { organizationId },
    select: {
      account1ProviderAccountId: true,
      account1StartsOn: true,
      account1OpeningCashInCents: true,
    },
  });
  if (
    !ledger?.account1ProviderAccountId ||
    !ledger.account1StartsOn ||
    ledger.account1OpeningCashInCents === null ||
    !process.env.ASAAS_WEBHOOK_TOKEN_TCR_INGRESSOS_ACCOUNT_1?.trim()
  ) throw new Error("A conta 1 do Asaas ainda não passou pela preparação financeira e do webhook.");
}

export type AsaasExternalPaymentSyncResult =
  | {
      handled: true;
      result: Awaited<ReturnType<typeof handlePaymentWebhook>>;
    }
  | {
      handled: false;
      reason: "not_found";
    };

const FAILED_TICKET_EMAIL_STATUSES = new Set(["failed", "bounced", "complained", "suppressed"]);

function formatLotNameWithOption(lotName: string, optionLabel?: string | null) {
  return optionLabel ? `${lotName} - ${optionLabel}` : lotName;
}

async function releaseReservedTicketLotOption(
  tx: Prisma.TransactionClient,
  lotOptionId: string | null | undefined,
  quantity: number
) {
  if (!lotOptionId) {
    return;
  }

  await tx.$executeRaw`
    UPDATE "TicketLotOption"
    SET "reservedQuantity" = GREATEST("reservedQuantity" - ${quantity}, 0)
    WHERE "id" = ${lotOptionId}
  `;
}

async function confirmReservedTicketLotOption(
  tx: Prisma.TransactionClient,
  lotOptionId: string | null | undefined,
  quantity: number
) {
  if (!lotOptionId) {
    return;
  }

  const updatedRows = await tx.$executeRaw`
    UPDATE "TicketLotOption"
    SET
      "reservedQuantity" = "reservedQuantity" - ${quantity},
      "soldQuantity" = "soldQuantity" + ${quantity}
    WHERE "id" = ${lotOptionId}
      AND "reservedQuantity" >= ${quantity}
  `;

  if (updatedRows !== 1) {
    throw new Error("Nao foi possivel confirmar o tipo/camarote reservado.");
  }
}

async function sellTicketLotOptionWithoutReservation(
  tx: Prisma.TransactionClient,
  lotOptionId: string | null | undefined,
  quantity: number
) {
  if (!lotOptionId) {
    return;
  }

  const updatedRows = await tx.$executeRaw`
    UPDATE "TicketLotOption"
    SET "soldQuantity" = "soldQuantity" + ${quantity}
    WHERE "id" = ${lotOptionId}
      AND "reservedQuantity" = 0
      AND "soldQuantity" = 0
  `;

  if (updatedRows !== 1) {
    throw new Error("O tipo/camarote selecionado ja nao esta disponivel.");
  }
}

async function releaseSoldTicketLotOption(
  tx: Prisma.TransactionClient,
  lotOptionId: string | null | undefined,
  quantity: number
) {
  if (!lotOptionId) {
    return;
  }

  await tx.$executeRaw`
    UPDATE "TicketLotOption"
    SET "soldQuantity" = GREATEST("soldQuantity" - ${quantity}, 0)
    WHERE "id" = ${lotOptionId}
  `;
}

function normalizeEmailError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function markTicketsEmailSent(orderId: string, result: EmailSendResult | undefined) {
  const checkedAt = new Date();

  await prisma.order.update({
    where: { id: orderId },
    data: {
      ticketsEmailSentAt: checkedAt,
      ticketsEmailProviderId: result?.providerId ?? null,
      ticketsEmailStatus: result?.status ?? "accepted",
      ticketsEmailLastCheckedAt: checkedAt,
      ticketsEmailLastError: null,
      ticketsEmailAttempts: {
        increment: 1
      }
    }
  });
}

async function markTicketsEmailFailed(orderId: string, error: unknown) {
  await prisma.order.update({
    where: { id: orderId },
    data: {
      ticketsEmailStatus: "failed",
      ticketsEmailLastCheckedAt: new Date(),
      ticketsEmailLastError: normalizeEmailError(error),
      ticketsEmailAttempts: {
        increment: 1
      }
    }
  });
}

async function sendTicketsEmailSafely(orderId: string, email: TicketEmailPayload | null) {
  if (!email) {
    return;
  }

  try {
    const result = await sendTicketsEmail(email);
    await markTicketsEmailSent(orderId, result);
  } catch (error) {
    await markTicketsEmailFailed(orderId, error).catch((recordError) => {
      console.error("[email] Falha ao registrar erro de envio dos ingressos", {
        orderId,
        orderCode: email.orderCode,
        error: normalizeEmailError(recordError)
      });
    });
    console.error("[email] Falha ao enviar ingressos", {
      orderId,
      orderCode: email.orderCode,
      to: email.to,
      error: normalizeEmailError(error)
    });
  }
}

function mapAsaasPaymentStatus(status?: string) {
  const normalizedStatus = status?.trim().toUpperCase();

  if (
    normalizedStatus === "REFUNDED"
  ) {
    return "REFUNDED" as const;
  }

  if (normalizedStatus === "CONFIRMED" || normalizedStatus === "RECEIVED") {
    return "APPROVED" as const;
  }

  if (normalizedStatus === "OVERDUE" || normalizedStatus === "REFUSED" || normalizedStatus === "REPROVED") {
    return "FAILED" as const;
  }

  if (normalizedStatus === "DELETED" || normalizedStatus === "CANCELED" || normalizedStatus === "CANCELLED") {
    return "CANCELED" as const;
  }

  return "PENDING" as const;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return null;
}

function getAsaasRefundDetails(rawPayload: unknown) {
  const root = asRecord(rawPayload);
  const payment = asRecord(root?.payment);
  const refundedInCents = numberToCents(payment?.refundedValue) ?? numberToCents(payment?.value) ?? 0;

  return {
    refundedInCents,
    isInstallment: typeof payment?.installment === "string" && payment.installment.length > 0
  };
}

function extractPaymentPayload(rawPayload: unknown) {
  const root = asRecord(rawPayload);
  const nestedPayment = asRecord(root?.payment);
  return nestedPayment ?? root;
}

function numberToCents(value: unknown) {
  const numericValue =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseFloat(value.replace(",", "."))
        : Number.NaN;

  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return null;
  }

  return Math.round(numericValue * 100);
}

function isInstallmentPaymentPayload(rawPayload: unknown) {
  const payload = extractPaymentPayload(rawPayload);

  if (!payload) {
    return false;
  }

  const installmentCount = payload.installmentCount;
  const description = typeof payload.description === "string" ? payload.description : "";

  return Boolean(
    payload.installment ||
      payload.installmentNumber ||
      payload.installmentValue ||
      (typeof installmentCount === "number" && installmentCount > 1) ||
      /parcela/i.test(description)
  );
}

function resolveCapturedAmountInCents(
  payment: { amountInCents: number },
  rawPayload?: unknown
) {
  const payload = extractPaymentPayload(rawPayload);
  const valueInCents = numberToCents(payload?.value);

  if (valueInCents === null) {
    return payment.amountInCents;
  }

  return valueInCents;
}

function resolveCommercialOrderTotalInCents(order: {
  totalInCents: number;
  subtotalInCents: number;
  serviceFeeInCents: number;
  pixDiscountInCents: number;
  cardInterestInCents: number;
  discountInCents: number;
}) {
  const calculatedCardTotalInCents = Math.max(
    order.subtotalInCents + order.serviceFeeInCents + order.cardInterestInCents - order.discountInCents,
    0
  );
  const calculatedPixTotalInCents = Math.max(calculatedCardTotalInCents - order.pixDiscountInCents, 0);

  return Math.max(order.totalInCents, calculatedCardTotalInCents, calculatedPixTotalInCents);
}

function resolveApprovedAmountInCents(
  payment: { amountInCents: number },
  order: {
    totalInCents: number;
    subtotalInCents: number;
    serviceFeeInCents: number;
    pixDiscountInCents: number;
    cardInterestInCents: number;
    discountInCents: number;
  },
  rawPayload?: unknown
) {
  const capturedAmountInCents = resolveCapturedAmountInCents(payment, rawPayload);

  if (!isInstallmentPaymentPayload(rawPayload)) {
    return capturedAmountInCents;
  }

  return Math.max(payment.amountInCents, resolveCommercialOrderTotalInCents(order), capturedAmountInCents);
}

export async function startPaymentForOrder(orderCode: string) {
  await expirePendingOrderByCode(orderCode);

  let order = await prisma.order.findUnique({
    where: { code: orderCode },
    include: {
      customer: true,
      event: {
        include: {
          organization: {
            select: paymentOrganizationSelect
          }
        }
      },
      payment: true,
      items: true
    }
  });

  if (!order || !order.payment) {
    throw new Error("Pedido nao encontrado.");
  }

  if (order.status === OrderStatus.PENDING_PAYMENT && order.expiresAt && order.expiresAt < new Date()) {
    throw new Error("O prazo desta reserva terminou. Aguarde a confirmação do pagamento ou faça um novo pedido.");
  }

  const discountableTicketTotalInCents = Math.max(order.subtotalInCents - order.discountInCents, 0);
  const pixDiscountInCents = capDiscountToPayableAmount(discountableTicketTotalInCents, order.pixDiscountInCents);
  const totalTicketDiscountInCents = order.discountInCents + pixDiscountInCents;
  const isFeeFree = isFeeFreeOrganization(order.event.organization.slug, order.event.slug);
  const asaasAccountScope = getAsaasScopeForNewPayment(order.event.organization);
  if (asaasAccountScope) await assertAccountOneReady(order.event.organizationId);
  const calculatedSplit = await buildAsaasSplitsForOrder(order.items, order.event.organizationId, {
    discountInCents: totalTicketDiscountInCents,
    requireTcrAccountOneSplits: Boolean(asaasAccountScope) && !isFeeFree
  });
  const split = isFeeFree ? [] : calculatedSplit;
  const storedFeeSettings = await getCompanySettings(order.event.organizationId);
  const feeSettings = getEffectivePaymentFeeSettings(order.event.organization.slug, storedFeeSettings, order.event.slug);
  const netTicketAmountInCents = calculateNetTicketAmountInCents(order.subtotalInCents, totalTicketDiscountInCents);
  const splitTotalInCents = sumAsaasSplitsInCents(split);
  const configuredPixFeeWithoutFixedInCents = isFeeFree
    ? 0
    : Math.max(order.serviceFeeInCents - feeSettings.pixTransactionFeeInCents, splitTotalInCents);
  const pixTotalInCents = calculatePixChargeInCents(netTicketAmountInCents, configuredPixFeeWithoutFixedInCents, feeSettings);
  const serviceFeeInCents = configuredPixFeeWithoutFixedInCents + feeSettings.pixTransactionFeeInCents;

  if (pixTotalInCents < MIN_PIX_PAYMENT_AMOUNT_IN_CENTS) {
    throw new Error("Não foi possível gerar Pix: o valor mínimo aceito é R$ 10,00. Revise o preço ou desconto Pix do ingresso.");
  }

  if (order.cardInterestInCents > 0 || order.totalInCents !== pixTotalInCents || order.pixDiscountInCents !== pixDiscountInCents || order.serviceFeeInCents !== serviceFeeInCents) {
    order = await prisma.order.update({
      where: { id: order.id },
      data: {
        cardInterestInCents: 0,
        serviceFeeInCents,
        pixDiscountInCents,
        totalInCents: pixTotalInCents,
        payment: {
          update: {
            amountInCents: pixTotalInCents
          }
        }
      },
      include: {
        customer: true,
        event: {
          include: {
            organization: {
              select: paymentOrganizationSelect
            }
          }
        },
        payment: true,
        items: true
      }
    });
  }

  const orderPayment = order.payment;

  if (!orderPayment) {
    throw new Error("Pagamento nao encontrado.");
  }

  if (
    orderPayment.status === PaymentStatus.PENDING &&
    orderPayment.externalId &&
    (orderPayment.checkoutUrl || orderPayment.pixQrCodePayload)
  ) {
    return {
      order,
      checkoutUrl: orderPayment.checkoutUrl,
      pixQrCodePayload: orderPayment.pixQrCodePayload
    };
  }

  if (order.status !== "PENDING_PAYMENT") {
    if (order.status === OrderStatus.EXPIRED) {
      throw new Error("Este pedido expirou. Volte ao evento e crie uma nova reserva.");
    }

    return {
      order,
      checkoutUrl: orderPayment.checkoutUrl,
      pixQrCodePayload: orderPayment.pixQrCodePayload
    };
  }

  const provider = getPaymentProvider(order.event.organization, asaasAccountScope);
  const intent = await provider.createPaymentIntent({
    orderId: order.id,
    orderCode: order.code,
    amountInCents: pixTotalInCents,
    customerName: order.customer.name,
    customerEmail: order.customer.email,
    customerDocument: order.customer.document,
    customerPhone: order.customer.phone,
    eventTitle: order.event.title,
    eventSlug: order.event.slug,
    split
  });

  const payment = await prisma.payment.update({
    where: { id: orderPayment.id },
    data: {
      provider: intent.provider,
      asaasAccountScope: intent.provider === "ASAAS" ? asaasAccountScope : null,
      externalId: intent.externalId,
      checkoutUrl: intent.checkoutUrl || null,
      pixQrCodeImage: intent.pixQrCodeImage || null,
      pixQrCodePayload: intent.pixQrCodePayload || null,
      pixExpiresAt: intent.pixExpiresAt || null,
      amountInCents: pixTotalInCents,
      status: PaymentStatus.PENDING,
      rawPayload: (intent.rawPayload || intent) as Prisma.InputJsonValue
    }
  });

  return {
    order,
    checkoutUrl: payment.checkoutUrl,
    pixQrCodePayload: payment.pixQrCodePayload
  };
}

export async function approvePaymentByOrderCode(orderCode: string) {
  assertPaymentSimulatorEnabled();

  const order = await prisma.order.findUnique({
    where: { code: orderCode },
    include: { payment: true }
  });

  if (!order?.payment) {
    throw new Error("Pagamento nao encontrado.");
  }

  if (order.status === OrderStatus.EXPIRED) {
    throw new Error("Este pedido expirou. Crie uma nova reserva para testar pagamento.");
  }

  if (order.payment.provider !== "SIMULATED") {
    throw new Error("Este pagamento não permite simulação.");
  }
  if (order.expiresAt && order.expiresAt.getTime() <= Date.now()) {
    throw new Error("Este pedido expirou. Crie uma nova reserva para testar pagamento.");
  }

  const externalId = order.payment.externalId || `sim_${order.id}`;

  if (!order.payment.externalId) {
    await prisma.payment.update({
      where: { id: order.payment.id },
      data: {
        externalId,
        status: PaymentStatus.PENDING
      }
    });
  }

  return handlePaymentWebhook({
    externalId,
    status: "APPROVED"
  });
}

export async function failPaymentByOrderCode(orderCode: string) {
  assertPaymentSimulatorEnabled();

  const order = await prisma.order.findUnique({
    where: { code: orderCode },
    include: { payment: true }
  });

  if (!order?.payment) {
    throw new Error("Pagamento nao encontrado.");
  }

  if (order.payment.provider !== "SIMULATED") {
    throw new Error("Este pagamento não permite simulação.");
  }
  if (order.expiresAt && order.expiresAt.getTime() <= Date.now()) {
    throw new Error("Este pedido expirou. Crie uma nova reserva para testar pagamento.");
  }

  const externalId = order.payment.externalId || `sim_${order.id}`;

  if (!order.payment.externalId) {
    await prisma.payment.update({
      where: { id: order.payment.id },
      data: {
        externalId,
        status: PaymentStatus.PENDING
      }
    });
  }

  return handlePaymentWebhook({
    externalId,
    status: "FAILED",
    reason: "Pagamento simulado como falha."
  });
}

export async function findAsaasWebhookOrganization(input: {
  orderCode?: string;
  externalId?: string;
}): Promise<PaymentOrganizationContext | null> {
  const payment = await prisma.payment.findFirst({
    where: input.orderCode
      ? {
          order: {
            code: input.orderCode
          }
        }
      : input.externalId
        ? {
            externalId: input.externalId,
            provider: "ASAAS"
          }
        : {
            id: "__missing__"
          },
    select: {
      order: {
        select: {
          event: {
            select: {
              organization: {
                select: paymentOrganizationSelect
              }
            }
          }
        }
      }
    }
  });

  return payment?.order.event.organization ?? null;
}

export async function syncAsaasPaymentByOrderCode(orderCode: string) {
  const order = await prisma.order.findUnique({
    where: { code: orderCode },
    include: {
      payment: true,
      event: {
        include: {
          organization: {
            select: paymentOrganizationSelect
          }
        }
      }
    }
  });

  if (!order?.payment?.externalId) {
    throw new Error("Pagamento Asaas nao encontrado para este pedido.");
  }

  if (order.payment.provider !== "ASAAS") {
    throw new Error("Este pedido nao usa Asaas.");
  }

  const asaas = getAsaasProvider(order.event.organization, order.payment.asaasAccountScope);
  const payment = await asaas.getPayment(order.payment.externalId);

  return handlePaymentWebhook({
    externalId: String(payment.id || order.payment.externalId),
    orderCode,
    status: mapAsaasPaymentStatus(payment.status),
    reason: payment.status,
    rawPayload: payment
  });
}

export async function syncAsaasPaymentByExternalId(externalId: string) {
  const localPayment = await prisma.payment.findFirst({
    where: {
      externalId,
      provider: "ASAAS"
    },
    include: {
      order: {
        select: {
          code: true,
          event: {
            select: {
              organization: {
                select: paymentOrganizationSelect
              }
            }
          }
        }
      }
    }
  });

  if (!localPayment) {
    console.warn("[asaas-webhook] Pagamento externo ignorado por nao existir localmente.", {
      externalId
    });

    return {
      handled: false,
      reason: "not_found"
    } satisfies AsaasExternalPaymentSyncResult;
  }

  const asaas = getAsaasProvider(localPayment.order.event.organization, localPayment.asaasAccountScope);
  const payment = await asaas.getPayment(externalId);

  const result = await handlePaymentWebhook({
    externalId: String(payment.id || externalId),
    orderCode: localPayment.order.code,
    status: mapAsaasPaymentStatus(payment.status),
    reason: payment.status,
    rawPayload: payment
  });

  return {
    handled: true,
    result
  } satisfies AsaasExternalPaymentSyncResult;
}

export type AsaasPaymentReconciliationResult = {
  checked: number;
  synced: number;
  approved: number;
  pending: number;
  failed: number;
  refunded: number;
  skipped: number;
  rateLimited: boolean;
  errors: Array<{
    orderCode: string;
    externalId: string;
    message: string;
  }>;
};

type ReconcileAsaasPaymentsOptions = {
  limit?: number;
  lookbackHours?: number;
  organizationId?: string | null;
  includeFinalized?: boolean;
  requestDelayMs?: number;
};

function isAsaasRateLimitError(message: string) {
  const normalizedMessage = message.toLocaleLowerCase("pt-BR");

  return (
    normalizedMessage.includes("limite de requisicoes") ||
    normalizedMessage.includes("limite de requisições") ||
    normalizedMessage.includes("temporariamente bloqueado") ||
    normalizedMessage.includes("rate limit")
  );
}

function wait(milliseconds: number) {
  if (milliseconds <= 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

export async function recoverUnlinkedAsaasPayment(orderCode: string) {
  const order = await prisma.order.findUnique({
    where: { code: orderCode },
    include: {
      payment: true,
      event: { include: { organization: { select: paymentOrganizationSelect } } }
    }
  });

  if (!order?.payment || order.payment.externalId || order.payment.provider !== "SIMULATED" ||
      (order.status !== OrderStatus.PENDING_PAYMENT && order.status !== OrderStatus.EXPIRED && order.status !== OrderStatus.CANCELED)) {
    return false;
  }

  if (getPaymentProviderNameForOrganization(order.event.organization) !== "ASAAS") return false;

  const matches: Array<{ scope: string | null; charges: AsaasPaymentStatusResponse[] }> = [];
  for (const scope of getAsaasScopesForRecovery(order.event.organization)) {
    // A failed lookup must stop the checkout: skipping an account could charge twice.
    const charges = await getAsaasProvider(order.event.organization, scope).findPaymentsByOrderCode(orderCode);
    if (charges.length) matches.push({ scope, charges });
  }
  if (matches.length > 1) throw new Error(`Cobranças em duas contas Asaas para ${orderCode}.`);
  const charges = matches[0]?.charges || [];
  if (charges.length === 0) return false;

  // Several rows are valid only for one complete card installment plan. Two
  // independent charges for the same order require manual reconciliation.
  const installment = charges[0].installment;
  if ((charges[0].installmentCount && charges.length !== charges[0].installmentCount) ||
      (charges.length > 1 && (!installment || charges.some((charge) => charge.installment !== installment)))) {
    throw new Error(`Cobranças ambíguas no Asaas para ${orderCode}.`);
  }

  const statuses = charges.map((charge) => mapAsaasPaymentStatus(charge.status));
  if (statuses.some((status) => status === "REFUNDED") ||
      (charges.length > 1 && statuses.some((status) => status !== "APPROVED"))) {
    throw new Error(`Parcelamento incompleto ou estornado no Asaas para ${orderCode}.`);
  }

  const amountInCents = charges.reduce((sum, charge) => sum + Math.round((charge.value || 0) * 100), 0);
  if (!charges[0].id || amountInCents <= 0) {
    throw new Error(`Cobrança sem identificador ou valor no Asaas para ${orderCode}.`);
  }

  const cardInterestInCents = charges[0].billingType === "CREDIT_CARD"
    ? Math.max(amountInCents - order.subtotalInCents - order.serviceFeeInCents + order.discountInCents, 0)
    : order.cardInterestInCents;
  const status = statuses.every((item) => item === "APPROVED") ? "APPROVED" : statuses[0];

  const claimed = await prisma.$transaction(async (tx) => {
    const result = await tx.payment.updateMany({
      where: { id: order.payment!.id, provider: "SIMULATED", externalId: null },
      data: {
        provider: "ASAAS",
        asaasAccountScope: matches[0].scope,
        externalId: charges[0].id,
        status: order.status === OrderStatus.PENDING_PAYMENT ? PaymentStatus.PENDING : order.payment!.status,
        amountInCents,
        rawPayload: charges[0] as Prisma.InputJsonValue
      }
    });
    if (result.count !== 1) return false;
    await tx.order.update({
      where: { id: order.id },
      data: { totalInCents: amountInCents, cardInterestInCents }
    });
    return true;
  });

  if (claimed) {
    await handlePaymentWebhook({
      externalId: charges[0].id,
      orderCode,
      provider: "ASAAS",
      status,
      rawPayload: charges[0]
    });
  }

  return claimed;
}

export async function reconcileAsaasPayments(
  options?: ReconcileAsaasPaymentsOptions
): Promise<AsaasPaymentReconciliationResult> {
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
  const lookbackHours = Math.min(Math.max(options?.lookbackHours ?? 72, 1), 24 * 30);
  const includeFinalized = options?.includeFinalized ?? true;
  const requestDelayMs = Math.min(Math.max(options?.requestDelayMs ?? 200, 0), 2_000);
  const since = new Date(Date.now() - lookbackHours * 60 * 60 * 1000);

  const payments = await prisma.payment.findMany({
    where: {
      provider: "ASAAS",
      externalId: {
        not: null
      },
      createdAt: {
        gte: since
      },
      ...(options?.organizationId
        ? {
            order: {
              event: {
                organizationId: options.organizationId
              }
            }
          }
        : {}),
      OR: includeFinalized
        ? [
            {
              status: {
                in: [
                  PaymentStatus.CREATED,
                  PaymentStatus.PENDING,
                  PaymentStatus.CANCELED,
                  PaymentStatus.FAILED,
                  PaymentStatus.APPROVED
                ]
              }
            },
            {
              order: {
                status: {
                  in: [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELED, OrderStatus.PAID]
                }
              }
            }
          ]
        : [
            {
              status: {
                in: [PaymentStatus.CREATED, PaymentStatus.PENDING, PaymentStatus.CANCELED, PaymentStatus.FAILED]
              }
            },
            {
              order: {
                status: {
                  in: [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELED]
                }
              }
            }
          ]
    },
    orderBy: {
      updatedAt: "asc"
    },
    take: limit,
    include: {
      order: {
        select: {
          code: true,
          status: true,
          event: {
            select: {
              organization: {
                select: paymentOrganizationSelect
              }
            }
          }
        }
      }
    }
  });

  const result: AsaasPaymentReconciliationResult = {
    checked: 0,
    synced: 0,
    approved: 0,
    pending: 0,
    failed: 0,
    refunded: 0,
    skipped: 0,
    rateLimited: false,
    errors: []
  };

  for (const localPayment of payments) {
    const externalId = localPayment.externalId;

    if (!externalId) {
      result.skipped += 1;
      continue;
    }

    result.checked += 1;

    try {
      if (result.checked > 1) {
        await wait(requestDelayMs);
      }

      const asaas = getAsaasProvider(localPayment.order.event.organization, localPayment.asaasAccountScope);
      const remotePayment = await asaas.getPayment(externalId);
      const nextStatus = mapAsaasPaymentStatus(remotePayment.status);

      if (
        nextStatus === "PENDING" &&
        localPayment.order.status !== OrderStatus.PENDING_PAYMENT &&
        localPayment.status !== PaymentStatus.PENDING
      ) {
        result.pending += 1;
        result.skipped += 1;
        continue;
      }

      await handlePaymentWebhook({
        externalId: String(remotePayment.id || externalId),
        orderCode: localPayment.order.code,
        status: nextStatus,
        reason: remotePayment.status,
        rawPayload: remotePayment
      });

      result.synced += 1;

      if (nextStatus === "APPROVED") {
        result.approved += 1;
      } else if (nextStatus === "REFUNDED") {
        result.refunded += 1;
      } else if (nextStatus === "FAILED" || nextStatus === "CANCELED") {
        result.failed += 1;
      } else {
        result.pending += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      result.errors.push({
        orderCode: localPayment.order.code,
        externalId,
        message
      });

      console.error("[asaas-reconcile] Falha ao reconciliar pagamento.", {
        orderCode: localPayment.order.code,
        externalId,
        error: message
      });

      if (isAsaasRateLimitError(message)) {
        result.rateLimited = true;
        break;
      }
    }
  }

  // A card may have been charged before the subsequent local payment update
  // failed. Such orders still look SIMULATED and were invisible to the normal
  // reconciliation above. Search by the immutable order reference instead.
  if (!result.rateLimited) {
    const unlinkedOrders = await prisma.order.findMany({
      where: {
        createdAt: { gte: since },
        status: { in: [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELED] },
        payment: { is: { provider: "SIMULATED", externalId: null } },
        ...(options?.organizationId ? { event: { organizationId: options.organizationId } } : {})
      },
      select: { code: true },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 50)
    });

    for (const order of unlinkedOrders) {
      try {
        await wait(requestDelayMs);
        result.checked += 1;
        if (await recoverUnlinkedAsaasPayment(order.code)) {
          result.synced += 1;
          const updated = await prisma.order.findUnique({ where: { code: order.code }, select: { status: true } });
          if (updated?.status === OrderStatus.PAID) result.approved += 1;
          else result.pending += 1;
        } else {
          result.skipped += 1;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result.errors.push({ orderCode: order.code, externalId: "", message });
        if (isAsaasRateLimitError(message)) {
          result.rateLimited = true;
          break;
        }
      }
    }
  }

  return result;
}

export async function payOrderWithAsaasCreditCard(input: CreditCardFormInput & { remoteIp: string }) {
  await expirePendingOrderByCode(input.orderCode);

  const order = await prisma.order.findUnique({
    where: { code: input.orderCode },
    include: {
      customer: true,
      event: {
        include: {
          organization: {
            select: paymentOrganizationSelect
          }
        }
      },
      payment: true,
      items: true
    }
  });

  if (!order?.payment) {
    throw new Error("Pedido nao encontrado.");
  }

  if (order.status === OrderStatus.PENDING_PAYMENT && order.expiresAt && order.expiresAt < new Date()) {
    throw new Error("O prazo desta reserva terminou. Aguarde a confirmação do pagamento ou faça um novo pedido.");
  }

  if (order.status === OrderStatus.EXPIRED) {
    throw new Error("Este pedido expirou. Volte ao evento e crie uma nova reserva.");
  }

  if (order.status !== "PENDING_PAYMENT") {
    return order.payment;
  }

  const maxInstallments = getCreditCardInstallmentLimitForEvent(order.event);

  if (input.installments > maxInstallments) {
    throw new Error(`Este evento permite parcelamento em até ${maxInstallments}x.`);
  }

  const isFeeFree = isFeeFreeOrganization(order.event.organization.slug, order.event.slug);
  const asaasAccountScope = getAsaasScopeForNewPayment(order.event.organization);
  if (asaasAccountScope) await assertAccountOneReady(order.event.organizationId);
  const calculatedSplit = await buildAsaasSplitsForOrder(order.items, order.event.organizationId, {
    discountInCents: order.discountInCents,
    installments: input.installments,
    requireTcrAccountOneSplits: Boolean(asaasAccountScope) && !isFeeFree
  });
  const split = isFeeFree ? [] : calculatedSplit;
  const storedFeeSettings = await getCompanySettings(order.event.organizationId);
  const feeSettings = getEffectivePaymentFeeSettings(order.event.organization.slug, storedFeeSettings, order.event.slug);
  const netTicketAmountInCents = calculateNetTicketAmountInCents(order.subtotalInCents, order.discountInCents);
  const splitTotalInCents = sumAsaasSplitsInCents(split);
  const configuredCardFeeInCents = isFeeFree
    ? 0
    : Math.max(order.serviceFeeInCents - feeSettings.pixTransactionFeeInCents, splitTotalInCents);
  const cardTotalInCents = calculateCardChargeInCents(
    netTicketAmountInCents,
    configuredCardFeeInCents,
    input.installments,
    feeSettings
  );
  const cardInterestInCents = Math.max(cardTotalInCents - netTicketAmountInCents - configuredCardFeeInCents, 0);

  if (cardTotalInCents < MIN_CARD_PAYMENT_AMOUNT_IN_CENTS) {
    throw new Error("Não foi possível cobrar cartão: o valor mínimo aceito é R$ 5,00. Revise o valor do ingresso.");
  }

  if (Math.ceil(cardTotalInCents / input.installments) < MIN_CARD_INSTALLMENT_AMOUNT_IN_CENTS) {
    throw new Error("Não foi possível cobrar cartão: cada parcela precisa ser de pelo menos R$ 5,00.");
  }

  // A previous attempt may have succeeded at Asaas but failed before the local
  // write. Reattach it instead of charging the customer's card a second time.
  if (await recoverUnlinkedAsaasPayment(order.code)) {
    return prisma.payment.findUniqueOrThrow({ where: { id: order.payment.id } });
  }

  const asaas = getAsaasProvider(order.event.organization, asaasAccountScope);
  const intent = await asaas.createCreditCardPayment({
    orderId: order.id,
    orderCode: order.code,
    amountInCents: cardTotalInCents,
    customerName: order.customer.name,
    customerEmail: order.customer.email,
    customerDocument: order.customer.document,
    customerPhone: order.customer.phone,
    eventTitle: order.event.title,
    eventSlug: order.event.slug,
    split,
    holderName: input.holderName,
    number: input.number,
    expiryMonth: input.expiryMonth,
    expiryYear: input.expiryYear,
    ccv: input.ccv,
    holderCpfCnpj: input.holderCpfCnpj,
    holderPostalCode: input.holderPostalCode,
    holderAddressNumber: input.holderAddressNumber,
    holderAddressComplement: input.holderAddressComplement,
    installments: input.installments,
    remoteIp: input.remoteIp
  });

  await prisma.payment.update({
    where: { id: order.payment.id },
    data: {
      provider: intent.provider,
      asaasAccountScope,
      externalId: intent.externalId,
      status: intent.status === "APPROVED" ? PaymentStatus.PENDING : PaymentStatus.PENDING,
      amountInCents: cardTotalInCents,
      checkoutUrl: null,
      pixQrCodeImage: null,
      pixQrCodePayload: null,
      pixExpiresAt: null,
      rawPayload: intent.rawPayload as Prisma.InputJsonValue,
      order: {
        update: {
          serviceFeeInCents: configuredCardFeeInCents,
          cardInterestInCents,
          pixDiscountInCents: 0,
          totalInCents: cardTotalInCents
        }
      }
    }
  });

  return handlePaymentWebhook({
    externalId: intent.externalId,
    orderCode: order.code,
    status: intent.status === "APPROVED" ? "APPROVED" : "PENDING",
    rawPayload: intent.rawPayload
  });
}

export async function handlePaymentWebhook(payload: WebhookPayload) {
  // Never trust a refund webhook amount or a disputed chargeback as a completed refund.
  // Re-read all installments from the organization's Asaas account before changing stock.
  if (payload.status === "REFUNDED" || payload.status === "PARTIALLY_REFUNDED" || (Array.isArray(extractPaymentPayload(payload.rawPayload)?.refunds) && (extractPaymentPayload(payload.rawPayload)!.refunds as Array<{status?:string}>).some(refund => refund.status === "DONE"))) {
    const linked = await prisma.payment.findFirst({where: payload.orderCode ? {order:{code:payload.orderCode}} : {externalId:payload.externalId}, select:{provider:true}});
    if (linked?.provider === "ASAAS") return reconcileAsaasRefundByIdentity(payload.externalId, payload.orderCode);
  }
  const result = await prisma.$transaction(
    async (tx) => {
      const outcome = await (async () => {
      const payment = await tx.payment.findFirst({
        where: payload.orderCode
          ? {
              order: {
                code: payload.orderCode
              }
            }
          : {
              externalId: payload.externalId
            },
        include: {
          order: {
            select: {
              id: true,
              code: true,
              eventId: true,
              couponId: true,
              status: true,
              subtotalInCents: true,
              serviceFeeInCents: true,
              pixDiscountInCents: true,
              cardInterestInCents: true,
              discountInCents: true,
              totalInCents: true,
              expiresAt: true,
              ticketsEmailSentAt: true,
              ticketsEmailStatus: true,
              purchaseApprovedWhatsAppSentAt: true,
              customer: true,
              items: true,
              orderSeats: {
                select: {
                  orderItemId: true,
                  seatId: true,
                  seat: {
                    select: {
                      label: true,
                      rowLabel: true,
                      seatNumber: true,
                      tableLabel: true
                    }
                  }
                }
              },
              event: {
                select: {
                  title: true,
                  startsAt: true,
                  endsAt: true,
                  status: true,
                  venueName: true,
                  autoPurchaseApprovedEmailEnabled: true,
                  organization: {
                    select: {
                      id: true,
                      slug: true,
                      name: true,
                      publicDomain: true,
                      adminDomain: true,
                      primaryColor: true
                    }
                  }
                }
              },
              tickets: {
                select: {
                  id: true,
                  code: true,
                  lot: {
                    select: {
                      name: true
                    }
                  },
                  lotOption: {
                    select: {
                      label: true
                    }
                  },
                  seat: {
                    select: {
                      label: true,
                      rowLabel: true,
                      seatNumber: true,
                      tableLabel: true
                    }
                  }
                }
              }
            }
          }
        }
      });

      if (!payment) {
        throw new Error("Pagamento nao encontrado para o webhook.");
      }

      const buildApprovedTicketsEmail = (
        tickets: Array<{ code: string; lotName: string }>
      ) => {
        if (
          payment.order.event.autoPurchaseApprovedEmailEnabled === false ||
          tickets.length === 0 ||
          payment.order.ticketsEmailSentAt &&
          !FAILED_TICKET_EMAIL_STATUSES.has(payment.order.ticketsEmailStatus || "")
        ) {
          return null;
        }

        return {
          to: payment.order.customer.email,
          buyerName: payment.order.customer.name,
          orderCode: payment.order.code,
          brandName: payment.order.event.organization?.name || "Ingresaas",
          brandPrimaryColor: payment.order.event.organization?.primaryColor,
          organization: payment.order.event.organization,
          eventTitle: payment.order.event.title,
          eventDate: payment.order.event.startsAt,
          venueName: payment.order.event.venueName,
          tickets: tickets.map((ticket) => ({
            ...ticket,
            url: createPublicTicketUrl(ticket.code, payment.order.event.organization)
          }))
        };
      };

      if (
        payload.status === "REFUNDED" &&
        (payment.status === PaymentStatus.REFUNDED || payment.order.status === OrderStatus.REFUNDED)
      ) {
        return { payment, orderId: payment.orderId, email: null, whatsapp: null };
      }

      if (payload.status === "PARTIALLY_REFUNDED" || payload.status === "REFUNDED") {
        const details = getAsaasRefundDetails(payload.rawPayload);
        const fallbackFullRefund = payload.status === "REFUNDED" && !details.isInstallment;
        const refundAmountInCents = details.refundedInCents || (fallbackFullRefund ? payment.order.totalInCents : 0);

        const existingRefund = refundAmountInCents > 0
          ? await tx.paymentRefund.findUnique({
            where: { orderId_externalPaymentId: { orderId: payment.orderId, externalPaymentId: payload.externalId } }
          })
          : null;

        // Provider notifications can arrive repeatedly or out of order. A cumulative
        // refund may only increase; an older notification cannot restore revenue.
        if (existingRefund && refundAmountInCents <= existingRefund.amountInCents) {
          return { payment, orderId: payment.orderId, email: null, whatsapp: null };
        }

        if (refundAmountInCents > 0) {
          await tx.paymentRefund.upsert({
            where: {
              orderId_externalPaymentId: {
                orderId: payment.orderId,
                externalPaymentId: payload.externalId
              }
            },
            create: {
              orderId: payment.orderId,
              externalPaymentId: payload.externalId,
              amountInCents: refundAmountInCents,
              rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
            },
            update: {
              amountInCents: refundAmountInCents,
              rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
            }
          });
        }

        const refundTotals = await tx.paymentRefund.aggregate({
          where: { orderId: payment.orderId },
          _sum: { amountInCents: true }
        });
        const cumulativeRefundInCents = Math.min(
          refundTotals._sum.amountInCents ?? refundAmountInCents,
          payment.order.totalInCents
        );
        const isFullOrderRefund = cumulativeRefundInCents >= payment.order.totalInCents - 2;

        await tx.order.update({
          where: { id: payment.orderId },
          data: { refundedInCents: cumulativeRefundInCents }
        });

        if (!isFullOrderRefund) {
          const currentPayment = await tx.payment.update({
            where: { id: payment.id },
            data: {
              externalId: payment.externalId,
              failureReason: payload.reason || "Estorno parcial confirmado pelo Asaas.",
              rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
            }
          });

          return { payment: currentPayment, orderId: payment.orderId, email: null, whatsapp: null };
        }
      }

      if (
        (payment.status === PaymentStatus.APPROVED || payment.order.status === OrderStatus.PAID) &&
        payload.status !== "REFUNDED" &&
        payload.status !== "PARTIALLY_REFUNDED"
      ) {
        if (payload.provider || payload.externalId !== payment.externalId) {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              ...(payload.provider ? { provider: payload.provider } : {}),
              externalId: payload.externalId || payment.externalId,
              rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
            }
          });
        }

        await createHomeListEntriesForApprovedOrder(tx, payment.orderId, new Date());

        const approvedTicketsEmail = buildApprovedTicketsEmail(
          payment.order.tickets.map((ticket) => ({
            code: ticket.code,
            lotName: formatLotNameWithOption(ticket.lot.name, ticket.lotOption?.label)
          }))
        );

        return { payment, orderId: payment.orderId, email: approvedTicketsEmail };
      }

      if (payment.status === PaymentStatus.REFUNDED || payment.order.status === OrderStatus.REFUNDED) {
        const currentPayment = await tx.payment.update({
          where: { id: payment.id },
          data: {
            externalId: payload.externalId || payment.externalId,
            rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
          }
        });

        return { payment: currentPayment, orderId: payment.orderId, email: null, whatsapp: null };
      }

      if (
        (payload.status === "FAILED" && payment.status === PaymentStatus.FAILED) ||
        (payload.status === "CANCELED" && payment.status === PaymentStatus.CANCELED)
      ) {
        return { payment, orderId: payment.orderId, email: null, whatsapp: null };
      }

      if (payload.status === "PENDING") {
        const updatedPayment = await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.PENDING,
            externalId: payload.externalId || payment.externalId,
            rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
          }
        });

        return { payment: updatedPayment, orderId: payment.orderId, email: null, whatsapp: null };
      }

      if (payload.status === "APPROVED") {
        const approvedAmountInCents = resolveApprovedAmountInCents(payment, payment.order, payload.rawPayload);
        const paidAt = new Date();

        const canConfirmApprovedOrder =
          payment.order.status === OrderStatus.PENDING_PAYMENT ||
          payment.order.status === OrderStatus.EXPIRED ||
          payment.order.status === OrderStatus.CANCELED;

        if (!canConfirmApprovedOrder) {
          const currentPayment = await tx.payment.update({
            where: { id: payment.id },
            data: {
              externalId: payload.externalId || payment.externalId,
              rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
            }
          });

          return {
            payment: currentPayment,
            orderId: payment.orderId,
            email: null,
            whatsapp: null
          };
        }

        const claimablePaymentStatuses =
          payment.order.status === OrderStatus.EXPIRED || payment.order.status === OrderStatus.CANCELED
            ? [PaymentStatus.CREATED, PaymentStatus.PENDING, PaymentStatus.CANCELED, PaymentStatus.FAILED]
            : [PaymentStatus.CREATED, PaymentStatus.PENDING];

        const claimedPayment = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: {
              in: claimablePaymentStatuses
            }
          },
          data: {
            ...(payload.provider ? { provider: payload.provider } : {}),
            status: PaymentStatus.APPROVED,
            externalId: payload.externalId || payment.externalId,
            amountInCents: approvedAmountInCents,
            paidAt,
            failedAt: null,
            failureReason: null,
            rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
          }
        });

        if (claimedPayment.count !== 1) {
          const currentPayment = await tx.payment.findUniqueOrThrow({
            where: { id: payment.id }
          });

          return {
            payment: currentPayment,
            orderId: payment.orderId,
            email: null,
            whatsapp: null
          };
        }

        // A closed camarote is offered to multiple pending buyers. A payment is
        // never discarded, but only the first confirmed buyer gets inventory/QRs.
        // A delayed confirmation for an event already over is also paid but
        // requires manual fulfillment review instead of issuing unusable QRs.
        const eventAlreadyOver = payment.order.event.organization?.slug === "tcr-ingressos" &&
          (payment.order.event.status === "CANCELED" ||
            (payment.order.event.endsAt ?? new Date(payment.order.event.startsAt.getTime() + 8 * 60 * 60 * 1000)) < paidAt);
        const orderDeadlinePassed = payment.order.event.organization?.slug === "tcr-ingressos" &&
          payment.order.items.some((item) => item.inventoryReserved !== false) &&
          Boolean(payment.order.expiresAt && payment.order.expiresAt < paidAt);
        let fulfillmentIssue = payment.order.status === OrderStatus.CANCELED
          ? "PAID_AFTER_CANCELLATION_REQUIRES_REVIEW"
          : eventAlreadyOver
          ? "PAID_AFTER_EVENT_REQUIRES_REVIEW"
          : orderDeadlinePassed
            ? "PAID_AFTER_EXPIRY_REQUIRES_REVIEW"
            : null;
        if (!fulfillmentIssue) {
          for (const item of payment.order.items) {
            if (item.inventoryReserved !== false) continue;
            const lot = await tx.ticketLot.findUnique({ where: { id: item.lotId }, select: { totalQuantity: true, soldQuantity: true, reservedQuantity: true, status: true } });
            const option = item.lotOptionId
              ? await tx.ticketLotOption.findUnique({ where: { id: item.lotOptionId }, select: { soldQuantity: true, reservedQuantity: true, status: true } })
              : null;
            if (!lot || lot.status !== "ACTIVE" || lot.soldQuantity + lot.reservedQuantity + item.quantity > lot.totalQuantity ||
                (item.lotOptionId && (!option || option.status !== "ACTIVE" || option.soldQuantity || option.reservedQuantity))) {
              fulfillmentIssue = "PAID_CAMAROTE_CONFLICT_REQUIRES_REVIEW";
              break;
            }
          }
        }

        if (fulfillmentIssue) {
          if (payment.order.status === OrderStatus.PENDING_PAYMENT) {
            for (const item of payment.order.items) {
              if (item.inventoryReserved === false) continue;
              await tx.$executeRaw`
                UPDATE "TicketLot" SET "reservedQuantity" = GREATEST("reservedQuantity" - ${item.quantity}, 0)
                WHERE "id" = ${item.lotId}
              `;
              await releaseReservedTicketLotOption(tx, item.lotOptionId, item.quantity);
            }
            await releaseSeatReservationsForOrder(tx, payment.orderId, paidAt);
          }
          await tx.payment.update({ where: { id: payment.id }, data: { failureReason: fulfillmentIssue } });
          await tx.order.update({ where: { id: payment.orderId }, data: { status: OrderStatus.PAID, paidAt, canceledAt: null } });
          const paidPayment = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
          return { payment: paidPayment, orderId: payment.orderId, email: null, whatsapp: null };
        }

        const shouldConsumeReservation = payment.order.status === OrderStatus.PENDING_PAYMENT;

        for (const item of payment.order.items) {
          const updatedRows = shouldConsumeReservation && item.inventoryReserved !== false
            ? await tx.$executeRaw`
                UPDATE "TicketLot"
                SET
                  "reservedQuantity" = "reservedQuantity" - ${item.quantity},
                  "soldQuantity" = "soldQuantity" + ${item.quantity}
                WHERE "id" = ${item.lotId}
                  AND "reservedQuantity" >= ${item.quantity}
              `
            : await tx.$executeRaw`
                UPDATE "TicketLot"
                SET "soldQuantity" = "soldQuantity" + ${item.quantity}
                WHERE "id" = ${item.lotId}
                  AND "soldQuantity" + "reservedQuantity" + ${item.quantity} <= "totalQuantity"
              `;

          if (updatedRows !== 1) {
            throw new Error("Nao foi possivel confirmar o estoque reservado.");
          }

          if (shouldConsumeReservation && item.inventoryReserved !== false) {
            await confirmReservedTicketLotOption(tx, item.lotOptionId, item.quantity);
          } else {
            await sellTicketLotOptionWithoutReservation(tx, item.lotOptionId, item.quantity);
          }
        }

        await confirmSeatReservationsForOrder(tx, payment.orderId);

        let generatedTickets: Array<{ code: string; lotName: string }> = [];

        if (payment.order.tickets.length === 0) {
          for (const item of payment.order.items) {
            const ticketsToIssue = item.quantity * Math.max(item.admissionsPerUnit ?? 1, 1);
            const reservedSeats = payment.order.orderSeats.filter((orderSeat) => orderSeat.orderItemId === item.id);

            for (let index = 0; index < ticketsToIssue; index += 1) {
              const orderSeat = reservedSeats[index] ?? null;
              const ticket = await tx.ticket.create({
                data: {
                  code: createTicketCode(),
                  qrCodeToken: createQrCodeToken(),
                  orderId: payment.orderId,
                  orderItemId: item.id,
                  eventId: payment.order.eventId,
                  lotId: item.lotId,
                  lotOptionId: item.lotOptionId || null,
                  seatId: orderSeat?.seatId || null,
                  status: "ACTIVE"
                },
                include: {
                  lot: {
                    select: {
                      name: true
                    }
                  },
                  lotOption: {
                    select: {
                      label: true
                    }
                  }
                }
              });
              const seatLabel = orderSeat?.seat
                ? [
                    orderSeat.seat.tableLabel ? `Mesa ${orderSeat.seat.tableLabel}` : null,
                    orderSeat.seat.rowLabel ? `Fila ${orderSeat.seat.rowLabel}` : null,
                    `Lugar ${orderSeat.seat.seatNumber}`
                  ].filter(Boolean).join(" - ")
                : null;
              generatedTickets.push({
                code: ticket.code,
                lotName: seatLabel
                  ? `${formatLotNameWithOption(ticket.lot.name, ticket.lotOption?.label)} - ${seatLabel}`
                  : formatLotNameWithOption(ticket.lot.name, ticket.lotOption?.label)
              });
            }
          }
        } else {
          generatedTickets = payment.order.tickets.map((ticket) => ({
            code: ticket.code,
            lotName: ticket.seat
              ? `${formatLotNameWithOption(ticket.lot.name, ticket.lotOption?.label)} - ${[
                  ticket.seat.tableLabel ? `Mesa ${ticket.seat.tableLabel}` : null,
                  ticket.seat.rowLabel ? `Fila ${ticket.seat.rowLabel}` : null,
                  `Lugar ${ticket.seat.seatNumber}`
                ].filter(Boolean).join(" - ")}`
              : formatLotNameWithOption(ticket.lot.name, ticket.lotOption?.label)
          }));
        }

        const claimedOrder = await tx.order.updateMany({
          where: {
            id: payment.orderId,
            status: {
              in: [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELED]
            }
          },
          data: {
            status: OrderStatus.PAID,
            paidAt,
            canceledAt: null
          }
        });

        if (claimedOrder.count !== 1) {
          throw new Error("Nao foi possivel confirmar o pedido pago.");
        }

        if (payment.order.couponId) {
          await tx.coupon.update({
            where: {
              id: payment.order.couponId
            },
            data: {
              redeemedCount: {
                increment: 1
              }
            }
          });
        }

        await createHomeListEntriesForApprovedOrder(tx, payment.orderId, paidAt);

        const updatedPayment = await tx.payment.findUniqueOrThrow({
          where: { id: payment.id }
        });

        return {
          payment: updatedPayment,
          orderId: payment.orderId,
          email: buildApprovedTicketsEmail(generatedTickets)
        };
      }

      if (payload.status === "REFUNDED") {
        const claimedRefund = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: PaymentStatus.APPROVED
          },
          data: {
            status: PaymentStatus.REFUNDED,
            externalId: payload.externalId || payment.externalId,
            failedAt: null,
            failureReason: payload.reason || null,
            rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
          }
        });

        if (claimedRefund.count !== 1) {
          const currentPayment = await tx.payment.findUniqueOrThrow({
            where: { id: payment.id }
          });

          return { payment: currentPayment, orderId: payment.orderId, email: null, whatsapp: null };
        }

        if (payment.order.status === OrderStatus.PAID) {
          for (const item of payment.order.tickets.length ? payment.order.items : []) {
            await tx.$executeRaw`
              UPDATE "TicketLot"
              SET "soldQuantity" = GREATEST("soldQuantity" - ${item.quantity}, 0)
              WHERE "id" = ${item.lotId}
            `;
            await releaseSoldTicketLotOption(tx, item.lotOptionId, item.quantity);
          }

          if (payment.order.tickets.length > 0) {
            await tx.ticket.updateMany({
              where: {
                orderId: payment.orderId,
                status: {
                  in: ["ACTIVE", "INVALID", "USED"]
                }
              },
              data: {
                status: "CANCELED",
                canceledAt: new Date()
              }
            });
          }
        }

        await tx.order.updateMany({
          where: {
            id: payment.orderId,
            status: {
              in: [OrderStatus.PAID, OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELED]
            }
          },
          data: {
            status: OrderStatus.REFUNDED,
            refundedInCents: payment.order.totalInCents,
            canceledAt: new Date()
          }
        });

        await updateHomeListStatusForOrder(tx, payment.orderId, HomeListStatus.CANCELED);
        await releaseSoldSeatsForOrder(tx, payment.orderId);
        await releaseSeatReservationsForOrder(tx, payment.orderId, new Date());

        const updatedPayment = await tx.payment.findUniqueOrThrow({
          where: { id: payment.id }
        });

        return { payment: updatedPayment, orderId: payment.orderId, email: null, whatsapp: null };
      }

      if (payload.status === "FAILED" || payload.status === "CANCELED") {
        if (payment.status === PaymentStatus.APPROVED || payment.order.status === OrderStatus.PAID) {
          return { payment, orderId: payment.orderId, email: null, whatsapp: null };
        }

        const nextPaymentStatus =
          payload.status === "FAILED" ? PaymentStatus.FAILED : PaymentStatus.CANCELED;

        const claimedFailure = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: {
              in: [PaymentStatus.CREATED, PaymentStatus.PENDING]
            }
          },
          data: {
            status: nextPaymentStatus,
            externalId: payload.externalId || payment.externalId,
            failedAt: payload.status === "FAILED" ? new Date() : null,
            failureReason: payload.reason || null,
            rawPayload: (payload.rawPayload || payload) as Prisma.InputJsonValue
          }
        });

        if (claimedFailure.count !== 1) {
          const currentPayment = await tx.payment.findUniqueOrThrow({
            where: { id: payment.id }
          });

          return { payment: currentPayment, orderId: payment.orderId, email: null, whatsapp: null };
        }

        if (payment.order.status === OrderStatus.PENDING_PAYMENT || payment.order.status === OrderStatus.EXPIRED) {
          for (const item of payment.order.items) {
            if (payment.order.status === OrderStatus.PENDING_PAYMENT && item.inventoryReserved !== false) {
              await tx.$executeRaw`
                UPDATE "TicketLot"
                SET "reservedQuantity" = GREATEST("reservedQuantity" - ${item.quantity}, 0)
                WHERE "id" = ${item.lotId}
              `;
              await releaseReservedTicketLotOption(tx, item.lotOptionId, item.quantity);
            }
          }

          await tx.order.updateMany({
            where: {
              id: payment.orderId,
              status: {
                in: [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED]
              }
            },
            data: {
              status: OrderStatus.CANCELED,
              canceledAt: new Date()
            }
          });
        }

        await updateHomeListStatusForOrder(tx, payment.orderId, HomeListStatus.CANCELED);
        await releaseSeatReservationsForOrder(tx, payment.orderId, new Date());

        const updatedPayment = await tx.payment.findUniqueOrThrow({
          where: { id: payment.id }
        });

        return { payment: updatedPayment, orderId: payment.orderId, email: null, whatsapp: null };
      }

      return { payment, orderId: payment.orderId, email: null, whatsapp: null };
      })();
      await recordOrderFinancialState(tx, outcome.orderId);
      return outcome;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000,
      timeout: 10000
    }
  );

  await sendTicketsEmailSafely(result.orderId, result.email);

  try {
    if (!result.payment.failureReason?.startsWith("PAID_")) {
      await trackMetaPurchaseForPaidOrder(result.orderId);
    }
  } catch (error) {
    console.error("[meta-capi] Falha ao enviar Purchase", {
      orderId: result.orderId,
      externalId: payload.externalId,
      orderCode: payload.orderCode,
      error: error instanceof Error ? error.message : error
    });
  }

  return result.payment;
}
