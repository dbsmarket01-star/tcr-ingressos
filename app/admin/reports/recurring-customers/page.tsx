import Link from "next/link";
import { AdminShell } from "@/components/admin/AdminShell";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getRecurringCustomerReport } from "@/features/dashboard/recurring-customer-report";
import styles from "./recurring-customers.module.css";
import compact from "./recurring-customers-compact.module.css";

export const dynamic = "force-dynamic";

type Props = { searchParams?: Promise<{ startDate?: string; endDate?: string; eventId?: string; page?: string }> };

function datePt(value: string) {
  return value.split("-").reverse().join("/");
}

function money(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function purchaseDate(value: Date) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(value);
}

export default async function RecurringCustomersPage({ searchParams }: Props) {
  const admin = await requirePermission("REPORTS");
  const params = searchParams ? await searchParams : {};
  const report = await getRecurringCustomerReport(admin.organizationId, params, getAdminAllowedEventIds(admin));
  const query = new URLSearchParams({ ...report.period, ...(report.selectedEventId ? { eventId: report.selectedEventId } : {}) }).toString();
  const dashboardQuery = new URLSearchParams(report.period).toString();
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(report.rows.length / pageSize));
  const requestedPage = Number(params.page);
  const page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(pageCount, requestedPage)) : 1;
  const visibleRows = report.rows.slice((page - 1) * pageSize, page * pageSize);
  const pageLink = (number: number) => `/admin/reports/recurring-customers?${query}&page=${number}`;
  const totals = report.rows.reduce((acc, row) => ({
    orders: acc.orders + row.orderCount,
    units: acc.units + row.commercialUnits,
    admissions: acc.admissions + row.admissions,
    tickets: acc.tickets + row.ticketAmountInCents
  }), { orders: 0, units: 0, admissions: 0, tickets: 0 });

  return <AdminShell title="Clientes recorrentes" description="Quem voltou a comprar, quantos ingressos levou e em quais eventos.">
    <section className={styles.hero}>
      <div>
        <span>RELATÓRIO DE CLIENTES</span>
        <h1>Quem voltou a comprar</h1>
        <p>De {datePt(report.period.startDate)} a {datePt(report.period.endDate)}. Os números abaixo consideram compras pagas nesse período.</p>
      </div>
      <div className={styles.actions}>
        <Link className="secondaryButton" href={`/admin?${dashboardQuery}`}>Voltar ao painel</Link>
        <Link className="button" href={`/admin/reports/recurring-customers/export?${query}`}>Baixar relatório em PDF</Link>
      </div>
    </section>

    <form className={compact.filters} action="/admin/reports/recurring-customers" method="get">
      <input type="hidden" name="startDate" value={report.period.startDate} />
      <input type="hidden" name="endDate" value={report.period.endDate} />
      <label htmlFor="recurring-event">Filtrar por evento</label>
      <select id="recurring-event" name="eventId" defaultValue={report.selectedEventId ?? ""}>
        <option value="">Todos os eventos</option>
        {report.events.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}
      </select>
      <button className="button" type="submit">Filtrar</button>
    </form>

    <section className={styles.summary} aria-label="Resumo de clientes recorrentes">
      <article><span>Clientes recorrentes</span><strong>{report.recurringCustomers}</strong></article>
      <article><span>Pedidos no período</span><strong>{totals.orders}</strong></article>
      <article><span>Ingressos de acesso</span><strong>{totals.admissions}</strong></article>
      <article><span>Gasto só em ingressos</span><strong>{money(totals.tickets)}</strong></article>
    </section>

    <section className={styles.explanation}>
      <strong>Como ler:</strong> recorrência é identificada por CPF válido; sem ele, cada cadastro fica separado. Nome ou e-mail iguais, sozinhos, não juntam pessoas. Os valores mostram apenas ingressos após descontos e estornos reconhecidos, sem taxa da bilheteria ou juros. Cortesias e estornos integrais não contam. Um camarote para 10 pessoas equivale a 10 ingressos de acesso.
    </section>

    <section className={styles.report}>
      <div className={styles.reportHeader}><h2>Compradores</h2><p>{report.rows.length} cliente(s) · página {page} de {pageCount}</p></div>
      {report.rows.length ? <div className={compact.cards}>{visibleRows.map((row) => <details className={compact.customerCard} key={row.key}>
        <summary><span><strong>{row.name}</strong><small>{row.identity} · {row.email}</small></span><span className={compact.customerTotals}>{row.admissions} ingresso(s) · {money(row.ticketAmountInCents)}</span></summary>
        <div className={compact.customerDetails}>
          <p>{row.orderCount} compra(s) no período · {row.commercialUnits} unidade(s) comerciais · {row.periodEvents.length} evento(s) no filtro</p>
          <p><strong>Identificação:</strong> {row.identity}. {row.associatedEmails.length > 1 ? `E-mails associados ao mesmo CPF: ${row.associatedEmails.join(", ")}.` : "E-mail deste cadastro: " + row.email + "."}</p>
          <div className={compact.purchaseList}>{row.purchases.map((purchase) => <div key={purchase.code} className={compact.purchase}>
            <strong>{purchase.eventTitle}</strong><span>{purchase.code} · {purchaseDate(purchase.paidAt)}</span>
            <span>{purchase.admissions} ingresso(s) · {purchase.paymentMethod} · <b>{money(purchase.ticketAmountInCents)} só ingressos</b></span>
          </div>)}</div>
          <p><strong>Histórico até o fim do período:</strong> {row.historicalOrders} pedidos, {row.historicalAdmissions} ingressos, {row.historicalEvents.length} evento(s) distintos: {row.historicalEvents.join("; ")}.</p>
        </div>
      </details>)}</div> : <p className={styles.empty}>Nenhum comprador recorrente neste filtro.</p>}
      {pageCount > 1 ? <nav className={compact.pagination} aria-label="Páginas do relatório">
        {page > 1 ? <Link href={pageLink(page - 1)}>Anterior</Link> : <span />}
        <span>Página {page} de {pageCount}</span>
        {page < pageCount ? <Link href={pageLink(page + 1)}>Próxima</Link> : <span />}
      </nav> : null}
    </section>
  </AdminShell>;
}
