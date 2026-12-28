import { PaymentProvider, PaymentStatus } from "@prisma/client";
import { getAsaasProvider } from "@/features/payments/payment-provider";
import type { AsaasPaymentStatusResponse } from "@/features/payments/payment-provider";
import { getAsaasScopesForRecovery, getPaymentProviderNameForOrganization } from "@/features/payments/payment-organization-config";

type ExpiringOrder = {
  code: string;
  createdAt?: Date;
  expiresAt: Date | null;
  payment: {
    provider: PaymentProvider;
    status: PaymentStatus;
    externalId: string | null;
    asaasAccountScope?: string | null;
  } | null;
  event: {
    organization: { id?: string | null; slug?: string | null; name?: string | null } | null;
  };
};

function isClosedAsaasCharge(charge: AsaasPaymentStatusResponse) {
  return ["DELETED", "CANCELED", "CANCELLED"].includes(charge.status?.toUpperCase() || "");
}

async function closeUnpaidPix(asaas: ReturnType<typeof getAsaasProvider>, charge: AsaasPaymentStatusResponse) {
  if (isClosedAsaasCharge(charge)) return true;
  const status = charge.status?.toUpperCase();
  if (!charge.id || (status !== "PENDING" && status !== "OVERDUE") ||
      charge.billingType !== "PIX" || charge.installment || charge.installmentCount) return false;
  await asaas.deletePayment(charge.id);
  return true;
}

function isUnpaidCardCharge(charge: AsaasPaymentStatusResponse) {
  return charge.billingType === "CREDIT_CARD" && ["PENDING", "OVERDUE"].includes(charge.status?.toUpperCase() || "");
}

/** A failed provider call must leave the reservation in place, never release it. */
async function paymentAllowsOrderClosure(order: ExpiringOrder, now: Date, manual: boolean): Promise<boolean> {
  if (!order.payment || order.payment.status === PaymentStatus.APPROVED) return false;

  const organization = order.event.organization;
  const configuredProvider = getPaymentProviderNameForOrganization(organization);
  const externalId = order.payment.externalId;

  // A simulated test reference is not payable outside the application.
  if (externalId && order.payment.provider === PaymentProvider.SIMULATED &&
      configuredProvider === "SIMULATED" && externalId.startsWith("sim_")) return true;
  // A real external charge from another provider cannot be safely canceled here.
  if (externalId && order.payment.provider !== PaymentProvider.ASAAS) return false;
  if (order.payment.provider === PaymentProvider.ASAAS && !externalId) return false;

  if (externalId) {
    const asaas = getAsaasProvider(organization, order.payment.asaasAccountScope);
    const remote = await asaas.getPayment(externalId);
    // On TCR, an unpaid card charge does not keep inventory indefinitely. The
    // provider charge remains traceable; a later approval is paid but reviewed
    // without issuing tickets or consuming an already released reservation.
    if (organization?.slug === "tcr-ingressos" && isUnpaidCardCharge(remote)) return true;
    return closeUnpaidPix(asaas, { ...remote, id: externalId });
  }

  if (configuredProvider === "ASAAS") {
    // Allow an in-flight payment creation to finish before searching by the
    // immutable order reference. An unlinked charge must never be released.
    if (manual ? (!order.createdAt || now.getTime() - order.createdAt.getTime() < 2 * 60_000)
      : (!order.expiresAt || now.getTime() - order.expiresAt.getTime() < 2 * 60_000)) return false;
    const matches = [];
    for (const scope of getAsaasScopesForRecovery(organization)) {
      const asaas = getAsaasProvider(organization, scope);
      const charges = await asaas.findPaymentsByOrderCode(order.code);
      if (charges.length) matches.push({ asaas, charges });
    }
    if (matches.length > 1) return false;
    const asaas = matches[0]?.asaas;
    const charges = matches[0]?.charges || [];
    if (!asaas) return true;
    // Several charges may be one card installment plan or an ambiguous
    // duplicate payment. Neither can be automatically released.
    if (charges.length > 1) return charges.every(charge =>
      isClosedAsaasCharge(charge) || (organization?.slug === "tcr-ingressos" && isUnpaidCardCharge(charge)));
    if (charges.length === 1) return organization?.slug === "tcr-ingressos" && isUnpaidCardCharge(charges[0])
      ? true
      : closeUnpaidPix(asaas, charges[0]);
    return true;
  }

  return configuredProvider === "SIMULATED";
}

/** Manual cancellation can occur before expiry, but not during charge creation. */
export function paymentAllowsManualCancellation(order: ExpiringOrder, now: Date): Promise<boolean> {
  return paymentAllowsOrderClosure(order, now, true);
}

export function paymentAllowsOrderExpiration(order: ExpiringOrder, now: Date): Promise<boolean> {
  return paymentAllowsOrderClosure(order, now, false);
}
