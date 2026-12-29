import type { PaymentProvider } from "@prisma/client";
import { allocateOrderAmountsAfterRefund } from "@/features/finance/order-refund-allocation";
import { DEFAULT_CREDIT_CARD_INSTALLMENT_LIMIT, getCreditCardInstallmentLimitForEvent } from "@/lib/payment-installments";

type PaymentMethod = "PIX" | "CREDIT_CARD" | "SIMULATED" | "OTHER";
function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return null;
}

function extractPaymentPayload(rawPayload: unknown) {
  const root = asRecord(rawPayload);
  const nestedPayment = asRecord(root?.payment);
  return nestedPayment ?? root;
}

function isManualSalePayload(rawPayload: unknown) {
  return extractPaymentPayload(rawPayload)?.origin === "MANUAL_SALE";
}

export function extractBillingType(rawPayload: unknown, provider: PaymentProvider, hasPixQrCode: boolean): PaymentMethod {
  const payload = extractPaymentPayload(rawPayload);
  const billingType = typeof payload?.billingType === "string" ? payload.billingType : null;

  if (isManualSalePayload(rawPayload)) {
    if (billingType === "PIX") {
      return "PIX";
    }

    if (billingType === "CREDIT_CARD") {
      return "CREDIT_CARD";
    }

    return "OTHER";
  }

  if (provider === "SIMULATED") {
    return "SIMULATED";
  }

  if (billingType === "PIX") {
    return "PIX";
  }

  if (billingType === "CREDIT_CARD") {
    return "CREDIT_CARD";
  }

  if (hasPixQrCode) {
    return "PIX";
  }

  return "OTHER";
}


/** Read provider evidence only; an installment ID/number is not an installment count. */
export function readPurchaseInstallments(rawPayload: unknown, interestInCents = 0): number | null {
  const payload = extractPaymentPayload(rawPayload);
  if (!payload) return null;
  const candidates = [payload.installmentCount, payload.installments,
    asRecord(payload.installment)?.installmentCount, asRecord(payload.creditCard)?.installmentCount];
  for (const candidate of candidates) {
    const n = typeof candidate === "string" ? Number(candidate) : candidate;
    if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 12) return n;
  }
  const description = typeof payload.description === "string" ? payload.description : "";
  const match = description.match(/parcela\s+\d+\s+de\s+(\d+)/i);
  if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) return Number(match[1]);
  // Asaas omits the installment fields for a single-charge credit-card payment.
  if (payload.billingType === "CREDIT_CARD" && payload.id && !payload.installment &&
      !payload.installmentNumber && !payload.installmentValue && !/parcela/i.test(description) &&
      !candidates.some(value => value != null) && interestInCents === 0) return 1;
  return null;
}

type Purchase = {
  id: string; status: string; totalInCents: number; subtotalInCents: number;
  serviceFeeInCents: number; cardInterestInCents: number; refundedInCents?: number;
  event?: { slug: string };
  payment: { provider: PaymentProvider; rawPayload: unknown; pixQrCodePayload: string | null } | null;
};
const percent = (count: number, total: number) => total ? count / total * 100 : 0;

export function summarizePaymentPurchases(orders: Purchase[]) {
  const methods = {
    pix: { count: 0, revenueInCents: 0, ticketSalesInCents: 0, rate: 0 },
    card: { count: 0, revenueInCents: 0, ticketSalesInCents: 0, rate: 0 },
    other: { count: 0, revenueInCents: 0, ticketSalesInCents: 0, rate: 0 }
  };
  const seen = new Set<string>();
  const counts = new Map<number | null, number>();
  let limit = 1;
  for (const order of orders) {
    if (order.status !== "PAID" || seen.has(order.id)) continue;
    seen.add(order.id);
    const method = extractBillingType(order.payment?.rawPayload, order.payment?.provider ?? "SIMULATED", Boolean(order.payment?.pixQrCodePayload));
    const bucket = method === "PIX" ? methods.pix : method === "CREDIT_CARD" ? methods.card : methods.other;
    const amounts = allocateOrderAmountsAfterRefund(order);
    bucket.count += 1;
    bucket.revenueInCents += amounts.totalInCents;
    bucket.ticketSalesInCents += amounts.subtotalInCents;
    limit = Math.max(limit, order.event ? getCreditCardInstallmentLimitForEvent(order.event) : DEFAULT_CREDIT_CARD_INSTALLMENT_LIMIT);
    if (method === "CREDIT_CARD") {
      const n = readPurchaseInstallments(order.payment?.rawPayload, order.cardInterestInCents);
      counts.set(n, (counts.get(n) ?? 0) + 1);
      if (n) limit = Math.max(limit, n); // Preserve historical installments above today's event limit.
    }
  }
  const totalRevenueInCents = methods.pix.revenueInCents + methods.card.revenueInCents + methods.other.revenueInCents;
  for (const method of Object.values(methods)) method.rate = percent(method.revenueInCents, totalRevenueInCents);
  const installments = Array.from({ length: limit }, (_, i) => ({
    count: counts.get(i + 1) ?? 0, installments: i + 1 as number | null,
    rate: percent(counts.get(i + 1) ?? 0, methods.card.count)
  }));
  if (counts.has(null)) installments.push({ installments: null, count: counts.get(null)!, rate: percent(counts.get(null)!, methods.card.count) });
  return { ...methods, totalRevenueInCents, installments };
}
export type PaymentPurchaseSummary = ReturnType<typeof summarizePaymentPurchases>;
