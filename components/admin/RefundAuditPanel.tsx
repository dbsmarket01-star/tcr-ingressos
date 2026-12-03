"use client";
import { useRef, useState } from "react";
import styles from "./RefundAuditPanel.module.css";
import {
  refundAuditOrders,
  refundAuditPage,
  confirmRefundCandidate,
  synchronizeRefund,
} from "@/app/admin/orders/refund-actions";
import {
  evaluateAsaasRefund,
  type RefundCharge,
} from "@/features/payments/asaas-refund-policy";
type Result = {
  paymentId: string;
  code: string;
  event: string;
  reason: string | null;
  eligible: boolean;
  amountInCents: number;
  confirmedSplitRefundInCents: number;
  evidence?: unknown;
};
const delay = () => new Promise((r) => setTimeout(r, 3500));
export function RefundAuditPanel() {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [results, setResults] = useState<Result[]>([]),
    [applied, setApplied] = useState<
      Awaited<ReturnType<typeof synchronizeRefund>>[]
    >([]),
    [ready, setReady] = useState(false);
  const [codes, setCodes] = useState("");
  const [search, setSearch] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const checkpoint = useRef({
    charges: [] as RefundCharge[],
    offset: 0,
    complete: false,
  });
  async function preview() {
    setBusy(true);
    setReady(false);
    setConfirmed(false);
    setResults([]);
    setApplied([]);
    try {
      const selectedCodes = [
        ...new Set(
          codes
            .toUpperCase()
            .split(/[\s,;]+/)
            .filter(Boolean),
        ),
      ];
      const orders = await refundAuditOrders(selectedCodes);
      if (selectedCodes.length) {
        const rows: Result[] = [];
        for (const p of orders) {
          const { decision } = await confirmRefundCandidate(p.id);
          rows.push({
            paymentId: p.id,
            code: p.order.code,
            event: p.order.event.title,
            reason: decision.reason,
            eligible: decision.eligible,
            amountInCents: decision.amountInCents,
            confirmedSplitRefundInCents: decision.charges.reduce(
              (s, c) => s + c.splitRefundInCents,
              0,
            ),
            evidence: decision,
          });
          setMessage(
            `Revisando pedidos selecionados: ${rows.length}/${orders.length}. Nenhum pedido alterado.`,
          );
          await delay();
        }
        setResults(rows);
        setReady(true);
        setMessage(
          `Prévia selecionada concluída: ${rows.filter((r) => r.eligible).length} estornos integrais confirmados; ${selectedCodes.length - orders.length} códigos não localizados.`,
        );
        return;
      }
      const saved = checkpoint.current;
      const charges = saved.charges;
      let offset = saved.offset;
      while (!saved.complete) {
        const page = await refundAuditPage(offset);
        charges.push(...page.data);
        setMessage(
          `${charges.length} cobranças consultadas no Asaas. Nenhum pedido alterado.`,
        );
        saved.complete = !page.hasMore;
        offset += 100;
        saved.offset = offset;
        if (saved.complete) break;
        await delay();
      }
      const indexed = new Map(charges.map((c) => [c.id, c]));
      const unique = [...indexed.values()];
      const period = {
        from: new Date("2026-11-01T00:00:00-03:00"),
        to: new Date(),
      };
      const rows: Result[] = [];
      for (const p of orders) {
        const anchor = indexed.get(p.externalId ?? "");
        const decision = anchor
          ? evaluateAsaasRefund(
              anchor.installment
                ? unique.filter((c) => c.installment === anchor.installment)
                : [anchor],
              {
                code: p.order.code,
                totalInCents: p.order.totalInCents,
                externalId: p.externalId!,
              },
              period,
            )
          : null;
        rows.push({
          paymentId: p.id,
          code: p.order.code,
          event: p.order.event.title,
          reason:
            decision?.reason ??
            (decision?.eligible ? null : "PAYMENT_NOT_FOUND_IN_ACCOUNT"),
          eligible: decision?.eligible ?? false,
          amountInCents: decision?.amountInCents ?? 0,
          confirmedSplitRefundInCents:
            decision?.charges.reduce(
              (sum, c) => sum + c.splitRefundInCents,
              0,
            ) ?? 0,
        });
      }
      // Re-read each candidate and all its installments before exposing the apply action.
      const candidates = rows.filter((r) => r.eligible);
      let confirmed = 0;
      for (const row of candidates) {
        const check = await confirmRefundCandidate(row.paymentId);
        row.eligible = check.decision.eligible;
        row.reason = check.decision.reason;
        row.evidence = check.decision;
        row.amountInCents = check.decision.amountInCents;
        row.confirmedSplitRefundInCents = check.decision.charges.reduce(
          (sum, c) => sum + c.splitRefundInCents,
          0,
        );
        confirmed++;
        setMessage(
          `Confirmando prévia: ${confirmed}/${candidates.length}. Nenhum pedido alterado.`,
        );
        await delay();
      }
      setResults(rows);
      setReady(true);
      setMessage(
        `Prévia concluída: ${orders.length} pedidos locais; ${rows.filter((r) => r.eligible).length} estornos integrais confirmados. Baixe a prévia antes de aplicar.`,
      );
    } catch {
      setMessage(
        "Consulta interrompida. Nenhuma correção aplicada. Aguarde alguns minutos e consulte novamente nesta tela para retomar do ponto salvo; a API pode estar indisponível ou limitada.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (busy || !ready || !confirmed) return;
    setBusy(true);
    const done: Awaited<ReturnType<typeof synchronizeRefund>>[] = [];
    try {
      for (const row of results.filter((r) => r.eligible)) {
        const outcome = await synchronizeRefund(row.paymentId);
        done.push(outcome);
        setApplied([...done]);
        setMessage(
          `${done.length}/${results.filter((r) => r.eligible).length} pedidos conciliados; ${done.reduce((n, r) => n + r.canceledTickets, 0)} QR Codes cancelados.`,
        );
        await delay();
      }
      setMessage(
        `Conciliação concluída: ${done.filter((r) => r.applied).length} pedidos corrigidos. Confira as retenções de estoque e exceções no arquivo de auditoria.`,
      );
      setReady(false);
      checkpoint.current = { charges: [], offset: 0, complete: false };
    } catch {
      setReady(false);
      setConfirmed(false);
      setMessage(
        "Conciliação interrompida. Resultados já confirmados foram preservados. Baixe a auditoria e execute uma nova prévia para retomar.",
      );
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            emittedAt: new Date(),
            periodStart: "2026-11-01",
            datePolicy:
              "Asaas effectiveDate; fallback DONE/dateCreated sinalizado no banco",
            preview: results,
            applied,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "auditoria-estornos-tcr.json";
    a.click();
    URL.revokeObjectURL(url);
  }
  const pending = results.filter(
    (r) =>
      !r.eligible &&
      !["NO_COMPLETED_REFUND", "OUTSIDE_REFUND_PERIOD"].includes(
        r.reason ?? "",
      ),
  );
  const eligible = results.filter((r) => r.eligible);
  const total = eligible.reduce((n, r) => n + r.amountInCents, 0);
  const corrected = applied.filter((r) => r.applied);
  const money = (n: number) =>
    (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const events = [...new Set(results.map((r) => r.event))].sort();
  const groups = events
    .map((event) => ({
      event,
      rows: eligible.filter((r) => r.event === event),
    }))
    .map((g) => ({
      ...g,
      total: g.rows.reduce((n, r) => n + r.amountInCents, 0),
    }))
    .filter((g) => g.rows.length)
    .sort((a, b) => b.total - a.total);
  const reasons: Record<string, string> = {
    PAYMENT_NOT_FOUND_IN_ACCOUNT: "Cobrança não localizada nesta conta",
    CHARGE_ORDER_AMOUNT_MISMATCH: "Valor da cobrança diverge do pedido",
    UNSAFE_ORDER_LINK: "Vínculo com o pedido requer conferência",
    LINKED_PAYMENT_MISSING: "Cobrança vinculada não localizada",
    DUPLICATE_PAYMENT: "Evidência duplicada",
    CHARGEBACK_REQUIRES_REVIEW: "Contestação em análise",
    REFUND_DATE_MISSING: "Data do estorno não comprovada",
    PARTIAL_OR_INCONSISTENT_REFUND: "Estorno parcial ou inconsistente",
    REFUND_NOT_COMPLETED: "Estorno ainda não concluído",
    PARTIAL_REFUND_REQUIRES_REVIEW: "Estorno parcial: revisão necessária",
    REFUND_EXCEEDS_ORDER: "Estorno acima do valor do pedido",
    USED_TICKET_STOCK_HELD: "Corrigido • estoque retido por uso",
    EVENT_NOT_OPEN_STOCK_HELD: "Corrigido • evento fora de venda",
    PREVIOUSLY_CANCELED_TICKET_STOCK_HELD:
      "Estoque retido: cancelamento anterior",
    SEAT_OWNERSHIP_CONFLICT: "Vínculo do assento requer revisão",
    STOCK_COUNTER_REQUIRES_REVIEW: "Contagem de estoque requer revisão",
    LOCAL_STATE_REQUIRES_REVIEW: "Situação do pedido requer revisão",
    REFUND_REGRESSION_REQUIRES_REVIEW: "Histórico de estornos requer revisão",
  };
  const label = (reason: string | null) =>
    reason
      ? (reasons[reason] ?? "Revisão necessária: consulte a auditoria")
      : "Confirmado no Asaas";
  const visible = (r: Result) =>
    (!eventFilter || r.event === eventFilter) &&
    `${r.code} ${r.event}`
      .toLocaleLowerCase("pt-BR")
      .includes(search.toLocaleLowerCase("pt-BR"));
  const table = (rows: Result[], review = false) => (
    <div
      className={styles.tableWrap}
      tabIndex={0}
      role="region"
      aria-label={review ? "Pendências da consulta" : "Pedidos confirmados"}
    >
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Pedido / evento</th>
            <th>Valor confirmado</th>
            <th>Situação</th>
          </tr>
        </thead>
        <tbody>
          {rows.filter(visible).map((r) => {
            const outcome = applied.find((a) => a.paymentId === r.paymentId);
            return (
              <tr key={r.paymentId}>
                <td>
                  <strong className={styles.code}>{r.code}</strong>
                  <span>{r.event}</span>
                </td>
                <td className={styles.money}>
                  {r.eligible ? money(r.amountInCents) : "A conferir"}
                </td>
                <td>
                  <span className={review ? styles.warningBadge : styles.badge}>
                    {outcome
                      ? outcome.reason
                        ? label(outcome.reason)
                        : outcome.applied
                          ? "Corrigido no sistema"
                          : "Já conciliado"
                      : label(r.reason)}
                  </span>
                  {!review && (
                    <small>
                      Split:{" "}
                      {r.confirmedSplitRefundInCents > 0
                        ? `${money(r.confirmedSplitRefundInCents)} com reversão confirmada`
                        : "reversão não confirmada"}
                    </small>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.some(visible) && (
        <p className={styles.empty}>Nenhum pedido neste filtro.</p>
      )}
    </div>
  );
  return (
    <div className={styles.panel}>
      <section className={styles.section}>
        <div className={styles.heading}>
          <div>
            <span className={styles.eyebrow}>CONCILIAÇÃO ASAAS</span>
            <h2>Consulta de estornos</h2>
            <p>
              Desde 01/11/2026 até a consulta atual. Consulte a prévia antes de
              aplicar qualquer correção.
            </p>
          </div>
          <span className={styles.badge}>Histórico preservado</span>
        </div>
        <details className={styles.advanced}>
          <summary>Selecionar pedidos específicos (opcional)</summary>
          <label>
            Pedidos específicos
            <textarea
              aria-label="Pedidos específicos"
              disabled={busy}
              value={codes}
              onChange={(e) => {
                setCodes(e.target.value);
                setReady(false);
                setConfirmed(false);
              }}
              placeholder="Deixe vazio para todos; ou cole códigos de pedidos separados por espaço."
            />
          </label>
        </details>
        <div className={styles.actions}>
          <button className="button" disabled={busy} onClick={preview}>
            Consultar prévia no Asaas
          </button>
          <button
            className="button secondary"
            disabled={!results.length}
            onClick={download}
          >
            Baixar auditoria
          </button>
        </div>
        <p className={styles.status} role="status" aria-live="polite">
          {message ||
            "Pronto para consultar. A prévia não movimenta dinheiro nem altera pedidos."}
        </p>
      </section>
      <section className={styles.cards} aria-label="Resumo financeiro">
        <div className={styles.metric}>
          <span>Confirmados na prévia</span>
          <strong>{eligible.length}</strong>
          <small>Pedidos com estorno integral no Asaas</small>
        </div>
        <div className={styles.metric}>
          <span>Valor na prévia</span>
          <strong>{money(total)}</strong>
          <small>Valor local dos pedidos • não representa saldo em caixa</small>
        </div>
        <div className={`${styles.metric} ${styles.warning}`}>
          <span>Pendências da consulta</span>
          <strong>{pending.length}</strong>
          <small>Sem aplicação automática</small>
        </div>
        <div className={`${styles.metric} ${styles.applied}`}>
          <span>Corrigidos nesta execução</span>
          <strong>{corrected.length}</strong>
          <small>
            {money(
              eligible
                .filter((r) =>
                  corrected.some((a) => a.paymentId === r.paymentId),
                )
                .reduce((n, r) => n + r.amountInCents, 0),
            )}{" "}
            em pedidos corrigidos
          </small>
        </div>
      </section>
      {results.length > 0 && (
        <>
          <section className={styles.section}>
            <h2>Por evento</h2>
            <p>Distribuição dos valores confirmados nesta prévia.</p>
            {groups.length ? (
              groups.map((g) => (
                <div className={styles.event} key={g.event}>
                  <div>
                    <strong>{g.event}</strong>
                    <span>
                      {g.rows.length} pedido(s) · {money(g.total)}
                    </span>
                  </div>
                  <div className={styles.track}>
                    <div
                      style={{
                        width: `${Math.max(1, (g.total / (groups[0].total || 1)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))
            ) : (
              <p className={styles.empty}>
                Nenhum estorno integral confirmado nesta consulta.
              </p>
            )}
          </section>
          <section className={styles.section}>
            <h2>Pedidos confirmados</h2>
            <p>Acompanhe o resultado de cada correção.</p>
            <div className={styles.filters}>
              <label>
                Buscar pedido ou evento
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Código do pedido ou nome do evento"
                />
              </label>
              <label>
                Evento
                <select
                  value={eventFilter}
                  onChange={(e) => setEventFilter(e.target.value)}
                >
                  <option value="">Todos os eventos</option>
                  {events.map((event) => (
                    <option key={event}>{event}</option>
                  ))}
                </select>
              </label>
            </div>
            {table(eligible)}
          </section>
          <section className={styles.section}>
            <h2>
              Pendências{" "}
              <span className={styles.warningBadge}>{pending.length}</span>
            </h2>
            <p>
              Ausência nesta conta não comprova ausência de estorno. Os filtros
              acima também se aplicam a esta lista.
            </p>
            {table(pending, true)}
          </section>
        </>
      )}
      <section className={`${styles.section} ${styles.application}`}>
        <span className={styles.eyebrow}>APLICAÇÃO NO SISTEMA</span>
        <h2>Conciliar pedidos confirmados</h2>
        <p>
          Cada cobrança será conferida novamente. Ingressos utilizados, vínculos
          inseguros e eventos encerrados não têm estoque liberado
          automaticamente. Não serão solicitados novos reembolsos.
        </p>
        <label className={styles.confirmation}>
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy || !ready || !eligible.length}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>
            Conferi a prévia de <strong>{eligible.length} pedidos</strong>,
            totalizando <strong>{money(total)}</strong>. Os filtros de
            visualização não alteram este lote.
          </span>
        </label>
        <button
          className="button"
          disabled={busy || !ready || !confirmed || !eligible.length}
          onClick={apply}
        >
          Aplicar estornos confirmados
        </button>
        <p className={styles.note}>
          Baixe a auditoria antes e depois da aplicação. O ponto de consulta é
          preservado enquanto esta página permanecer aberta.
        </p>
      </section>
    </div>
  );
}
