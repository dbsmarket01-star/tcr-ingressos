"use client";

import { useState } from "react";

export function AccountOneCutoverButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function prepare() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/finance/ledger", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "prepare-account1" }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Falha na preparação");
      setMessage("Marco inicial da conta 1 registrado. As vendas ainda não foram ativadas.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha na preparação");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button className="button" type="button" onClick={prepare} disabled={busy}>
        {busy ? "Conferindo conta e extrato..." : "Registrar marco inicial"}
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
