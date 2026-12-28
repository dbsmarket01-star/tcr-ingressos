import { AdminShell } from "@/components/admin/AdminShell";
import { requirePermission } from "@/features/auth/auth.service";
import { AccountOneCutoverButton } from "./prepare-button";

export const dynamic = "force-dynamic";

export default async function AccountOneCutoverPage() {
  const admin = await requirePermission("FINANCE");
  if (admin.role !== "OWNER") throw new Error("OWNER_REQUIRED");
  return (
    <AdminShell
      title="Preparação da conta 1 do Asaas"
      description="Marco de conciliação para novas vendas da TCR"
    >
      <section className="card" style={{ maxWidth: 760 }}>
        <h2>Marco inicial da conta 1</h2>
        <p>
          Registra o saldo e os movimentos já existentes na conta antes da virada.
          Isso não cria cobranças, não transfere dinheiro e não ativa novas vendas.
        </p>
        <AccountOneCutoverButton />
      </section>
    </AdminShell>
  );
}
