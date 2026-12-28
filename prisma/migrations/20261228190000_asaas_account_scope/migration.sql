ALTER TABLE "Payment" ADD COLUMN "asaasAccountScope" TEXT;
CREATE INDEX "Payment_provider_asaasAccountScope_idx" ON "Payment"("provider", "asaasAccountScope");
