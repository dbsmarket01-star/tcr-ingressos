import {RefundSyncButton} from "@/components/admin/RefundSyncButton";
import { OrdersEventFilter } from "@/components/admin/OrdersEventFilter";
import Link from "next/link";
import { OrdersDatePreset } from "@/components/admin/OrdersDatePreset";
import { AdminShell } from "@/components/admin/AdminShell";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { cancelPendingOrderAction } from "@/features/orders/order.admin.actions";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import {
  getOrdersSummary,
  getOrderReferenceDate,
  listAdminOrders,
  listOrderFilterEventsForOrganization
} from "@/features/orders/order.admin.service";
import { calculateCardInterestInCents } from "@/features/pricing/pricing";
import { getLostOpportunities } from "@/features/orders/lost-opportunities";
import { formatCpf, formatCurrency, formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

const orderStatusLabels: Record<string, string> = {
  DRAFT: "Rascunho",
  PENDING_PAYMENT: "Pendente",
  PAID: "Pago",
  CANCELED: "Cancelado",
  EXPIRED: "Vencido",
  REFUNDED: "Estornado"
};

const orderStatusClasses: Record<string, string> = {
  DRAFT: "neutral",
  PENDING_PAYMENT: "pending",
  PAID: "paid",
  CANCELED: "canceled",
  EXPIRED: "expired",
  REFUNDED: "canceled"
};

const paymentStatusLabels: Record<string, string> = {
  CREATED: "Criado",
  PENDING: "Aguardando",
  APPROVED: "Aprovado",
  FAILED: "Falhou",
  CANCELED: "Cancelado",
  REFUNDED: "Estornado"
};

function paidFulfillmentWarning(reason?: string | null) {
  if (reason === "PAID_CAMAROTE_CONFLICT_REQUIRES_REVIEW") return "Pago sem ingresso: camarote já adquirido. Revisão manual necessária.";
  if (reason === "PAID_AFTER_EVENT_REQUIRES_REVIEW") return "Pago sem ingresso: evento já realizado. Revisão manual necessária.";
  if (reason === "PAID_AFTER_EXPIRY_REQUIRES_REVIEW") return "Pago sem ingresso: prazo do pedido encerrado. Revisão manual necessária.";
  return null;
}

type OrderSearchParams = {
  eventActivity?: string;
  report?: string;
  eventId?: string;
  status?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  city?: string;
  state?: string;
  origin?: string;
  canceled?: string;
  orderError?: string;
};

type OrdersPageProps = {
  searchParams?: Promise<OrderSearchParams>;
};

type DateRangePreset = {
  label: string;
  startDate: string;
  endDate: string;
};

function getSaoPauloDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value)
  };
}

