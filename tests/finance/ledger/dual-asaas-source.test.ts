import { describe, expect, it } from "vitest";
import { combineAsaasAccountSnapshots } from "@/features/finance/ledger/dual-asaas-source";
import type { FinancialSnapshot } from "@/features/finance/ledger/reconciliation";

const snapshot = (accountId: string): FinancialSnapshot => ({
  accountId,
  startDate: "2026-12-28",
  endDate: "2026-12-29",
  capturedAt: "2026-12-29T12:00:00.000Z",
  complete: true,
  closingBalanceInCents: 50000,
  issues: [],
  charges: [],
  transactions: [],
});
const cutover = {
  startsOn: "2026-12-28",
  openingCashInCents: 40000,
  baselineTransactions: ["old-transaction"],
  baselineCharges: ["old-charge"],
};

describe("Asaas account 1 ledger cutover", () => {
  it("excludes pre-cutover movements and adds only the new wallet delta", () => {
    const legacy = snapshot("legacy");
    const account1 = snapshot("account1");
    account1.closingBalanceInCents = 40250;
    account1.transactions = [
      { id: "old-transaction", type: "PAYMENT_RECEIVED", amountInCents: 40000, date: "2026-12-28", paymentId: null, splitId: null },
      { id: "new-transaction", type: "PAYMENT_RECEIVED", amountInCents: 250, date: "2026-12-29", paymentId: "new-charge", splitId: null },
    ];
    account1.charges = [
      { id: "old-charge", orderCode: "OTHER", grossInCents: 40000, netInCents: 40000, paidDate: "2026-12-28", creditDate: "2026-12-28", status: "RECEIVED", refunds: [] },
      { id: "new-charge", orderCode: "ING-1", grossInCents: 250, netInCents: 250, paidDate: "2026-12-29", creditDate: "2026-12-29", status: "RECEIVED", refunds: [] },
    ];
    const merged = combineAsaasAccountSnapshots(legacy, account1, cutover);
    expect(merged.complete).toBe(true);
    expect(merged.closingBalanceInCents).toBe(50250);
    expect(merged.transactions.map((row) => row.id)).toEqual(["new-transaction"]);
    expect(merged.charges.map((row) => row.id)).toEqual(["new-charge"]);
  });

  it("blocks certification if the account-1 balance differs from its statement", () => {
    const account1 = snapshot("account1");
    account1.transactions = [
      { id: "new-transaction", type: "PAYMENT_RECEIVED", amountInCents: 250, date: "2026-12-29", paymentId: null, splitId: null },
    ];
    const merged = combineAsaasAccountSnapshots(snapshot("legacy"), account1, cutover);
    expect(merged.complete).toBe(false);
    expect(merged.issues).toContain("ACCOUNT_1_STATEMENT_BALANCE_MISMATCH");
  });
});
