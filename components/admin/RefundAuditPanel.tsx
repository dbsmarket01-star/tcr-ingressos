"use client";
import { useRef, useState } from "react";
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
  const [codes,setCodes] = useState("");
  const checkpoint = useRef({ charges: [] as RefundCharge[], offset: 0, complete: false });
  async function preview() {
    setBusy(true);
    setReady(false);
    setResults([]);
    setApplied([]);
    try {
      const selectedCodes = [...new Set(codes.toUpperCase().split(/[\s,;]+/).filter(Boolean))];
      const orders = await refundAuditOrders(selectedCodes);
      if(selectedCodes.length) {
        const rows: Result[] = [];
        for(const p of orders) {
          const {decision} = await confirmRefundCandidate(p.id);
          rows.push({paymentId:p.id,code:p.order.code,event:p.order.event.title,reason:decision.reason,eligible:decision.eligible,amountInCents:decision.amountInCents,confirmedSplitRefundInCents:decision.charges.reduce((s,c)=>s+c.splitRefundInCents,0),evidence:decision});
          setMessage(`Revisando pedidos selecionados: ${rows.length}/${orders.length}. Nenhum pedido alterado.`);
          await delay();
        }
        setResults(rows);setReady(true);
        setMessage(`Prévia selecionada concluída: ${rows.filter(r=>r.eligible).length} estornos integrais confirmados; ${selectedCodes.length-orders.length} códigos não localizados.`);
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
          confirmedSplitRefundInCents: decision?.charges.reduce((sum,c)=>sum+c.splitRefundInCents,0)??0,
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
        row.confirmedSplitRefundInCents=check.decision.charges.reduce((sum,c)=>sum+c.splitRefundInCents,0);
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
  return (
    <section className="card" style={{ padding: 24 }}>
      <p>
        Primeiro fazemos uma prévia somente de leitura. A aplicação consulta
        novamente o Asaas, preserva o histórico e não revende ingressos
        utilizados ou de eventos encerrados. Estornos parciais ficam para
        revisão.
      </p>
      <label style={{display:"block",marginBottom:16}}>Pedidos específicos (opcional)
        <textarea aria-label="Pedidos específicos" disabled={busy} value={codes} onChange={e=>setCodes(e.target.value)} placeholder="Deixe vazio para todos; ou cole códigos de pedidos separados por espaço." style={{display:"block",width:"100%",minHeight:60}} />
      </label>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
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
        <button
          className="button"
          disabled={busy || !ready || !results.some((r) => r.eligible)}
          onClick={apply}
        >
          Aplicar estornos confirmados
        </button>
      </div>
      <p role="status" aria-live="polite">
        {message}
      </p>
      {results.length > 0 && (
        <>
          <h2>
            Estornos confirmados: {results.filter((r) => r.eligible).length}
          </h2>
          <p>
            Pendências para revisão: {pending.length}. A ausência nesta conta
            não comprova ausência de estorno.
          </p>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Evento</th>
                  <th>Valor estornado</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {results
                  .filter((r) => r.eligible)
                  .map((r) => (
                    <tr key={r.paymentId}>
                      <td>{r.code}</td>
                      <td>{r.event}</td>
                      <td>
                        {(r.amountInCents / 100).toLocaleString("pt-BR", {
                          style: "currency",
                          currency: "BRL",
                        })}
                      </td>
                      <td>
                        {applied.find((a) => a.paymentId === r.paymentId)
                          ?.reason ??
                          (applied.some((a) => a.paymentId === r.paymentId)
                            ? "Conciliado"
                            : "Confirmado no Asaas")}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
