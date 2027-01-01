import type { RecurringCustomerRow } from "@/features/dashboard/recurring-customer-report";

type Report = {
  rows: RecurringCustomerRow[];
  recurringCustomers: number;
  period: { startDate: string; endDate: string };
  selectedEventId?: string;
  events?: Array<{ id: string; title: string }>;
};

function money(cents: number) {
  return `R$ ${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const width = 842;
const height = 595;

function safe(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\\()]/g, "\\$&").replace(/[^\x20-\x7E]/g, " ");
}

function text(x: number, y: number, value: unknown, size = 8, bold = false, color = "0.10 0.19 0.17 rg") {
  return `${color}\nBT /F${bold ? 2 : 1} ${size} Tf ${x} ${y} Td (${safe(value)}) Tj ET`;
}

function rect(x: number, y: number, w: number, h: number, color: string) {
  return `${color}\n${x} ${y} ${w} ${h} re f`;
}

function wrap(value: string, max = 112) {
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line && `${line} ${word}`.length > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

function pdfFromPages(contents: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"
  ];
  const pageNumbers: number[] = [];
  for (const content of contents) {
    const contentObject = objects.length + 1;
    objects.push(`<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`);
    const pageObject = objects.length + 1;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`);
    pageNumbers.push(pageObject);
  }
  objects[1] = `<< /Type /Pages /Kids [${pageNumbers.map((number) => `${number} 0 R`).join(" ")}] /Count ${pageNumbers.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "utf8");
}

export function buildRecurringCustomersPdf(report: Report) {
  const pages: string[][] = [];
  let commands: string[] = [];
  let y = 0;
  function newPage() {
    commands = [
      rect(0, 520, width, 75, "0.02 0.32 0.23 rg"),
      text(34, 565, "TCR INGRESSOS  |  CLIENTES RECORRENTES", 16, true, "1 1 1 rg"),
      text(34, 542, `Compras pagas: ${report.period.startDate} a ${report.period.endDate}`, 9, false, "0.82 0.95 0.87 rg"),
      text(34, 496, `${report.recurringCustomers} compradores com recompra | Ingressos: ${money(report.rows.reduce((sum, row) => sum + row.ticketAmountInCents, 0))}`, 9, true),
      text(34, 480, `Evento: ${report.events?.find((event) => event.id === report.selectedEventId)?.title ?? "Todos os eventos"}`, 8)
    ];
    pages.push(commands);
    y = 452;
  }
  function line(value: string, indent = 0, size = 8, bold = false, color?: string) {
    for (const segment of wrap(value, indent ? 108 : 115)) {
      if (y < 54) newPage();
      commands.push(text(38 + indent, y, segment, size, bold, color));
      y -= size + 5;
    }
  }
  newPage();
  if (!report.rows.length) line("Nenhum comprador recorrente no periodo selecionado.");
  for (const [index, row] of report.rows.entries()) {
    if (y < 160) newPage();
    commands.push(rect(30, y + 11, 782, 2, "0.76 0.87 0.80 rg"));
    line(`${index + 1}. ${row.name}  |  ${row.email}`, 0, 10, true);
    y -= 4;
    line(`${row.identity}. No filtro: ${row.orderCount} pedido(s), ${row.admissions} ingresso(s), ${money(row.ticketAmountInCents)} somente em ingressos.`, 8);
    if (row.associatedEmails.length > 1) line(`E-mails associados: ${row.associatedEmails.join("; ")}`, 8, 7.5);
    line("Compras e forma de pagamento:", 8, 8, true);
    for (const purchase of row.purchases) line(`${purchase.eventTitle} | ${purchase.code} | ${purchase.admissions} ingresso(s) | ${purchase.paymentMethod} | ${money(purchase.ticketAmountInCents)}`, 16, 8);
    line(`Historico: ${row.historicalOrders} pedidos, ${row.historicalAdmissions} ingressos, ${row.historicalEvents.length} evento(s) distintos.`, 8, 7.5);
    line(`Eventos no historico: ${row.historicalEvents.join("; ")}`, 8, 7.5, false, "0.29 0.40 0.35 rg");
    y -= 10;
  }
  const total = pages.length;
  for (const [index, page] of pages.entries()) {
    page.push(rect(0, 0, width, 30, "0.94 0.97 0.95 rg"));
    page.push(text(34, 12, "Valores sem taxas ou juros. Cortesias e estornos integrais excluidos. CPF valido ou cadastro separado.", 7));
    page.push(text(754, 12, `Pagina ${index + 1}/${total}`, 7, true));
  }
  return pdfFromPages(pages.map((page) => page.join("\n")));
}
