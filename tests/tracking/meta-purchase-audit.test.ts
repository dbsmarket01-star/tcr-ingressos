import { beforeEach, describe, expect, it, vi } from "vitest";

const { count, findMany, retry } = vi.hoisted(() => ({
  count: vi.fn(), findMany: vi.fn(), retry: vi.fn()
}));
vi.mock("@/lib/prisma", () => ({ prisma: { order: { count, findMany } } }));
vi.mock("@/features/tracking/meta-conversions.service", () => ({ retryRecentUntrackedMetaPurchases: retry }));

import { auditRecentMetaPurchases, reconcileAndAuditRecentMetaPurchases } from "@/features/tracking/meta-purchase-audit.service";

beforeEach(() => {
  vi.clearAllMocks();
  count.mockResolvedValueOnce(12).mockResolvedValueOnce(11).mockResolvedValueOnce(9)
    .mockResolvedValueOnce(2);
  findMany.mockResolvedValue([{ code: "ING-PENDING" }]);
  retry.mockResolvedValue({ checked: 1, sent: 0, errors: ["ING-PENDING"] });
});

describe("daily Meta Purchase audit", () => {
  it("counts actual paid orders, including old orders paid recently", async () => {
    const now = new Date("2026-12-04T12:00:00Z");
    expect(await auditRecentMetaPurchases(now)).toEqual({
      periodStart: "2026-11-27T12:00:00.000Z",
      periodEnd: "2026-12-04T12:00:00.000Z",
      paidTotal: 12, configuredTotal: 11, confirmed: 9,
      pending: 2, withoutCompleteMetaConfiguration: 1,
      pendingOrderCodes: ["ING-PENDING"]
    });
    const allPaidFilter = count.mock.calls[0][0].where;
    expect(allPaidFilter.status).toBe("PAID");
    expect(allPaidFilter.totalInCents).toEqual({ gt: 0 });
    expect(allPaidFilter.payment.is.status).toBe("APPROVED");
    expect(allPaidFilter.event.organization.slug).toBe("tcr-ingressos");
    const pendingFilter = count.mock.calls[3][0].where;
    expect(pendingFilter.createdAt).toBeUndefined();
    expect(pendingFilter.paidAt.gte).toEqual(new Date("2026-11-27T12:00:00Z"));
    expect(pendingFilter.metaPurchaseTrackedAt).toBeNull();
  });

  it("retries before reporting and logs remaining exceptions", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await reconcileAndAuditRecentMetaPurchases(new Date("2026-12-04T12:00:00Z"));
    expect(retry).toHaveBeenCalledWith(10, new Date("2026-12-04T12:00:00Z"));
    expect(result.audit.pending).toBe(2);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("Conferência diária"), expect.objectContaining({ withoutCompleteMetaConfiguration: 1 }));
    spy.mockRestore();
  });
});
