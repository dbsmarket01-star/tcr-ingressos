BEGIN;
ALTER TABLE "Order" ADD COLUMN "refundedAt" TIMESTAMP(3);
ALTER TABLE "Payment" ADD COLUMN "refundLastCheckedAt" TIMESTAMP(3), ADD COLUMN "refundReconcileError" TEXT;
ALTER TABLE "PaymentRefund" ADD COLUMN "refundedAt" TIMESTAMP(3), ADD COLUMN "refundDateSource" TEXT, ADD COLUMN "reconciliation" JSONB;
CREATE INDEX "Payment_provider_refundLastCheckedAt_idx" ON "Payment"("provider", "refundLastCheckedAt");
CREATE INDEX "Order_refundedAt_idx" ON "Order"("refundedAt");

-- Keep historical seat links while permitting a refunded seat to be sold again.
ALTER TABLE "OrderSeat" ADD COLUMN "releasedAt" TIMESTAMP(3);
DROP INDEX "OrderSeat_seatId_key";
CREATE UNIQUE INDEX "OrderSeat_active_seat_key" ON "OrderSeat"("seatId") WHERE "releasedAt" IS NULL;
CREATE INDEX "OrderSeat_seatId_idx" ON "OrderSeat"("seatId");

COMMIT;
