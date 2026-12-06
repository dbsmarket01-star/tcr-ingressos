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
    ticketPotentialInCents: sum.ticketPotentialInCents + row.ticketPotentialInCents,
    feePotentialInCents: sum.feePotentialInCents + row.feePotentialInCents,
    potentialInCents: sum.potentialInCents + row.potentialInCents
  }), { people: 0, orders: 0, admissions: 0, ticketPotentialInCents: 0, feePotentialInCents: 0, potentialInCents: 0 });
  const ticketsOnly = admin.role === "SALES_VIEWER";
  const money = (value: number) => (value / 100).toFixed(2).replace(".", ",");
  const headers = ["Evento", "Contatos sem compra", "Pedidos encerrados", "Ingressos potenciais", ...(!ticketsOnly ? ["Ingressos não convertidos (R$)", "Taxas potenciais (R$)", "Total potencial (R$)"] : [])];
  const data = rows.map((row) => [row.eventTitle, row.people, row.orders, row.admissions, ...(!ticketsOnly ? [money(row.ticketPotentialInCents), money(row.feePotentialInCents), money(row.potentialInCents)] : [])]);
  data.push(["TOTAL", totals.people, totals.orders, totals.admissions, ...(!ticketsOnly ? [money(totals.ticketPotentialInCents), money(totals.feePotentialInCents), money(totals.potentialInCents)] : [])]);
  const lines = [
    ["Pedidos não convertidos até agora", `Pedidos criados de ${filters.startDate || "início"} a ${filters.endDate || "hoje"} (Brasília)`],
    ["Critério", "Pedido encerrado sem pagamento; sem compra posterior com mesmo CPF, telefone ou e-mail no evento; último pedido define ingressos e valor; pagamentos pendentes excluídos"],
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
