import type { PaymentPurchaseSummary } from "@/features/payments/payment-purchase-summary";
import { formatCurrency } from "@/lib/format";
import styles from "./PaymentPurchasePanel.module.css";

const percent = (value: number) => `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
export function PaymentPurchasePanel({ summary, ticketsOnly = false }: { summary: PaymentPurchaseSummary; ticketsOnly?: boolean }) {
  const rows = [
    { label: "Pix", ...summary.pix, color: "#267451" },
    { label: "Cartão de crédito", ...summary.card, color: "#b8c4bf" },
    { label: "Outros", ...summary.other, color: "#dfe6e2" }
  ];
  const total = rows.reduce((sum, row) => sum + (ticketsOnly ? row.ticketSalesInCents : row.revenueInCents), 0);
  const count = rows.reduce((sum, row) => sum + row.count, 0);
  const rates = rows.map(row => ticketsOnly ? (total ? row.ticketSalesInCents / total * 100 : 0) : row.rate);
  const background = total ? `conic-gradient(#267451 0% ${rates[0]}%, #b8c4bf ${rates[0]}% ${rates[0] + rates[1]}%, #dfe6e2 ${rates[0] + rates[1]}% 100%)` : "#dfe6e2";
  return <article className={styles.panel} aria-label="Meios de pagamento">
    <header><h2>Meios de pagamento</h2><p>{ticketsOnly ? "Venda de ingressos" : "Receita paga"} e compras nos filtros selecionados</p></header>
    <div className={styles.overview}>
      <div className={styles.donut} style={{ background }} aria-hidden="true"><span /></div>
      <div className={styles.legend}>{rows.map((row, index) => <div className={styles.row} key={row.label}>
        <div className={styles.method}><i style={{ background: row.color }} /><span>{row.label}<small>{row.count} {row.count === 1 ? "compra paga" : "compras pagas"}</small></span></div>
        <div className={styles.amount}><strong>{formatCurrency(ticketsOnly ? row.ticketSalesInCents : row.revenueInCents)}</strong><small>{percent(rates[index])} da receita</small></div>
      </div>)}</div>
    </div>
    <div className={styles.total}><span>Total · {count} {count === 1 ? "compra paga" : "compras pagas"}</span><strong>{formatCurrency(total)}</strong></div>
    <section className={styles.installments} aria-label="Compras no cartão por parcelas">
      <h3>Compras no cartão por parcelas</h3>
      <p>Base dos percentuais: {summary.card.count} {summary.card.count === 1 ? "compra paga" : "compras pagas"} no cartão. Cada pedido conta uma única vez.</p>
      {summary.card.count ? <div className={styles.bands}>{summary.installments.map(band => <div className={styles.band} key={band.installments ?? "unknown"}>
        <span>{band.installments === null ? "Não informado" : band.installments === 1 ? "1x · à vista" : `${band.installments}x`}</span>
        <strong>{band.count} <small>{band.count === 1 ? "compra" : "compras"}</small></strong>
        <span className={styles.rate}>{percent(band.rate)}</span>
      </div>)}</div> : <p className={styles.empty}>Nenhuma compra paga no cartão para estes filtros.</p>}
    </section>
  </article>;
}
