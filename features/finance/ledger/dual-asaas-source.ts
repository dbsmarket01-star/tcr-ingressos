import { snapshotSchema, type FinancialSnapshot } from "./reconciliation";

type Cutover = {
  startsOn: string;
  openingCashInCents: number;
  baselineTransactions: string[];
  baselineCharges: string[];
};

/**
 * Account 1 is an existing wallet. Only its movements after the checkpoint
 * belong to this ledger; its earlier balance must never become producer cash.
 */
export function combineAsaasAccountSnapshots(
  legacy: FinancialSnapshot,
  account1: FinancialSnapshot,
  cutover: Cutover,
): FinancialSnapshot {
  if (account1.startDate !== cutover.startsOn || account1.endDate !== legacy.endDate)
    throw new Error("ASAAS_ACCOUNT_1_SNAPSHOT_SCOPE_MISMATCH");
  const baselineTransactions = new Set(cutover.baselineTransactions);
  const baselineCharges = new Set(cutover.baselineCharges);
  const transactions = account1.transactions.filter((row) => !baselineTransactions.has(row.id));
  const charges = account1.charges.filter(
    (charge) =>
      !baselineCharges.has(charge.id) &&
      Boolean(charge.paidDate && charge.paidDate >= cutover.startsOn),
  );
  const issues = [...legacy.issues, ...account1.issues];
  const account1Closing = account1.closingBalanceInCents ??
    (transactions.length === 0 ? cutover.openingCashInCents : null);
  if (account1Closing === null) issues.push("ACCOUNT_1_CLOSING_BALANCE_MISSING");
  const transactionDelta = transactions.reduce((sum, row) => sum + row.amountInCents, 0);
  if (
    account1Closing !== null &&
    account1Closing - cutover.openingCashInCents !== transactionDelta
  ) issues.push("ACCOUNT_1_STATEMENT_BALANCE_MISMATCH");
  if (legacy.closingBalanceInCents === null)
    issues.push("LEGACY_CLOSING_BALANCE_MISSING");
  return snapshotSchema.parse({
    ...legacy,
    capturedAt: new Date().toISOString(),
    complete: legacy.complete && account1.complete && issues.length === 0,
    closingBalanceInCents:
      legacy.closingBalanceInCents !== null && account1Closing !== null
        ? legacy.closingBalanceInCents + account1Closing - cutover.openingCashInCents
        : null,
    issues,
    charges: [...legacy.charges, ...charges],
    transactions: [...legacy.transactions, ...transactions],
  });
}
