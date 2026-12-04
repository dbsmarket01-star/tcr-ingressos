import { NextResponse } from "next/server";
import { retryRecentUntrackedMetaPurchases } from "@/features/tracking/meta-conversions.service";

export const dynamic = "force-dynamic";
export const preferredRegion = "gru1";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const result = await retryRecentUntrackedMetaPurchases();
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[meta-capi] Falha na manutenção de Purchase", error);
    return NextResponse.json({ ok: false, error: "Falha na manutenção." }, { status: 500 });
  }
}
