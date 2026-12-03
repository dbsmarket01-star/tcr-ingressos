import { DateTime } from "luxon";
export type RefundCharge = {
  id?: string;
  externalReference?: string;
  installment?: string;
  status?: string;
  value?: number;
  refunds?: {
    status?: string;
    value?: number;
    dateCreated?: string;
    effectiveDate?: string;
    refundedSplits?: { id?: string; value?: number; done?: boolean }[];
  }[];
};
export function asaasRefundDate(value?: string) {
  if (!value) return null;
  const parsed = DateTime.fromISO(value.replace(" ", "T"), {
    zone: "America/Sao_Paulo",
  });
  return parsed.isValid ? parsed.toJSDate() : null;
}
export function evaluateAsaasRefund(
  charges: RefundCharge[],
  order: { code: string; totalInCents: number; externalId: string },
  period?: { from: Date; to: Date },
) {
  const cents = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.round(value * 100)
      : null;
  const review = (reason: string) => ({
    eligible: false as const,
    reason,
    amountInCents: 0,
    refundedAt: null,
    charges: [] as {
      id: string;
      amountInCents: number;
      refundedAt: Date;
      dateSource: string;
      splitRefundInCents: number;
    }[],
  });
  if (!charges.length || !charges.some((c) => c.id === order.externalId))
    return review("LINKED_PAYMENT_MISSING");
  if (new Set(charges.map((c) => c.id)).size !== charges.length)
    return review("DUPLICATE_PAYMENT");
  const anchor = charges.find((c) => c.id === order.externalId)!;
  if (
    charges.some(
      (c) =>
        !c.id ||
        c.externalReference !== order.code ||
        (charges.length > 1 &&
          (!anchor.installment || c.installment !== anchor.installment)),
    )
  )
    return review("UNSAFE_ORDER_LINK");
  if (charges.some((c) => String(c.status).includes("CHARGEBACK")))
    return review("CHARGEBACK_REQUIRES_REVIEW");
  const gross = charges.reduce((sum, c) => sum + (cents(c.value) ?? NaN), 0);
  // The provider's rounded installments can differ by cents from the local
  // order total. Keep the actual refunded amount in the audit record below.
  if (!Number.isFinite(gross) || Math.abs(gross - order.totalInCents) > 99)
    return review("CHARGE_ORDER_AMOUNT_MISMATCH");
  const items = [];
  for (const charge of charges) {
    const done = (charge.refunds ?? []).filter((r) => r.status === "DONE");
    if (!done.length) continue;
    const dates = done.map((r) =>
      asaasRefundDate(r.effectiveDate ?? r.dateCreated),
    );
    if (dates.some((d) => !d)) return review("REFUND_DATE_MISSING");
    const amount = done.reduce((sum, r) => sum + (cents(r.value) ?? NaN), 0);
    if (
      !Number.isFinite(amount) ||
      amount > (cents(charge.value) ?? 0) ||
      amount <= 0
    )
      return review("PARTIAL_OR_INCONSISTENT_REFUND");
    const refundedAt = new Date(Math.max(...dates.map((d) => d!.getTime())));
    items.push({
      id: charge.id!,
      amountInCents: amount,
      refundedAt,
      dateSource: done.every((r) => r.effectiveDate)
        ? "ASAAS_EFFECTIVE_DATE"
        : "ASAAS_DONE_DATE_CREATED",
      splitRefundInCents: done.reduce(
        (sum, r) =>
          sum +
          (r.refundedSplits ?? [])
            .filter((s) => s.done === true)
            .reduce((n, s) => n + (cents(s.value) ?? 0), 0),
        0,
      ),
    });
  }
  if (!items.length)
    return review(
      charges.some((c) => c.refunds?.length || c.status === "REFUNDED")
        ? "REFUND_NOT_COMPLETED"
        : "NO_COMPLETED_REFUND",
    );
  const refundedAt = new Date(
    Math.max(...items.map((i) => i.refundedAt.getTime())),
  );
  if (period && (refundedAt < period.from || refundedAt > period.to))
    return review("OUTSIDE_REFUND_PERIOD");
  const amountInCents = items.reduce((n, i) => n + i.amountInCents, 0);
  if (amountInCents > gross) return review("REFUND_EXCEEDS_ORDER");
  if (amountInCents < gross)
    return review("PARTIAL_REFUND_REQUIRES_REVIEW");
  return {
    eligible: true as const,
    reason: null,
    full: true,
    amountInCents: order.totalInCents,
    providerAmountInCents: amountInCents,
    roundingAdjustmentInCents: amountInCents - order.totalInCents,
    refundedAt,
    charges: items,
  };
}
