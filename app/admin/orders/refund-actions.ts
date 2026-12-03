"use server";
import {
  requirePermission,
  getAdminAllowedEventIds,
} from "@/features/auth/auth.service";
import { prisma } from "@/lib/prisma";
import {
  reconcileAsaasRefund,
  inspectAsaasRefund,
} from "@/features/payments/asaas-refund.service";
import { fetchAsaasRefundPage } from "@/features/payments/asaas-refund-source";
async function refundOwner() {
  const admin = await requirePermission("ORDERS");
  if (admin.role !== "OWNER" || getAdminAllowedEventIds(admin))
    throw Error("Apenas proprietario com acesso integral.");
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: admin.organizationId },
    select: { id: true, slug: true, name: true },
  });
  if (org.slug !== "tcr-ingressos") throw Error("Operacao nao habilitada.");
  return org;
}
export async function refundAuditOrders(codes: string[] = []) {
  if(codes.length > 200 || codes.some(c=>!/^ING-[A-Z0-9-]+$/.test(c))) throw Error("Codigos invalidos.");
  const org = await refundOwner();
  return prisma.payment.findMany({
    where: { provider: "ASAAS", order: { event: { organizationId: org.id }, ...(codes.length ? {code:{in:codes}} : {}) } },
    select: {
      id: true,
      externalId: true,
      order: {
        select: {
          code: true,
          totalInCents: true,
          status: true,
          refundedInCents: true,
          event: { select: { title: true } },
        },
      },
    },
  });
}
export async function refundAuditPage(offset: number) {
  const org = await refundOwner();
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
    throw Error("Pagina invalida.");
  const page = await fetchAsaasRefundPage(org, offset);
  const linked = await prisma.payment.findMany({
    where: {
      provider: "ASAAS",
      order: { event: { organizationId: org.id } },
      OR: [
        { externalId: { in: page.data.flatMap((c) => (c.id ? [c.id] : [])) } },
        {
          order: {
            code: {
              in: page.data.flatMap((c) =>
                c.externalReference ? [c.externalReference] : [],
              ),
            },
          },
        },
      ],
    },
    select: { externalId: true, order: { select: { code: true } } },
  });
  const ids = new Set(linked.map((p) => p.externalId)),
    codes = new Set(linked.map((p) => p.order.code));
  // Provider customer data and credentials never leave the server.
  return {
    hasMore: page.hasMore,
    data: page.data
      .filter(
        (c) => ids.has(c.id ?? null) || codes.has(c.externalReference ?? ""),
      )
      .map((c) => ({
        id: c.id,
        externalReference: c.externalReference,
        installment: c.installment,
        status: c.status,
        value: c.value,
        refunds: c.refunds?.map((r) => ({
          status: r.status,
          value: r.value,
          dateCreated: r.dateCreated,
          effectiveDate: r.effectiveDate,
          refundedSplits: r.refundedSplits?.map((s) => ({
            value: s.value,
            done: s.done,
          })),
        })),
      })),
  };
}
export async function confirmRefundCandidate(paymentId: string) {
  const org = await refundOwner();
  const evidence = await inspectAsaasRefund(paymentId, org.id, {
    from: new Date("2026-11-01T00:00:00-03:00"),
    to: new Date(),
  });
  return { paymentId, decision: evidence.decision };
}
export async function synchronizeRefund(paymentId: string) {
  const org = await refundOwner();
  const result = await reconcileAsaasRefund(paymentId, org.id, {
    from: new Date("2026-11-01T00:00:00-03:00"),
    to: new Date(),
  });
  return {
    paymentId,
    applied: result.applied,
    reason: result.reason,
    canceledTickets: result.canceledTickets,
    releasedQuantity: result.releasedQuantity,
  };
}
