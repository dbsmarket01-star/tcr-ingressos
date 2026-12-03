import { AdminShell } from "@/components/admin/AdminShell";
import { RefundAuditPanel } from "@/components/admin/RefundAuditPanel";
import {
  requirePermission,
  getAdminAllowedEventIds,
} from "@/features/auth/auth.service";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export default async function Page() {
  const admin = await requirePermission("ORDERS");
  if (admin.role !== "OWNER" || getAdminAllowedEventIds(admin)) notFound();
  const scope = { provider: "ASAAS" as const, order: { event: { organization: { slug: "tcr-ingressos" } } } };
  const [uncheckedPaid, exceptionCount, exceptions] = await Promise.all([
    prisma.payment.count({ where: { ...scope, order: { ...scope.order, status: "PAID" }, refundLastCheckedAt: null } }),
    prisma.payment.count({ where: { ...scope, refundReconcileError: { not: null }, NOT: { refundReconcileError: "LEGACY_PROVIDER_ACCOUNT_CONFIRMED" } } }),
    prisma.payment.findMany({
      where: { ...scope, refundReconcileError: { not: null }, NOT: { refundReconcileError: "LEGACY_PROVIDER_ACCOUNT_CONFIRMED" } },
      orderBy: { refundLastCheckedAt: "desc" },
      take: 20,
      select: { refundReconcileError: true, order: { select: { code: true, event: { select: { title: true } } } } },
    }),
  ]);
  return (
    <AdminShell
      title="Conciliação de estornos"
      description="Confere estornos integrais concluídos desde 01/11/2026. Não solicita novos reembolsos ao Asaas."
    >
      <section style={{ padding: 20, border: "1px solid #e6d4a5", borderRadius: 16, background: "#fffaf0", marginBottom: 20 }} aria-label="Situação da conciliação automática">
        <h2 style={{ margin: "0 0 8px" }}>Situação da conciliação automática</h2>
        <p style={{ margin: "0 0 8px" }}><strong>{uncheckedPaid}</strong> pedidos pagos ainda não conferidos; <strong>{exceptionCount}</strong> pendências identificadas para revisão. Uma pendência não deve ser considerada estorno conciliado.</p>
        {exceptions.length > 0 && <details><summary>Ver últimas pendências</summary><ul>{exceptions.map((payment) => <li key={payment.order.code}>{payment.order.code} — {payment.order.event.title} — {payment.refundReconcileError}</li>)}</ul></details>}
      </section>
      <RefundAuditPanel />
    </AdminShell>
  );
}
