-- Permit only the first, complete account-1 checkpoint. Existing financial
-- history and a saved checkpoint remain immutable; DELETE/TRUNCATE stay blocked.
CREATE FUNCTION financial_account_checkpoint_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE checkpoint_fields text[] := ARRAY['account1ProviderAccountId','account1StartsOn','account1OpeningCashInCents','account1BaselineTransactions','account1BaselineCharges'];
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'Financial history is append-only' USING ERRCODE='23514';
  END IF;
  IF OLD."account1ProviderAccountId" IS NOT NULL
    OR OLD."account1StartsOn" IS NOT NULL
    OR OLD."account1OpeningCashInCents" IS NOT NULL
    OR OLD."account1BaselineTransactions" IS NOT NULL
    OR OLD."account1BaselineCharges" IS NOT NULL
    OR (to_jsonb(NEW) - checkpoint_fields) IS DISTINCT FROM (to_jsonb(OLD) - checkpoint_fields)
  THEN
    RAISE EXCEPTION 'Financial history is append-only' USING ERRCODE='23514';
  END IF;
  IF NEW."account1ProviderAccountId" IS NULL OR btrim(NEW."account1ProviderAccountId") = ''
    OR NEW."account1ProviderAccountId" = OLD."providerAccountId"
    OR NEW."account1StartsOn" IS NULL
    OR NEW."account1OpeningCashInCents" IS NULL
    OR NEW."account1OpeningCashInCents" NOT BETWEEN -9007199254740991 AND 9007199254740991
    OR NEW."account1BaselineTransactions" IS NULL
    OR NEW."account1BaselineCharges" IS NULL
    OR jsonb_typeof(NEW."account1BaselineTransactions") IS DISTINCT FROM 'array'
    OR jsonb_typeof(NEW."account1BaselineCharges") IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION 'Account-1 checkpoint must be complete' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER account_immutable ON "FinancialLedgerAccount";
CREATE TRIGGER account_immutable BEFORE UPDATE OR DELETE ON "FinancialLedgerAccount"
FOR EACH ROW EXECUTE FUNCTION financial_account_checkpoint_guard();
