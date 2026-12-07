import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/AdminShell";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getAdminOrderDetail } from "@/features/orders/order-detail.service";
import { cancelPendingOrderAction, refundPaidOrderAction } from "@/features/orders/order.admin.actions";
import { getPublicOrderUrl, getPublicTicketUrl } from "@/lib/public-url";
import { formatCpf, formatCurrency, formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

type AdminOrderDetailPageProps = {
  params: Promise<{
    code: string;
  }>;
  searchParams?: Promise<{
    refunded?: string;
    released?: string;
    ticketsCanceled?: string;
    orderError?: string;
  }>;
};

const orderStatusLabels = {
  DRAFT: "Rascunho",
  PENDING_PAYMENT: "Pendente",
  PAID: "Pago",
  CANCELED: "Cancelado",
  EXPIRED: "Expirado",
  REFUNDED: "Reembolsado"
};

const paymentStatusLabels = {
  CREATED: "Criado",
  PENDING: "Pendente",
  APPROVED: "Aprovado",
  FAILED: "Falhou",
  CANCELED: "Cancelado",
  REFUNDED: "Reembolsado"
};

const ticketStatusLabels = {
  ACTIVE: "Ativo",
  USED: "Usado",
  CANCELED: "Cancelado",
  INVALID: "Inválido"
};

function formatLotDisplayName(lotName: string, optionLabel?: string | null) {
  return optionLabel ? `${lotName} - ${optionLabel}` : lotName;
}

export default async function AdminOrderDetailPage({ params, searchParams }: AdminOrderDetailPageProps) {
  const admin = await requirePermission("ORDERS");
  const { code } = await params;
  const query = searchParams ? await searchParams : {};
  const order = await getAdminOrderDetail(code, admin.organizationId, getAdminAllowedEventIds(admin));

  if (!order) {
    notFound();
  }

  if (admin.role === "SALES_VIEWER") {
    return <AdminShell title={`Pedido ${order.code}`} description="Consulta de vendas — somente leitura.">
      <section className="card spacedSection">
        <h2>{order.event.title}</h2>
        <p>Cliente: {order.customer.name}</p>
        <p>Status: {orderStatusLabels[order.status]}</p>
        <p>Criado em: {formatDateTime(order.createdAt)}</p>
        {order.paidAt ? <p>Pago em: {formatDateTime(order.paidAt)}</p> : null}
        <p>Ingressos: {formatCurrency(order.subtotalInCents)}</p>
        <ul>{order.items.map(item => <li key={item.id}>{item.lot.name}: {item.quantity * Math.max(item.admissionsPerUnit, 1)} ingresso(s)</li>)}</ul>
        <Link className="secondaryButton" href="/admin/orders">Voltar aos pedidos</Link>
      </section>
    </AdminShell>;
  }

  const refundSuccess = query.refunded === "1";
  const orderError = typeof query.orderError === "string" ? query.orderError : null;
  const publicOrderUrl = getPublicOrderUrl(order.code, order.event.organization);

  return (
    <AdminShell
      title={`Pedido ${order.code}`}
      description="Visão operacional completa do pedido, pagamento, split, ingressos emitidos e check-in."
    >
      {refundSuccess ? (
        <div className="successBox spacedSection">
          Reembolso registrado com sucesso. {query.released ?? "0"} ingresso(s) voltaram ao estoque e{" "}
          {query.ticketsCanceled ?? "0"} ingresso(s) foram cancelado(s).
        </div>
      ) : null}
      {orderError ? <ErrorNotice message={orderError} className="spacedSection" /> : null}

      <section className="card orderMaintenance">
        <div>
          <h2>{order.event.title}</h2>
          <p className="muted">
            Criado em {formatDateTime(order.createdAt)}
            {order.paidAt ? ` • pago em ${formatDateTime(order.paidAt)}` : ""}
          </p>
        </div>
        <Link className="secondaryButton" href="/admin/orders">
          Voltar para pedidos
        </Link>
        <Link className="button" href={publicOrderUrl} target="_blank" rel="noreferrer noopener">
          Ver tela do cliente
        </Link>
        {order.status === "PAID" ? (
          <form action={refundPaidOrderAction} className="inlineForm">
            <input type="hidden" name="orderCode" value={order.code} />
            <input type="hidden" name="refundReason" value="Reembolso registrado manualmente pelo painel administrativo." />
            <button className="secondaryButton" type="submit">
              Reembolsar e cancelar ingressos
            </button>
          </form>
        ) : null}
        {order.status === "PENDING_PAYMENT" ? <details className="ordersCancelControl">
          <summary>Cancelar pedido</summary>
          <form action={cancelPendingOrderAction}>
            <input type="hidden" name="orderCode" value={order.code} />
            <p>O sistema confere o pagamento antes de cancelar e liberar uma reserva.</p>
            <button className="secondaryButton" type="submit">Confirmar cancelamento</button>
          </form>
        </details> : null}
      </section>

      <section className="grid dashboardGrid">
        <article className="card metric">
          <span className="muted">Status do pedido</span>
          <strong>{orderStatusLabels[order.status]}</strong>
        </article>
        <article className="card metric">
          <span className="muted">Pagamento</span>
          <strong>{order.payment ? paymentStatusLabels[order.payment.status] : "Não iniciado"}</strong>
        </article>
        <article className="card metric">
          <span className="muted">Total</span>
          <strong>{formatCurrency(order.totalInCents)}</strong>
        </article>
        <article className="card metric">
          <span className="muted">Split Asaas</span>
          <strong>{formatCurrency(order.splitSummary.totalInCents)}</strong>
        </article>
      </section>

      <section className="grid twoColumns spacedSection">
        <article className="card">
          <div className="sectionHeader inlineHeader">
            <h2>Comprador</h2>
          </div>
          <div className="financeStatusGrid">
            <div>
              <span>Nome</span>
              <strong>{order.customer.name}</strong>
            </div>
            <div>
              <span>Email</span>
              <strong className="breakText">{order.customer.email}</strong>
            </div>
            <div>
              <span>Telefone</span>
              <strong>{order.customer.phone || "-"}</strong>
            </div>
            <div>
              <span>CPF</span>
              <strong>{formatCpf(order.customer.document)}</strong>
            </div>
            <div>
              <span>Igreja</span>
              <strong>{order.churchName || "-"}</strong>
            </div>
          </div>
        </article>

        <article className="card">
          <div className="sectionHeader inlineHeader">
            <h2>Pagamento e rastreio</h2>
          </div>
          <div className="financeStatusGrid">
            <div>
              <span>Provedor</span>
              <strong>{order.payment?.provider || "-"}</strong>
            </div>
            <div>
              <span>Referência externa</span>
              <strong className="breakText">{order.payment?.externalId || "-"}</strong>
            </div>
            <div>
              <span>Origem</span>
              <strong>{order.utmSource || order.utmMedium ? `${order.utmSource ?? "-"} / ${order.utmMedium ?? "-"}` : "Direto"}</strong>
            </div>
            <div>
              <span>Campanha</span>
              <strong>{order.utmCampaign || "-"}</strong>
            </div>
          </div>
        </article>
      </section>

      <section className="card spacedSection">
        <div className="sectionHeader inlineHeader">
          <h2>Resumo financeiro</h2>
        </div>
        <div className="financeStatusGrid">
          <div>
            <span>Valor nominal dos ingressos</span>
            <strong>{formatCurrency(order.subtotalInCents)}</strong>
          </div>
          <div>
            <span>Taxas e impostos</span>
            <strong>{formatCurrency(order.serviceFeeInCents)}</strong>
          </div>
          <div>
            <span>Juros do cartão</span>
            <strong>{formatCurrency(order.cardInterestInCents)}</strong>
          </div>
          <div>
            <span>Desconto Pix</span>
            <strong>{order.pixDiscountInCents > 0 ? `- ${formatCurrency(order.pixDiscountInCents)}` : "-"}</strong>
          </div>
          <div>
            <span>Desconto</span>
            <strong>{formatCurrency(order.discountInCents)}</strong>
          </div>
          <div>
            <span>Total pago</span>
            <strong>{formatCurrency(order.totalInCents)}</strong>
          </div>
          <div>
            <span>Cupom</span>
            <strong>{order.couponCode || "-"}</strong>
          </div>
        </div>
      </section>

      <section className="card spacedSection">
        <div className="sectionHeader inlineHeader">
          <h2>Split Asaas</h2>
        </div>
        {order.splitSummary.entries.length === 0 ? (
          <div className="empty">Este pedido ainda não tem split retornado pelo Asaas.</div>
        ) : (
          <div className="tableScroll">
            <table className="table financeTable">
              <thead>
                <tr>
                  <th>Carteira</th>
                  <th>Status Asaas</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>
                {order.splitSummary.entries.map((entry) => (
                  <tr key={`${entry.walletId}:${entry.status}:${entry.totalInCents}`}>
                    <td>{entry.walletLabel}</td>
                    <td>{entry.status}</td>
                    <td>{formatCurrency(entry.totalInCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">
          O status do split aqui é o último retorno salvo do Asaas. A liquidação final deve ser conferida no extrato do Asaas.
        </p>
      </section>

      <section className="card spacedSection">
        <div className="sectionHeader inlineHeader">
          <h2>Itens</h2>
        </div>
        <div className="tableScroll">
          <table className="table operationalTable">
            <thead>
              <tr>
                <th>Lote</th>
                <th>Qtd.</th>
                <th>Unitário</th>
                <th>Taxa</th>
                <th>Valor bruto</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id}>
                  <td>{formatLotDisplayName(item.lot.name, item.lotOption?.label)}</td>
                  <td>{item.quantity}</td>
                  <td>{formatCurrency(item.unitPriceInCents)}</td>
                  <td>{formatCurrency(item.serviceFeeInCents)}</td>
                  <td>{formatCurrency(item.totalInCents + item.serviceFeeInCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {order.pixDiscountInCents > 0 ? (
          <p className="muted">
            O lote mantém o valor nominal de {formatCurrency(order.subtotalInCents)}, mas o faturamento real deste
            pedido foi {formatCurrency(order.totalInCents)} após o desconto no Pix.
          </p>
        ) : null}
      </section>

      <section className="card spacedSection">
        <div className="sectionHeader inlineHeader">
          <h2>Ingressos emitidos</h2>
          <Link className="secondaryButton" href="/admin/check-in">
            Abrir check-in
          </Link>
        </div>
        {order.tickets.length === 0 ? (
          <div className="empty">Nenhum ingresso emitido ainda.</div>
        ) : (
          <div className="tableScroll">
            <table className="table operationalTable">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Lote</th>
                  <th>Status</th>
                  <th>Emitido em</th>
                  <th>Check-ins</th>
                  <th>Acoes</th>
                </tr>
              </thead>
              <tbody>
                {order.tickets.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>
                      <strong>{ticket.code}</strong>
                    </td>
                    <td>{formatLotDisplayName(ticket.lot.name, ticket.lotOption?.label)}</td>
                    <td>{ticketStatusLabels[ticket.status]}</td>
                    <td>{formatDateTime(ticket.issuedAt)}</td>
                    <td>
                      {ticket.checkIns.length === 0 ? (
                        "-"
                      ) : (
                        ticket.checkIns.map((checkIn) => (
                          <div key={checkIn.id}>
                            {checkIn.status} em {formatDateTime(checkIn.checkedAt)}
                            {checkIn.adminUser ? (
                              <>
                                <br />
                                <span className="muted">{checkIn.adminUser.name}</span>
                              </>
                            ) : null}
                          </div>
                        ))
                      )}
                    </td>
                    <td>
                      <Link
                        className="secondaryButton smallButton"
                        href={getPublicTicketUrl(ticket.code, order.event.organization)}
                        target="_blank"
                        rel="noreferrer noopener"
                      >
                        Ver ingresso
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AdminShell>
  );
}
