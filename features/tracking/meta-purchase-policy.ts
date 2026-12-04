type PurchaseCandidate = {
  status: string;
  totalInCents: number;
  payment?: { status: string; provider: string } | null;
};

export function isRealPaidPurchase(order: PurchaseCandidate) {
  return order.status === "PAID" && order.totalInCents > 0 &&
    order.payment?.status === "APPROVED" &&
    (order.payment.provider === "ASAAS" || order.payment.provider === "MERCADO_PAGO");
}
