import { NextResponse } from "next/server";
import { getMaintenanceOrganizationForRequest } from "@/features/maintenance/maintenance-organization";
import { reconcileAsaasRefundBatch } from "@/features/payments/asaas-refund.service";
export const dynamic = "force-dynamic";
export const preferredRegion = "gru1";
export const maxDuration = 120;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "Nao autorizado" }, { status: 401 });
  if (process.env.ASAAS_REFUND_RECONCILIATION_ENABLED !== "1")
    return NextResponse.json(
      { skipped: true, reason: "awaiting_initial_audit" },
      { headers: { "Cache-Control": "no-store" } },
    );
  const organization = await getMaintenanceOrganizationForRequest(request);
  if (!organization || organization.slug !== "tcr-ingressos")
    return NextResponse.json(
      { error: "Operacao nao habilitada" },
      { status: 403 },
    );
  const result = await reconcileAsaasRefundBatch(organization.id);
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
