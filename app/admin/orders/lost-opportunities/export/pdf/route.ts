import { NextResponse } from "next/server";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getLostOpportunities } from "@/features/orders/lost-opportunities";
import { buildLostOpportunitiesPdf } from "@/features/reports/lost-opportunities-pdf";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await requirePermission("ORDERS");
  const url = new URL(request.url);
  const filters = Object.fromEntries(
    ["eventId", "startDate", "endDate", "city", "state", "eventActivity"].map((name) => [name, url.searchParams.get(name) || undefined])
  );
  const rows = await getLostOpportunities(filters, admin.organizationId, getAdminAllowedEventIds(admin));
  const pdf = buildLostOpportunitiesPdf({
    rows,
    startDate: filters.startDate,
    endDate: filters.endDate,
    eventLabel: filters.eventId ? (rows[0]?.eventTitle || "Evento selecionado") : "Todos os eventos",
    ticketsOnly: admin.role === "SALES_VIEWER"
  });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="pedidos-nao-convertidos-${new Date().toISOString().slice(0, 10)}.pdf"`
    }
  });
}
