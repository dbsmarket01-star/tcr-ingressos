import { prisma } from "@/lib/prisma";
import { OrderStatus, PaymentProvider, PaymentStatus, Prisma } from "@prisma/client";
import { retryRecentUntrackedMetaPurchases } from "./meta-conversions.service";

// The provider accepts a Purchase only for an actual PAID order. We send every
// such purchase to the configured pixel: Meta, not the last UTM, determines
// whether a prior ad/lead touch merits campaign attribution.
export async function auditRecentMetaPurchases(now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const paid: Prisma.OrderWhereInput = {
    status: OrderStatus.PAID,
    totalInCents: { gt: 0 },
    payment: { is: { status: PaymentStatus.APPROVED, provider: { in: [PaymentProvider.ASAAS, PaymentProvider.MERCADO_PAGO] } } },
    paidAt: { gte: since, lte: now },
    event: { organization: { slug: "tcr-ingressos" } }
  };
  const configured: Prisma.OrderWhereInput = {
    ...paid,
    event: {
      organization: { slug: "tcr-ingressos" },
      metaPixelId: { not: null },
      metaConversionsApiToken: { not: null }
    }
  };
  const [paidTotal, configuredTotal, confirmed, pending, pendingOrders] = await Promise.all([
    prisma.order.count({ where: paid }),
    prisma.order.count({ where: configured }),
    prisma.order.count({ where: { ...configured, metaPurchaseTrackedAt: { not: null } } }),
    prisma.order.count({ where: { ...configured, metaPurchaseTrackedAt: null } }),
    prisma.order.findMany({
      where: { ...configured, metaPurchaseTrackedAt: null },
      select: { code: true },
      orderBy: { paidAt: "asc" },
      take: 20
    })
  ]);

  return {
    periodStart: since.toISOString(),
    periodEnd: now.toISOString(),
    paidTotal,
    configuredTotal,
    confirmed,
    pending,
    withoutCompleteMetaConfiguration: paidTotal - configuredTotal,
    pendingOrderCodes: pendingOrders.map((order) => order.code)
  };
}

export async function reconcileAndAuditRecentMetaPurchases(now = new Date()) {
  const retry = await retryRecentUntrackedMetaPurchases(10, now);
  const audit = await auditRecentMetaPurchases(now);
  if (audit.pending || audit.withoutCompleteMetaConfiguration || retry.errors.length) {
    console.error("[meta-capi] Conferência diária encontrou vendas sem confirmação", {
      pending: audit.pending,
      withoutCompleteMetaConfiguration: audit.withoutCompleteMetaConfiguration,
      retryErrors: retry.errors,
      pendingOrderCodes: audit.pendingOrderCodes
    });
  } else {
    console.info("[meta-capi] Conferência diária concluída", {
      paidTotal: audit.paidTotal,
      confirmed: audit.confirmed,
      withoutCompleteMetaConfiguration: audit.withoutCompleteMetaConfiguration
    });
  }
  return { retry, audit };
}
