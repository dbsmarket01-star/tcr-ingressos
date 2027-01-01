import { isValidCpf, onlyDocumentDigits } from "@/lib/document-validation";

export type CustomerPurchase = {
  customerId: string;
  customer: { document: string | null };
  status: string;
  paidAt: Date | null;
  subtotalInCents: number;
  totalInCents: number;
  refundedInCents: number;
};

// Callers must scope both lists to the same organization and permitted events.
// CPF is the checkout's validated buyer identity. Never merge by name, phone or
// shared email; records without a valid CPF retain their own customerId.
export function buyerKey(order: CustomerPurchase) {
  return isValidCpf(order.customer.document)
    ? `cpf:${onlyDocumentDigits(order.customer.document)}`
    : `customer:${order.customerId}`;
}

export function isPurchase(order: CustomerPurchase) {
  return order.status === "PAID" && order.paidAt !== null &&
    order.subtotalInCents > 0 && order.totalInCents > order.refundedInCents;
}

export function computeCustomerBreakdown(orders: CustomerPurchase[], earlierOrders: CustomerPurchase[]) {
  const previousBuyers = new Set(earlierOrders.filter(isPurchase).map(buyerKey));
  const counts = new Map<string, number>();
  for (const order of orders) {
    if (!isPurchase(order)) continue;
    const key = buyerKey(order);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const recurringCustomers = [...counts].filter(([key, count]) => count > 1 || previousBuyers.has(key)).length;
  // Mutually exclusive segments: a first-time buyer who buys again during the
  // selected period belongs to recurring, not both slices of the customer chart.
  const newCustomers = counts.size - recurringCustomers;
  const rate = (count: number) => counts.size ? Number((count / counts.size * 100).toFixed(2)) : 0;
  return {
    uniqueCustomers: counts.size,
    newCustomers,
    recurringCustomers,
    newCustomerRate: rate(newCustomers),
    recurringCustomerRate: rate(recurringCustomers)
  };
}
