import { beforeEach, describe, expect, it, vi } from "vitest";

const { upsert, aggregate } = vi.hoisted(() => ({ upsert: vi.fn(), aggregate: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { eventPageVisit: { upsert, aggregate } } }));

import { getFeeExplanationStats, recordEventPageVisit } from "@/features/analytics/page-visit.service";

describe("visitas à explicação da taxa", () => {
  beforeEach(() => vi.clearAllMocks());

  it("conta cada abertura e mantém um visitante por dia", async () => {
    await recordEventPageVisit({ eventId: "evento", sessionKey: "visitante", pageType: "FEE_EXPLANATION" });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { eventId_pageType_sessionKey_visitedOn: expect.objectContaining({ eventId: "evento", pageType: "FEE_EXPLANATION", sessionKey: "visitante" }) },
      update: expect.objectContaining({ interactions: { increment: 1 } }),
      create: expect.objectContaining({ interactions: 1 })
    }));
  });

  it("não incrementa visitas comuns ao evento", async () => {
    await recordEventPageVisit({ eventId: "evento", sessionKey: "visitante", pageType: "PUBLIC_EVENT" });
    expect(upsert.mock.calls[0][0].update).not.toHaveProperty("interactions");
  });

  it("separa sessões únicas do total de aberturas", async () => {
    aggregate.mockResolvedValue({ _count: { id: 12 }, _sum: { interactions: 19 } });
    await expect(getFeeExplanationStats("evento")).resolves.toEqual({ visitors: 12, opens: 19 });
  });
});
