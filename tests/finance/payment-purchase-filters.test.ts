import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ findMany: vi.fn(), groupBy: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { order: mocks } }));
vi.mock("@/features/orders/order.service", () => ({ expirePendingOrders: vi.fn() }));
import { getOrdersSummary } from "@/features/orders/order.admin.service";
beforeEach(() => { mocks.findMany.mockReset().mockResolvedValue([]); mocks.groupBy.mockReset().mockResolvedValue([]); });
it("uses the exact paid period, event, organization, search and viewer scope without pagination", async () => {
  const summary = await getOrdersSummary({ startDate: "2026-12-29", endDate: "2026-12-29", status: "PAID", eventId: "event1", search: "Ana" }, "org1", ["event1"]);
  const query = mocks.findMany.mock.calls[0][0];
  expect(query.where).toMatchObject({ status: "PAID", eventId: "event1", event: { organizationId: "org1", id: { in: ["event1"] } } });
  expect(query.where.AND[0].paidAt).toEqual({ gte: new Date("2026-12-29T03:00:00Z"), lte: new Date("2026-12-30T02:59:59.999Z") });
  expect(query.where.AND[1].OR).toContainEqual({ customer: { name: { contains: "Ana", mode: "insensitive" } } });
  expect(query.take).toBeUndefined(); expect(summary.paymentMethods.card.count).toBe(0);
});
it("keeps pending/refunded selections out of paid-purchase distribution", async () => {
  mocks.findMany.mockResolvedValue([{ id: "pending", status: "PENDING_PAYMENT", totalInCents: 100, subtotalInCents: 100, serviceFeeInCents: 0, cardInterestInCents: 0, refundedInCents: 0, discountInCents: 0, pixDiscountInCents: 0, payment: { provider: "ASAAS", rawPayload: { billingType: "PIX" }, pixQrCodePayload: null } }]);
  const summary = await getOrdersSummary({ status: "PENDING_PAYMENT" }, "org1");
  expect(summary.paymentMethods.pix.count).toBe(0);
});
