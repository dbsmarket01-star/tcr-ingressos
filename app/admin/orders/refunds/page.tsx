import { AdminShell } from "@/components/admin/AdminShell";
import { RefundAuditPanel } from "@/components/admin/RefundAuditPanel";
import {
  requirePermission,
  getAdminAllowedEventIds,
} from "@/features/auth/auth.service";
import { notFound } from "next/navigation";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export default async function Page() {
  const admin = await requirePermission("ORDERS");
  if (admin.role !== "OWNER" || getAdminAllowedEventIds(admin)) notFound();
  return (
    <AdminShell
      title="Conciliação de estornos"
      description="Confere estornos integrais concluídos desde 01/11/2026. Não solicita novos reembolsos ao Asaas."
    >
      <RefundAuditPanel />
    </AdminShell>
  );
}
