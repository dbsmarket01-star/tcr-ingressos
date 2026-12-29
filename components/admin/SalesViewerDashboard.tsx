import { PaymentPurchasePanel } from "./PaymentPurchasePanel";
import Link from "next/link";
import { SalesViewerChart } from "./SalesViewerChart";
import { AdminShell } from "./AdminShell";
import type { getDashboardMetrics } from "@/features/dashboard/dashboard.service";
import { formatCurrency } from "@/lib/format";

type Dashboard = Awaited<ReturnType<typeof getDashboardMetrics>>;
export function SalesViewerDashboard({ dashboard, showPaymentPanel = false }: { dashboard: Dashboard; showPaymentPanel?: boolean }) {
  const days = dashboard.salesByDay;
  const periodLabel = `De ${dashboard.period.startDate.split("-").reverse().join("/")} a ${dashboard.period.endDate.split("-").reverse().join("/")}`;
  return <AdminShell title="Vendas" description="Acompanhe as vendas dos eventos liberados para seu acesso." hideSidebarIntro>
    <form className="card form spacedSection" method="get">
      <div className="grid twoColumns">
        <label className="field"><span>Data inicial</span><input type="date" name="startDate" defaultValue={dashboard.period.startDate} required /></label>
        <label className="field"><span>Data final</span><input type="date" name="endDate" defaultValue={dashboard.period.endDate} required /></label>
      </div>
      <button className="button" type="submit">Consultar período</button>
      <p className="muted">Para consultar um único dia, informe a mesma data nos dois campos.</p>
    </form>
    <section className="grid dashboardGrid spacedSection">
      <article className="card metric"><span>Valor dos ingressos vendidos</span><strong>{formatCurrency(dashboard.kpis.ticketSalesInCents)}</strong></article>
      <article className="card metric"><span>Ingressos vendidos</span><strong>{dashboard.kpis.paidTickets}</strong></article>
      <article className="card metric"><span>Pedidos pagos</span><strong>{dashboard.kpis.paidOrders}</strong></article>
    </section>
    <section className="dashboardGeneralMainGrid spacedSection" style={showPaymentPanel ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}>
      <SalesViewerChart days={days.map(({ date, label, ticketSalesInCents, paidTicketQuantity, salesCount }) => ({ date, label, ticketSalesInCents, paidTicketQuantity, salesCount }))} periodLabel={periodLabel} />
      {showPaymentPanel ? <PaymentPurchasePanel summary={dashboard.paymentMethods} ticketsOnly /> : null}
    </section>
    <section className="salesViewerEvents spacedSection">
      <header className="salesViewerEventsHeader">
        <div><span className="salesViewerEyebrow">DESEMPENHO DOS EVENTOS</span><h2>Vendas por evento no período</h2><p>Eventos liberados para sua conta, inclusive os encerrados. Totais pela data do pagamento.</p></div>
        <span className="salesViewerEventCount">{dashboard.eventSales.length} evento(s)</span>
      </header>
      <div className="salesViewerEventsBody">
        <div className="adminTableWrap"><table className="table salesViewerEventsTable">
          <thead><tr><th>Evento</th><th>Ingressos vendidos</th><th>Pedidos pagos</th><th>Valor dos ingressos</th></tr></thead>
          <tbody>{dashboard.eventSales.map(event => <tr key={event.id}>
            <td><Link href={`/admin/orders?eventId=${event.id}&startDate=${dashboard.period.startDate}&endDate=${dashboard.period.endDate}&status=PAID`}>{event.title}</Link></td>
            <td data-label="Ingressos vendidos"><span className="salesViewerQuantity">{event.ticketQuantity}</span></td><td data-label="Pedidos pagos">{event.paidOrders}</td><td data-label="Valor dos ingressos" className="salesViewerEventValue">{formatCurrency(event.ticketSalesInCents)}</td>
          </tr>)}</tbody>
          <tfoot><tr><th>Total no período</th><td data-label="Ingressos vendidos">{dashboard.kpis.paidTickets}</td><td data-label="Pedidos pagos">{dashboard.kpis.paidOrders}</td><td data-label="Valor dos ingressos">{formatCurrency(dashboard.kpis.ticketSalesInCents)}</td></tr></tfoot>
        </table></div>
        {!dashboard.eventSales.length ? <p className="muted">Nenhum evento liberado para este acesso.</p> : null}
        <p className="muted salesViewerEventsHint">Selecione um evento para consultar seus pedidos no mesmo período. Valores somente dos ingressos.</p>
      </div>
    </section>
  </AdminShell>;
}
