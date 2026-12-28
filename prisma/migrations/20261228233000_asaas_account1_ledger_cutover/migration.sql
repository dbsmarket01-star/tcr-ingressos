ALTER TABLE "FinancialLedgerAccount"
  ADD COLUMN "account1ProviderAccountId" TEXT,
  ADD COLUMN "account1StartsOn" TIMESTAMP(3),
  ADD COLUMN "account1OpeningCashInCents" BIGINT,
  ADD COLUMN "account1BaselineTransactions" JSONB,
  ADD COLUMN "account1BaselineCharges" JSONB;
