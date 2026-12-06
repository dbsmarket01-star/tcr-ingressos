import { NextResponse } from "next/server";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getLostOpportunities } from "@/features/orders/lost-opportunities";

export const dynamic = "force-dynamic";

function csv(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

export async function GET(request: Request) {
  const admin = await requirePermission("ORDERS");
  const url = new URL(request.url);
  const filters = Object.fromEntries(
    ["eventId", "startDate", "endDate", "city", "state", "eventActivity"].map((name) => [name, url.searchParams.get(name) || undefined])
  );
  const rows = await getLostOpportunities(filters, admin.organizationId, getAdminAllowedEventIds(admin));
  const totals = rows.reduce((sum, row) => ({
    people: sum.people + row.people,
    orders: sum.orders + row.orders,
    admissions: sum.admissions + row.admissions,
    potentialInCents: sum.potentialInCents + row.potentialInCents
  }), { people: 0, orders: 0, admissions: 0, potentialInCents: 0 });
  const ticketsOnly = admin.role === "SALES_VIEWER";
  const headers = ["Evento", "Pessoas sem compra", "Pedidos não pagos", "Ingressos potenciais", ...(!ticketsOnly ? ["Valor potencial com taxas (R$)"] : [])];
  const data = rows.map((row) => [row.eventTitle, row.people, row.orders, row.admissions, ...(!ticketsOnly ? [(row.potentialInCents / 100).toFixed(2).replace(".", ",")] : [])]);
  data.push(["TOTAL", totals.people, totals.orders, totals.admissions, ...(!ticketsOnly ? [(totals.potentialInCents / 100).toFixed(2).replace(".", ",")] : [])]);
  const lines = [
    ["Oportunidades perdidas", `Pedidos criados de ${filters.startDate || "início"} a ${filters.endDate || "hoje"} (Brasília)`],
    ["Critério", "Pessoa sem compra paga no mesmo evento; último pedido não pago define ingressos e valor"],
    [],
    headers,
    ...data
  ];
  const content = `\uFEFF${lines.map((line) => line.map(csv).join(";")).join("\r\n")}\r\n`;
  return new NextResponse(content, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="oportunidades-perdidas-${new Date().toISOString().slice(0, 10)}.csv"`
    }
  });
}