function formatDateInput(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function getDateRangePresets(): DateRangePreset[] {
  const now = new Date();
  const today = getSaoPauloDateParts(now);
  const yesterday = getSaoPauloDateParts(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const previousMonth = today.month === 1 ? 12 : today.month - 1;
  const previousMonthYear = today.month === 1 ? today.year - 1 : today.year;
  const previousMonthLastDay = new Date(Date.UTC(previousMonthYear, previousMonth, 0)).getUTCDate();
  const todayValue = formatDateInput(today.year, today.month, today.day);
  const sevenDaysAgo = new Date(Date.UTC(today.year, today.month - 1, today.day - 6));

  return [
    {
      label: "Hoje",
      startDate: todayValue,
      endDate: todayValue
    },
    {
      label: "Ontem",
      startDate: formatDateInput(yesterday.year, yesterday.month, yesterday.day),
      endDate: formatDateInput(yesterday.year, yesterday.month, yesterday.day)
    },
    {
      label: "Últimos 7 dias",
      startDate: formatDateInput(
        sevenDaysAgo.getUTCFullYear(),
        sevenDaysAgo.getUTCMonth() + 1,
        sevenDaysAgo.getUTCDate()
      ),
      endDate: todayValue
    },
    {
      label: "Este mês",
      startDate: formatDateInput(today.year, today.month, 1),
      endDate: todayValue
    },
    {
      label: "Mês passado",
      startDate: formatDateInput(previousMonthYear, previousMonth, 1),
      endDate: formatDateInput(previousMonthYear, previousMonth, previousMonthLastDay)
    }
  ];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return null;
}

function extractPaymentPayload(rawPayload: unknown) {
  const root = asRecord(rawPayload);
  const nestedPayment = asRecord(root?.payment);
  return nestedPayment ?? root;
}

function extractInstallmentCount(rawPayload: unknown) {
  const payload = extractPaymentPayload(rawPayload);
  const installment = asRecord(payload?.installment);
  const creditCard = asRecord(payload?.creditCard);
  const candidates = [
    payload?.installmentCount,
    payload?.installments,
    installment?.installmentCount,
    creditCard?.installmentCount
  ];

  for (const candidate of candidates) {
    const parsed = typeof candidate === "string" ? Number(candidate) : candidate;
    if (typeof parsed === "number" && Number.isInteger(parsed) && parsed > 1) {
      return parsed;
    }
  }

  const description = typeof payload?.description === "string" ? payload.description : "";
  const descriptionMatch = description.match(/parcela\s+\d+\s+de\s+(\d+)/i);
  if (descriptionMatch) {
    const parsed = Number(descriptionMatch[1]);
    if (Number.isInteger(parsed) && parsed > 1) {
      return parsed;
    }
  }

  return null;
}

function isCreditCardPayment(rawPayload: unknown) {
  const payload = extractPaymentPayload(rawPayload);
  return payload?.billingType === "CREDIT_CARD";
}

function inferInstallmentCountFromInterest(order: {
  cardInterestInCents: number;
  items: Array<{
    totalInCents: number;
    serviceFeeInCents: number;
    cardInterestBpsPerInstallment: number;
    cardInterestStartsAtInstallment: number;
  }>;
}) {
  if (order.cardInterestInCents <= 0) {
    return null;
  }

  for (let installments = 2; installments <= 12; installments += 1) {
    const expectedInterestInCents = order.items.reduce(
      (sum, item) =>
        sum +
        calculateCardInterestInCents(
          item.totalInCents + item.serviceFeeInCents,
          installments,
          item.cardInterestBpsPerInstallment,
          item.cardInterestStartsAtInstallment
        ),
      0
    );

    if (expectedInterestInCents === order.cardInterestInCents) {
      return installments;
    }
  }

  return null;
}

function pluralizeTicket(quantity: number) {
  return quantity === 1 ? "ingresso" : "ingressos";
}

function purchaseUnitLabel(item: { label: string; quantity: number; admissions: number }) {
  if (/\bmesa\b/i.test(item.label)) {
    return item.quantity === 1 ? "mesa" : "mesas";
  }
  if (item.admissions === item.quantity * 2) {
    return item.quantity === 1 ? "ingresso duplo" : "ingressos duplos";
  }
  return item.quantity === 1 ? "pacote" : "pacotes";
}

function getOrderTicketLines(order: {
  items: Array<{
    quantity: number;
    admissionsPerUnit?: number | null;
    lot: { name: string };
    lotOption?: { label: string } | null;
  }>;
}) {
  const groupedItems = new Map<string, { label: string; quantity: number; admissions: number }>();

  order.items.forEach((item) => {
    const label = item.lotOption?.label ? `${item.lot.name} - ${item.lotOption.label}` : item.lot.name;
    const previous = groupedItems.get(label) ?? { label, quantity: 0, admissions: 0 };
    const admissionsPerUnit = Math.max(item.admissionsPerUnit ?? 1, 1);

    groupedItems.set(label, {
      label,
      quantity: previous.quantity + item.quantity,
      admissions: previous.admissions + item.quantity * admissionsPerUnit
    });
  });

  return Array.from(groupedItems.values());
}

function getOrderFeeLines(order: {
  serviceFeeInCents: number;
  cardInterestInCents: number;
  payment?: { rawPayload?: unknown } | null;
  items: Array<{
    totalInCents: number;
    serviceFeeInCents: number;
    cardInterestBpsPerInstallment: number;
    cardInterestStartsAtInstallment: number;
  }>;
}) {
  const lines = [{ label: "Taxa bilheteria", value: formatCurrency(order.serviceFeeInCents) }];
  const isCreditCard = isCreditCardPayment(order.payment?.rawPayload);
  const installmentCount = extractInstallmentCount(order.payment?.rawPayload) ?? inferInstallmentCountFromInterest(order);

  if (isCreditCard) {
    lines.push({ label: "Parcelamento cartão", value: `${installmentCount ?? 1}x` });
  }

  if (order.cardInterestInCents > 0) {
    lines.push({ label: "Juros cartão", value: formatCurrency(order.cardInterestInCents) });
  }

  return lines;
}

function getOrderFinancialBreakdown(order: {
  subtotalInCents: number;
  serviceFeeInCents: number;
  cardInterestInCents: number;
  payment?: { rawPayload?: unknown } | null;
  items: Array<{
    quantity: number;
    admissionsPerUnit?: number | null;
    totalInCents: number;
    serviceFeeInCents: number;
    cardInterestBpsPerInstallment: number;
    cardInterestStartsAtInstallment: number;
    lot: { name: string };
    lotOption?: { label: string } | null;
  }>;
}) {
  return {
    ticketSubtotalInCents: order.subtotalInCents,
    serviceFeeInCents: order.serviceFeeInCents,
    cardInterestInCents: order.cardInterestInCents,
    ticketLines: getOrderTicketLines(order),
    feeLines: getOrderFeeLines(order)
  };
}

function findCardLast4(value: unknown, depth = 0): string | null {
  if (depth > 4) {
    return null;
  }

  if (typeof value === "string") {
    const digits = value.replace(/\D/g, "");
    return digits.length >= 4 ? digits.slice(-4) : null;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const [key, nestedValue] of Object.entries(record)) {
    const normalizedKey = key.toLowerCase();
    if (
      normalizedKey.includes("last4") ||
      normalizedKey.includes("lastfour") ||
      normalizedKey.includes("creditcardnumber") ||
      normalizedKey.includes("cardnumber")
    ) {
      const last4 = findCardLast4(nestedValue, depth + 1);
      if (last4) {
        return last4;
      }
    }
  }

  for (const nestedValue of Object.values(record)) {
    const last4 = findCardLast4(nestedValue, depth + 1);
    if (last4) {
      return last4;
    }
  }

  return null;
}

function paymentMethodLabel(payment?: {
  provider: string;
  status: string;
  pixQrCodePayload?: string | null;
  rawPayload?: unknown;
} | null) {
  if (!payment) {
    return {
      title: "Não iniciado",
      detail: "Sem cobrança"
    };
  }

  const payload = extractPaymentPayload(payment.rawPayload);
  const billingType = typeof payload?.billingType === "string" ? payload.billingType : null;
  const manualLabel = typeof payload?.paymentMethodLabel === "string" ? payload.paymentMethodLabel : null;

  if (manualLabel) {
    return {
      title: manualLabel,
      detail: paymentStatusLabels[payment.status] ?? payment.status
    };
  }

  if (payment.provider === "SIMULATED") {
    return {
      title: "Simulado",
      detail: paymentStatusLabels[payment.status] ?? payment.status
    };
  }

  if (billingType === "PIX" || payment.pixQrCodePayload) {
    return {
      title: "Pix",
      detail: paymentStatusLabels[payment.status] ?? payment.status
    };
  }

  if (billingType === "BOLETO") {
    return {
      title: "Boleto",
      detail: paymentStatusLabels[payment.status] ?? payment.status
    };
  }

  if (billingType === "CREDIT_CARD") {
    const last4 = findCardLast4(payload);
    return {
      title: last4 ? `Cartão •••• ${last4}` : "Cartão",
      detail: payment.status === "APPROVED" ? "Aprovado" : paymentStatusLabels[payment.status] ?? payment.status
    };
  }

  return {
    title: "Outros",
    detail: paymentStatusLabels[payment.status] ?? payment.status
  };
}

export default async function OrdersPage({ searchParams }: OrdersPageProps) {
  const admin = await requirePermission("ORDERS");
  const params = { ...(searchParams ? await searchParams : {}), lotId: undefined };
  const ticketsOnly = admin.role === "SALES_VIEWER";
  const allowedEventIds = getAdminAllowedEventIds(admin);
  const dateRangePresets = getDateRangePresets();
  const [{ orders, totalCount }, events, summary, lostOpportunities] = await Promise.all([
    listAdminOrders(params, admin.organizationId, allowedEventIds),
    listOrderFilterEventsForOrganization(admin.organizationId, allowedEventIds),
    getOrdersSummary(params, admin.organizationId, allowedEventIds),
    params.status === "PENDING_PAYMENT"
      ? getLostOpportunities(params, admin.organizationId, allowedEventIds)
      : Promise.resolve([])
  ]);
  const lostTotals = lostOpportunities.reduce((sum, row) => ({
    people: sum.people + row.people,
    orders: sum.orders + row.orders,
    admissions: sum.admissions + row.admissions,
    ticketPotentialInCents: sum.ticketPotentialInCents + row.ticketPotentialInCents,
    feePotentialInCents: sum.feePotentialInCents + row.feePotentialInCents,
    potentialInCents: sum.potentialInCents + row.potentialInCents
  }), { people: 0, orders: 0, admissions: 0, ticketPotentialInCents: 0, feePotentialInCents: 0, potentialInCents: 0 });
  const lostExportParams = new URLSearchParams();
  for (const name of ["eventId", "startDate", "endDate", "city", "state", "eventActivity"] as const) {
    if (params[name]) lostExportParams.set(name, params[name]);
  }

  const cityOptions = Array.from(new Set(events.map((event) => event.city).filter(Boolean))).sort((left, right) =>
    left.localeCompare(right, "pt-BR")
  );
  const stateOptions = Array.from(new Set(events.map((event) => event.state).filter(Boolean))).sort((left, right) =>
    left.localeCompare(right, "pt-BR")
  );
  const isPendingReport = params.status === "PENDING_PAYMENT";
  const isRefundReport = params.status === "REFUNDED";
  const financialCopy = isRefundReport ? {totalTitle:"Valor estornado",totalDetail:"Estornos confirmados no período",subtotalTitle:"Ingressos estornados",subtotalDetail:"Valor de ingressos devolvido",serviceFeeTitle:"Taxas estornadas",serviceFeeDetail:"Parcela de taxa devolvida",cardInterestTitle:"Juros estornados",cardInterestDetail:"Parcela de juros devolvida"} : isPendingReport
    ? {
        totalTitle: "Pendente em aberto",
        totalDetail: "Somente pedidos ainda pendentes no filtro",
        subtotalTitle: "Ingressos em aberto",
        subtotalDetail: "Base dos pedidos ainda pendentes",
        serviceFeeTitle: "Taxa em aberto",
        serviceFeeDetail: "Taxa dos pedidos ainda pendentes",
        cardInterestTitle: "Juros em aberto",
        cardInterestDetail: "Parcelamento dos pedidos ainda pendentes"
      }
    : {
        totalTitle: "Faturamento total",
        totalDetail: "Valor bruto pago",
        subtotalTitle: "Ingressos",
        subtotalDetail: "Valor base dos ingressos",
        serviceFeeTitle: "Taxa bilheteria",
        serviceFeeDetail: "Taxa de serviço configurada",
        cardInterestTitle: "Juros cartão",
        cardInterestDetail: "Acréscimo de parcelamento"
      };

  return (
    <AdminShell
      title="Pedidos"
      description="Gerencie pedidos gerados: pagos, pendentes, vencidos, cancelados ou estornados."
    >
      <section className="ordersDeskPage" aria-label="Gestão de pedidos">
        {params.canceled ? <div className="successBox spacedSection" role="status">Pedido {params.canceled} cancelado. A disponibilidade foi atualizada.</div> : null}
        {params.orderError ? <ErrorNotice message={params.orderError} className="spacedSection" /> : null}
        {admin.role === "OWNER" && !allowedEventIds ? <RefundSyncButton /> : null}
        {isRefundReport ? <p role="note">Período pela data do estorno registrada no Asaas (effectiveDate, com fallback para DONE/dateCreated), não pela data da compra. Estornos antigos sem essa informação usam a data de cancelamento registrada.</p> : null}
        <div className="ordersSummaryGrid">
          <article className="ordersSummaryCard">
            <span className="ordersMetricIcon ordersMetricIconTotal">▣</span>
            <div>
              <span>Total de pedidos</span>
              <strong>{summary.totalOrders}</strong>
              <small>Pedidos no filtro</small>
            </div>
          </article>
          <article className="ordersSummaryCard">
            <span className="ordersMetricIcon ordersMetricIconPaid">✓</span>
            <div>
              <span>{isRefundReport ? "Estornados" : "Pagos"}</span>
              <strong>{isRefundReport ? summary.refundedOrders : summary.paidOrders}</strong>
              <small>{isRefundReport ? "Estorno confirmado" : "Pagamento confirmado"}</small>
            </div>
          </article>
          <article className="ordersSummaryCard">
            <span className="ordersMetricIcon ordersMetricIconPending">◷</span>
            <div>
              <span>Pendentes</span>
              <strong>{summary.pendingOrders}</strong>
              <small>Aguardando pagamento</small>
            </div>
          </article>
          <article className="ordersSummaryCard">
            <span className="ordersMetricIcon ordersMetricIconExpired">×</span>
            <div>
              <span>Vencidos/Cancelados</span>
              <strong>{summary.canceledOrders}</strong>
              <small>Sem venda ativa</small>
            </div>
          </article>
          {!ticketsOnly ? (<article className="ordersSummaryCard ordersSummaryCardFinancial">
            <span className="ordersMetricIcon ordersMetricIconRevenue">$</span>
            <div>
              <span>{financialCopy.totalTitle}</span>
              <strong>{formatCurrency(summary.totalInCents)}</strong>
              <small>{financialCopy.totalDetail}</small>
            </div>
          </article>) : null}
          <article className="ordersSummaryCard ordersSummaryCardFinancial">
            <span className="ordersMetricIcon ordersMetricIconRevenue">R$</span>
            <div>
              <span>{financialCopy.subtotalTitle}</span>
              <strong>{formatCurrency(summary.subtotalInCents)}</strong>
              <small>{financialCopy.subtotalDetail}</small>
            </div>
          </article>
          {!ticketsOnly ? (<article className="ordersSummaryCard ordersSummaryCardFinancial">
            <span className="ordersMetricIcon ordersMetricIconPaid">%</span>
            <div>
              <span>{financialCopy.serviceFeeTitle}</span>
              <strong>{formatCurrency(summary.serviceFeeInCents)}</strong>
              <small>{financialCopy.serviceFeeDetail}</small>
            </div>
          </article>) : null}
          {!ticketsOnly ? (<article className="ordersSummaryCard ordersSummaryCardFinancial">
            <span className="ordersMetricIcon ordersMetricIconPending">CC</span>
            <div>
              <span>{financialCopy.cardInterestTitle}</span>
              <strong>{formatCurrency(summary.cardInterestInCents)}</strong>
              <small>{financialCopy.cardInterestDetail}</small>
            </div>
          </article>) : null}
        </div>
        {isPendingReport ? <p className="muted">Os cartões acima mostram apenas pedidos que continuam com status Pendente. O quadro abaixo inclui também tentativas vencidas ou canceladas do período, desde que a pessoa não tenha comprado para o mesmo evento.</p> : null}

        <section className="ordersFilterPanel" aria-label="Filtros de pedidos">
          <div className="ordersFilterHeader">
            <span aria-hidden="true">⌁</span>
            <h2>Filtros</h2>
          </div>
          <form className="ordersFilterForm" action="/admin/orders" method="get">
            <div className="ordersFilterGrid">
              <label className="field ordersPeriodField">
                <span>Período</span>
                <div className="ordersDateRange">
                  <input type="date" name="startDate" defaultValue={params.startDate || ""} aria-label="Data inicial" />
                  <input type="date" name="endDate" defaultValue={params.endDate || ""} aria-label="Data final" />
                </div>
                <div className="ordersQuickDateFilters" aria-label="Atalhos de período">
                  {dateRangePresets.map((preset) => {
                    const isActive = params.startDate === preset.startDate && params.endDate === preset.endDate;

                    return (
                      <OrdersDatePreset
                        aria-current={isActive ? "page" : undefined}
                        className={`ordersQuickDateButton ${isActive ? "isActive" : ""}`}
                        startDate={preset.startDate}
                        endDate={preset.endDate}
                        key={preset.label}
                      >
                        {preset.label}
                      </OrdersDatePreset>
                    );
                  })}
                </div>
              </label>
              <OrdersEventFilter key={`${params.eventActivity || "all"}:${params.eventId || "all"}`} events={events} eventId={params.eventId} eventActivity={params.eventActivity} />
              <label className="field">
                <span>Cidade (opcional)</span>
                <select name="city" defaultValue={params.city || ""}>
                  <option value="">Todas as cidades</option>
                  {cityOptions.map((city) => (
                    <option value={city} key={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Estado (opcional)</span>
                <select name="state" defaultValue={params.state || ""}>
                  <option value="">Todos os estados</option>
                  {stateOptions.map((state) => (
                    <option value={state} key={state}>
                      {state}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Status</span>
                <select name="status" defaultValue={params.status || ""}>
                  <option value="">Todos os status</option>
                  {Object.entries(orderStatusLabels).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Origem da venda</span>
                <select name="origin" defaultValue={params.origin === "paid_whatsapp" ? "paid_whatsapp" : ""}>
                  <option value="">Todas as origens</option>
                  <option value="paid_whatsapp">WhatsApp · anúncio</option>
                </select>
              </label>
            </div>

            <label className="field ordersSearchField">
              <span>Buscar</span>
              <input name="search" placeholder="Pedido, nome, e-mail, telefone, CPF ou evento" defaultValue={params.search || ""} />
            </label>

            <div className="ordersFilterActions">
              <button className="ordersPrimaryButton" type="submit">
                Filtrar
              </button>
              <Link className="ordersSecondaryButton" href="/admin/orders">
                Limpar filtros
              </Link>
              <label className="field">
                <span>Tipo de relatório</span>
                <select name="report" defaultValue={params.report === "sectors" ? "sectors" : "summary"}>
                  <option value="sectors">Ingressos por evento e categoria</option>
                  <option value="summary">Resumo financeiro por evento</option>
                </select>
              </label>
              <button className="ordersSecondaryButton ordersExportButton" type="submit" formAction="/admin/orders/export">
                Exportar PDF
              </button>
            </div>
            <p className="muted">O relatório por categoria separa cada ingresso e mostra o total de solidários por evento. Com status Pago, conta ingressos válidos pela data do pagamento. Com status Estornado, mostra ingressos devolvidos por categoria, sem taxas e juros, pela data do estorno. Mesas e camarotes mantêm sua identificação. O filtro de situação considera os eventos ativos hoje, independentemente do período de vendas. A origem WhatsApp · anúncio conta apenas pedidos com indicação registrada de encaminhamento de anúncio da Meta; pedidos antigos sem essa confirmação não são atribuídos automaticamente.</p>
          </form>
        </section>

        {isPendingReport ? (
          <section className="ordersLostPanel" aria-label="Oportunidades de vendas perdidas">
            <div className="ordersTableHeader">
              <div>
                <h2>Pedidos não convertidos até agora</h2>
                <p>Pedidos encerrados sem pagamento, sem compra posterior identificada pelo mesmo CPF, telefone ou e-mail no mesmo evento.</p>
              </div>
              <div className="ordersLostExportActions">
                <Link className="ordersSecondaryButton" href={`/admin/orders/lost-opportunities/export/pdf?${lostExportParams.toString()}`}>Exportar PDF</Link>
                <Link className="ordersSecondaryButton" href={`/admin/orders/lost-opportunities/export?${lostExportParams.toString()}`}>Baixar CSV</Link>
              </div>
            </div>
            <div className="ordersLostMetrics">
              <div><span>Contatos sem compra</span><strong>{lostTotals.people}</strong></div>
              <div><span>Pedidos não pagos</span><strong>{lostTotals.orders}</strong></div>
              <div><span>Ingressos potenciais</span><strong>{lostTotals.admissions}</strong></div>
              {!ticketsOnly ? <><div><span>Ingressos não convertidos</span><strong>{formatCurrency(lostTotals.ticketPotentialInCents)}</strong></div><div><span>Taxas potenciais</span><strong>{formatCurrency(lostTotals.feePotentialInCents)}</strong></div></> : null}
            </div>
            <p className="muted">Cada contato conta uma vez por evento. Tentativas repetidas usam só o último pedido; compras posteriores, mesmo em outro nome com contato igual, retiram a oportunidade. Pagamentos ainda pendentes ficam fora. O indicador é recalculado e não representa faturamento nem perda definitiva enquanto o evento pode receber novas compras.</p>
            <div className="ordersTableWrap">
              <table className="ordersDeskTable">
                <thead><tr><th>Evento</th><th>Contatos sem compra</th><th>Pedidos encerrados</th><th>Ingressos potenciais</th>{!ticketsOnly ? <><th>Ingressos (R$)</th><th>Taxas (R$)</th></> : null}</tr></thead>
                <tbody>{lostOpportunities.map((row) => <tr key={row.eventId}>
                  <td data-label="Evento">{row.eventTitle}</td>
                  <td data-label="Contatos sem compra">{row.people}</td>
                  <td data-label="Pedidos não pagos">{row.orders}</td>
                  <td data-label="Ingressos potenciais">{row.admissions}</td>
                  {!ticketsOnly ? <><td data-label="Ingressos">{formatCurrency(row.ticketPotentialInCents)}</td><td data-label="Taxas">{formatCurrency(row.feePotentialInCents)}</td></> : null}
                </tr>)}</tbody>
              </table>
              {!lostOpportunities.length ? <p className="muted">Nenhum pedido encerrado sem recompra identificada para estes filtros.</p> : null}
            </div>
          </section>
        ) : null}

        <section className="ordersTablePanel" aria-label="Lista de pedidos">
          <div className="ordersTableHeader">
            <div>
              <h2>Lista de pedidos</h2>
              <p>Mostrando {orders.length} de {totalCount} pedido(s)</p>
            </div>
          </div>

          {orders.length === 0 ? (
            <div className="ordersEmptyState">Nenhum pedido encontrado com estes filtros.</div>
          ) : (
            <div className="ordersTableWrap">
              <div className="ordersMobileCards">
                {orders.map((order) => {
                  const breakdown = getOrderFinancialBreakdown(order);
                  const payment = paymentMethodLabel(order.payment);
                  const fulfillmentWarning = paidFulfillmentWarning(order.payment?.failureReason);
                  const referenceDate = getOrderReferenceDate(order);
                  const admissions = breakdown.ticketLines.reduce((sum, item) => sum + item.admissions, 0);
                  return <details className="ordersMobileCard" key={order.id}>
                    <summary>
                      <span className="ordersMobileCardHeading"><strong>{order.customer.name}</strong><span className={`ordersStatusBadge ${orderStatusClasses[order.status] ?? "neutral"}`}>{orderStatusLabels[order.status] ?? order.status}</span></span>
                      {fulfillmentWarning ? <span role="alert" className="ordersSourceBadge">{fulfillmentWarning}</span> : null}
                      {order.utmSource?.toLowerCase() === "whatsapp" && order.utmMedium?.toLowerCase() === "meta_ads" && order.utmTerm === "verified_meta_referral" ? <span className="ordersSourceBadge">WhatsApp · anúncio</span> : null}
                      <span className="ordersMobileEvent">{order.event.title}</span>
                      <span className="ordersMobileCardTotals"><span>{admissions} {pluralizeTicket(admissions)} · {payment.title}</span><strong>{formatCurrency(breakdown.ticketSubtotalInCents)}</strong></span>
                      <span className="ordersMobileCardFoot"><small>{formatDateTime(referenceDate)}</small><span>Detalhes <b aria-hidden="true">⌄</b></span></span>
                    </summary>
                    <dl>
                      <dt>Pedido</dt><dd>{order.code}</dd>
                      <dt>Contato</dt><dd>{order.customer.email}<br />{order.customer.phone || "Telefone não informado"}<br />CPF: {formatCpf(order.customer.document)}</dd>
                      <dt>Local</dt><dd>{order.event.venueName} · {order.event.city}, {order.event.state}</dd>
                      <dt>Ingressos</dt><dd>{breakdown.ticketLines.map(item => <p key={item.label}>{item.admissions} {pluralizeTicket(item.admissions)} · {item.label}{item.admissions !== item.quantity ? ` (${item.quantity} ${purchaseUnitLabel(item)})` : ""}</p>)}</dd>
                      <dt>Valor vendido</dt><dd>{formatCurrency(breakdown.ticketSubtotalInCents)} · Somente ingressos</dd>
                      {!ticketsOnly ? <><dt>Taxas</dt><dd>{breakdown.feeLines.map(fee => <p key={fee.label}>{fee.label}: {fee.value}</p>)}</dd></> : null}
                      <dt>Pagamento</dt><dd>{payment.title} · {payment.detail}</dd>
                    </dl>
                    {order.status === "PENDING_PAYMENT" && !ticketsOnly ? <details className="ordersCancelControl">
                      <summary>Cancelar pedido</summary>
                      <form action={cancelPendingOrderAction}>
                        <input type="hidden" name="orderCode" value={order.code} />
                        <p>Confirme apenas se este pedido ainda não foi pago.</p>
                        <button type="submit" className="secondaryButton">Confirmar cancelamento</button>
                      </form>
                    </details> : null}
                  </details>;
                })}
              </div>
              <table className="ordersDeskTable">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Cliente</th>
                    <th>Evento</th>
                    <th>Ingressos</th>
                    <th>Cidade</th>
                    <th>Data de referência</th>
                    <th>Valor vendido</th>
                    {!ticketsOnly ? <th>Taxas</th> : null}
                    <th>Status</th>
                    <th>Pagamento</th>
                    {!ticketsOnly ? <th>Ações</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => {
                    const payment = paymentMethodLabel(order.payment);
                    const fulfillmentWarning = paidFulfillmentWarning(order.payment?.failureReason);
                    const breakdown = getOrderFinancialBreakdown(order);
                    const referenceDate = getOrderReferenceDate(order);

                    return (
                      <tr key={order.id}>
                        <td className="ordersCodeCell" data-label="Pedido">
                          <strong>{order.code}</strong>
                          {fulfillmentWarning ? <span role="alert" className="ordersSourceBadge">{fulfillmentWarning}</span> : null}
                          {order.utmSource?.toLowerCase() === "whatsapp" && order.utmMedium?.toLowerCase() === "meta_ads" && order.utmTerm === "verified_meta_referral" ? <span className="ordersSourceBadge">WhatsApp · anúncio</span> : null}
                        </td>
                        <td className="ordersCustomerCell" data-label="Cliente">
                          <strong>{order.customer.name}</strong>
                          <span>{order.customer.email}</span>
                          <span>{order.customer.phone || "Telefone não informado"}</span>
                          <span>CPF: {formatCpf(order.customer.document)}</span>
                        </td>
                        <td className="ordersEventCell" data-label="Evento">
                          <strong>{order.event.title}</strong>
                          <span>{order.event.venueName}</span>
                        </td>
                        <td className="ordersTicketItemsCell" data-label="Ingressos">
                          {breakdown.ticketLines.map((item) => (
                            <span key={item.label}>
                              <strong>
                                {item.admissions} {pluralizeTicket(item.admissions)}
                              </strong>{" "}
                              {item.label}
                              {item.admissions !== item.quantity
                                ? ` (${item.quantity} ${purchaseUnitLabel(item)})`
                                : ""}
                            </span>
                          ))}
                        </td>
                        <td className="ordersCityCell" data-label="Cidade">
                          <strong>{order.event.city}</strong>
                          <span>{order.event.state}</span>
                        </td>
                        <td className="ordersDateCell" data-label="Data">{formatDateTime(referenceDate)}</td>
                        <td className="ordersValueCell" data-label="Valor vendido">
                          <strong>{formatCurrency(breakdown.ticketSubtotalInCents)}</strong>
                          <span>Somente ingressos</span>
                        </td>
                        {!ticketsOnly ? (<td className="ordersFeesCell" data-label="Taxas">
                          {breakdown.feeLines.map((fee) => (
                            <span key={fee.label}>
                              <strong>{fee.label}</strong>
                              {fee.value}
                            </span>
                          ))}
                        </td>) : null}
                        <td data-label="Status">
                          <span className={`ordersStatusBadge ${orderStatusClasses[order.status] ?? "neutral"}`}>
                            {orderStatusLabels[order.status] ?? order.status}
                          </span>
                        </td>
                        <td className="ordersPaymentCell" data-label="Pagamento">
                          <strong>{payment.title}</strong>
                          <span>{payment.detail}</span>
                        </td>
                        {!ticketsOnly ? <td data-label="Ações">
                          {order.status === "PENDING_PAYMENT" ? <details className="ordersCancelControl">
                            <summary>Cancelar pedido</summary>
                            <form action={cancelPendingOrderAction}>
                              <input type="hidden" name="orderCode" value={order.code} />
                              <p>Confirme apenas se este pedido ainda não foi pago.</p>
                              <button type="submit" className="secondaryButton">Confirmar cancelamento</button>
                            </form>
                          </details> : null}
                        </td> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>
    </AdminShell>
  );
}
