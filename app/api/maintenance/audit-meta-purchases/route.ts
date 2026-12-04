import { NextResponse } from "next/server";
import { reconcileAndAuditRecentMetaPurchases } from "@/features/tracking/meta-purchase-audit.service";

export const dynamic = "force-dynamic";
export const preferredRegion = "gru1";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const result = await reconcileAndAuditRecentMetaPurchases();
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[meta-capi] Falha na conferência diária", error);
    return NextResponse.json({ ok: false, error: "Falha na conferência diária." }, { status: 500 });
  }
}
