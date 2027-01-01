import Link from "next/link";
import { AdminShell } from "@/components/admin/AdminShell";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getRecurringCustomerReport } from "@/features/dashboard/recurring-customer-report";
import styles from "./recurring-customers.module.css";

export const dynamic = "force-dynamic";

type Props = { searchParams?: Promise<{ startDate?: string; endDate?: string }> };

function datePt(value: string) {
  return value.split("-").reverse().join("/");
}

export default async function RecurringCustomersPage({ searchParams }: Props) {
  const admin = await requirePermission("REPORTS");
  const params = searchParams ? await searchParams : {};
  const report = await getRecurringCustomerReport(admin.organizationId, params, getAdminAllowedEventIds(admin));
  const query = new URLSearchParams(report.period).toString();
  const totals = report.rows.reduce((acc, row) => ({
    orders: acc.orders + row.orderCount,
    units: acc.units + row.commercialUnits,
    admissions: acc.admissions + row.admissions
  }), { orders: 0, units: 0, admissions: 0 });

  return <AdminShell title="Clientes recorrentes" description="Quem voltou a comprar, quantos ingressos levou e em quais eventos.">
    <section className={styles.hero}>
      <div>
        <span>RELATÓRIO DE CLIENTES</span>
        <h1>Quem voltou a comprar</h1>
        <p>De {datePt(report.period.startDate)} a {datePt(report.period.endDate)}. Os números abaixo consideram compras pagas nesse período.</p>
      </div>
      <div className={styles.actions}>
        <Link className="secondaryButton" href={`/admin?${query}`}>Voltar ao painel</Link>
        <Link className="button" href={`/admin/reports/recurring-customers/export?${query}`}>Baixar relatório em PDF</Link>
      </div>
    </section>

    <section className={styles.summary} aria-label="Resumo de clientes recorrentes">
      <article><span>Clientes recorrentes</span><strong>{report.recurringCustomers}</strong></article>
      <article><span>Pedidos no período</span><strong>{totals.orders}</strong></article>
      <article><span>Unidades compradas</span><strong>{totals.units}</strong></article>
      <article><span>Ingressos de acesso</span><strong>{totals.admissions}</strong></article>
    </section>

    <section className={styles.explanation}>
      <strong>Como ler:</strong> entra aqui quem fez outra compra paga para um evento liberado no seu acesso, inclusive quando as duas compras ocorreram no período. Cortesias e pedidos integralmente estornados não contam. “Unidades” são produtos comprados; um ingresso de camarote para 10 pessoas é uma unidade e 10 acessos. O histórico considera compras anteriores até o fim do período.
    </section>

    <section className={styles.report}>
      <div className={styles.reportHeader}><h2>Compradores e eventos</h2><p>{report.rows.length} cliente(s) encontrado(s)</p></div>
      {report.rows.length ? <div className={styles.tableWrap}><table>
        <thead><tr><th>Comprador</th><th>Pedidos</th><th>Unidades</th><th>Ingressos de acesso</th><th>Eventos no período</th><th>Histórico</th></tr></thead>
        <tbody>{report.rows.map((row) => <tr key={row.key}>
          <td><strong>{row.name}</strong><small>{row.email}</small></td>
          <td>{row.orderCount}</td><td>{row.commercialUnits}</td><td>{row.admissions}</td>
          <td>{row.periodEvents.map((event) => <div key={event.id}><strong>{event.title}</strong><small>{event.orders} pedido(s) · {event.admissions} ingresso(s)</small></div>)}</td>
          <td><strong>{row.historicalOrders} pedidos · {row.historicalAdmissions} ingressos</strong><details><summary>{row.historicalEvents.length} evento(s) diferentes</summary><ul>{row.historicalEvents.map((event) => <li key={event}>{event}</li>)}</ul></details></td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>Nenhum comprador recorrente neste período.</p>}
    </section>
  </AdminShell>;
}
