import { beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique, findMany, update } = vi.hoisted(() => ({
  findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn()
}));
vi.mock("@/lib/prisma", () => ({ prisma: { order: { findUnique, findMany, update } } }));
vi.mock("@/features/email/email.service", () => ({ createPublicOrderUrl: vi.fn(() => "https://tcringressos.com.br/pedido/teste") }));

import { retryRecentUntrackedMetaPurchases, trackMetaPurchaseForPaidOrder } from "@/features/tracking/meta-conversions.service";

const order = {
  id: "order-1", code: "ING-TEST", status: "PAID", metaPurchaseTrackedAt: null,
  paidAt: new Date("2026-12-04T12:00:00Z"), updatedAt: new Date("2026-12-04T12:00:00Z"),
  totalInCents: 10000, currency: "BRL", landingPage: null,
  customer: { id: "customer-1", email: "buyer@example.com", phone: null },
  payment: { provider: "ASAAS", status: "APPROVED" },
  event: { title: "Show", slug: "show", metaPixelId: "123", metaConversionsApiToken: "token", metaTestEventCode: null,
    organization: { name: "TCR", publicDomain: "tcringressos.com.br" } },
  items: [{ lotId: "lot-1", quantity: 1, totalInCents: 9000, serviceFeeInCents: 1000, lot: { name: "Pista" } }]
};

beforeEach(() => {
  vi.clearAllMocks();
  findUnique.mockResolvedValue(order);
  findMany.mockResolvedValue([{ id: order.id, code: order.code }]);
  update.mockResolvedValue(order);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ events_received: 1 }) }));
});

describe("Meta Purchase retry", () => {
  it("marks paid sale sent only after Meta confirms receipt", async () => {
    expect(await trackMetaPurchaseForPaidOrder(order.id)).toEqual({ tracked: true });
    const payload = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(payload.data[0]).toMatchObject({ event_name: "Purchase", event_id: order.code,
      custom_data: { order_id: order.code, content_ids: ["show"] } });
    expect(payload.data[0].user_data.external_id).toMatch(/^[a-f0-9]{64}$/);
    expect(update).toHaveBeenCalledWith({ where: { id: order.id }, data: { metaPurchaseTrackedAt: expect.any(Date) } });
  });

  it("does not mark sent when Meta accepts HTTP but no event", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ events_received: 0 }) }));
    await expect(trackMetaPurchaseForPaidOrder(order.id)).rejects.toThrow("não confirmou");
    expect(update).not.toHaveBeenCalled();
  });

  it("does not send free or simulated paid orders as purchases", async () => {
    findUnique.mockResolvedValueOnce({ ...order, totalInCents: 0, payment: { provider: "SIMULATED", status: "APPROVED" } });
    expect(await trackMetaPurchaseForPaidOrder(order.id)).toEqual({ tracked: false, reason: "not_needed" });
    expect(fetch).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("retries only recent paid orders with both Meta credentials", async () => {
    expect(await retryRecentUntrackedMetaPurchases(10, new Date("2026-12-04T13:00:00Z")))
      .toEqual({ checked: 1, sent: 1, errors: [] });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: "PAID", metaPurchaseTrackedAt: null,
        totalInCents: { gt: 0 },
        payment: { is: { status: "APPROVED", provider: { in: ["ASAAS", "MERCADO_PAGO"] } } },
        event: { metaPixelId: { not: null }, metaConversionsApiToken: { not: null } }
      }), take: 10
    }));
    expect(findMany.mock.calls[0][0].where).not.toHaveProperty("createdAt");
  });

  it("records retry failure without marking an unpaid or unconfirmed purchase", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => "invalid" }));
    expect(await retryRecentUntrackedMetaPurchases(10, new Date("2026-12-04T13:00:00Z")))
      .toEqual({ checked: 1, sent: 0, errors: [order.code] });
    expect(update).not.toHaveBeenCalled();
  });
});
