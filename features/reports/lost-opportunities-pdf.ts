import { formatCurrency } from "@/lib/format";
import type { LostOpportunityRow } from "@/features/orders/lost-opportunities";

type ReportInput = {
  rows: LostOpportunityRow[];
  startDate?: string;
  endDate?: string;
  eventLabel?: string;
  ticketsOnly?: boolean;
  generatedAt?: Date;
};

function safe(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\\()]/g, "\\$&")
    .replace(/[^\x20-\x7E]/g, " ");
}

function text(x: number, y: number, value: unknown, size = 8, bold = false, color = "0.08 0.17 0.16 rg", max = 100) {
  return `${color}\nBT /F${bold ? 2 : 1} ${size} Tf ${x} ${y} Td (${safe(value).slice(0, max)}) Tj ET`;
}

function rect(x: number, y: number, width: number, height: number, color: string) {
  return `${color}\n${x} ${y} ${width} ${height} re f`;
}

function pageHeader(commands: string[], page: number, pages: number, label: string) {
  commands.push(rect(0, 535, 842, 60, "0.00 0.29 0.23 rg"));
  commands.push(text(32, 566, "Pedidos nao convertidos ate agora", 17, true, "1 1 1 rg"));
  commands.push(text(32, 548, label, 8, false, "0.86 0.96 0.91 rg", 145));
  commands.push(text(766, 566, `Pagina ${page}/${pages}`, 8, true, "1 1 1 rg"));
}

function metric(commands: string[], x: number, label: string, value: string) {
  commands.push(rect(x, 463, 148, 53, "0.95 0.98 0.97 rg"));
  commands.push(text(x + 10, 495, label, 7.3, true, "0.27 0.39 0.37 rg", 30));
  commands.push(text(x + 10, 476, value, 12, true));
}

function tableHeader(commands: string[], y: number, ticketsOnly: boolean) {
  commands.push(rect(30, y - 18, 782, 25, "0.88 0.94 0.91 rg"));
  const green = "0.15 0.31 0.27 rg";
  commands.push(text(40, y - 9, "Evento", 7.4, true, green));
  commands.push(text(300, y - 9, "Contatos", 7.4, true, green));
  commands.push(text(365, y - 9, "Pedidos", 7.4, true, green));
  commands.push(text(425, y - 9, "Ingressos", 7.4, true, green));
  if (!ticketsOnly) {
    commands.push(text(505, y - 9, "Ingressos (R$)", 7.4, true, green));
    commands.push(text(615, y - 9, "Taxas (R$)", 7.4, true, green));
    commands.push(text(713, y - 9, "Total (R$)", 7.4, true, green));
  }
}

function tableRow(commands: string[], row: LostOpportunityRow, y: number, index: number, ticketsOnly: boolean) {
  commands.push(rect(30, y - 25, 782, 30, index % 2 ? "0.975 0.99 0.982 rg" : "1 1 1 rg"));
  commands.push(text(40, y - 12, row.eventTitle, 7.6, true, undefined, 52));
  commands.push(text(305, y - 12, row.people, 8, true));
  commands.push(text(370, y - 12, row.orders, 8, true));
  commands.push(text(430, y - 12, row.admissions, 8, true));
  if (!ticketsOnly) {
    commands.push(text(505, y - 12, formatCurrency(row.ticketPotentialInCents), 7.5, true, undefined, 21));
    commands.push(text(615, y - 12, formatCurrency(row.feePotentialInCents), 7.5, true, undefined, 19));
    commands.push(text(713, y - 12, formatCurrency(row.potentialInCents), 7.5, true, undefined, 19));
  }
}

function pdfFromPages(pages: string[]) {
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"
  ];
  const pageNumbers: number[] = [];
  for (const content of pages) {
    const contentObject = objects.length + 1;
    objects.push(`<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`);
    const pageObject = objects.length + 1;
    pageNumbers.push(pageObject);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`);
  }
  objects[1] = `<< /Type /Pages /Kids [${pageNumbers.map((number) => `${number} 0 R`).join(" ")}] /Count ${pageNumbers.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "utf8");
}

export function buildLostOpportunitiesPdf({
  rows, startDate, endDate, eventLabel, ticketsOnly = false, generatedAt = new Date()
}: ReportInput) {
  const totals = rows.reduce((sum, row) => ({
    people: sum.people + row.people,
    orders: sum.orders + row.orders,
    admissions: sum.admissions + row.admissions,
    tickets: sum.tickets + row.ticketPotentialInCents,
    fees: sum.fees + row.feePotentialInCents
  }), { people: 0, orders: 0, admissions: 0, tickets: 0, fees: 0 });
  const period = `Pedidos de ${startDate || "inicio"} a ${endDate || "hoje"} (Brasilia)`;
  const label = `${period} | ${eventLabel || "Todos os eventos"}`;
  const chunks: LostOpportunityRow[][] = [];
  for (let index = 0; index < rows.length; index += 10) chunks.push(rows.slice(index, index + 10));
  if (!chunks.length) chunks.push([]);
  const pages = chunks.map((chunk, pageIndex) => {
    const commands: string[] = [];
    pageHeader(commands, pageIndex + 1, chunks.length, label);
    if (pageIndex === 0) {
      metric(commands, 32, "Contatos", String(totals.people));
      metric(commands, 190, "Pedidos encerrados", String(totals.orders));
      metric(commands, 348, "Ingressos potenciais", String(totals.admissions));
      if (!ticketsOnly) {
        metric(commands, 506, "Ingressos (R$)", formatCurrency(totals.tickets));
        metric(commands, 664, "Taxas (R$)", formatCurrency(totals.fees));
      }
      commands.push(text(33, 446, "Nao e faturamento nem perda definitiva. Recompras futuras retiram o contato deste indicador.", 8, false, "0.36 0.43 0.48 rg"));
      tableHeader(commands, 417, ticketsOnly);
      chunk.forEach((row, index) => tableRow(commands, row, 385 - index * 33, index, ticketsOnly));
    } else {
      tableHeader(commands, 510, ticketsOnly);
      chunk.forEach((row, index) => tableRow(commands, row, 478 - index * 33, index, ticketsOnly));
    }
    if (!chunk.length) commands.push(text(40, 373, "Nenhum pedido encerrado sem recompra identificada neste filtro.", 9));
    commands.push(text(32, 26, "Criterio: sem pagamento confirmado; sem compra no mesmo evento com CPF, telefone ou e-mail coincidente.", 7, false, "0.36 0.43 0.48 rg", 150));
    commands.push(text(32, 15, "Tentativas repetidas: apenas o ultimo pedido define ingressos e valores. Pagamentos pendentes ficam fora.", 7, false, "0.36 0.43 0.48 rg", 150));
    commands.push(text(710, 15, `Gerado: ${generatedAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`, 7));
    return commands.join("\n");
  });
  return pdfFromPages(pages);
}
