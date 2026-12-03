import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
it("adds refund evidence fields without changing existing orders or payments", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      'CREATE TABLE "Order" (id text PRIMARY KEY,status text);CREATE TABLE "Payment" (id text PRIMARY KEY,provider text);CREATE TABLE "PaymentRefund" (id text PRIMARY KEY);CREATE TABLE "OrderSeat" (id text PRIMARY KEY,"seatId" text);CREATE UNIQUE INDEX "OrderSeat_seatId_key" ON "OrderSeat"("seatId");INSERT INTO "Order" VALUES (\'existing\',\'PAID\');',
    );
    await db.exec(
      readFileSync(
        "prisma/migrations/20261203190000_asaas_refund_reconciliation/migration.sql",
        "utf8",
      ),
    );
    expect((await db.query('SELECT * FROM "Order"')).rows).toEqual([
      { id: "existing", status: "PAID", refundedAt: null },
    ]);
    await db.exec(
      `INSERT INTO "OrderSeat" (id,"seatId") VALUES ('old','seat');UPDATE "OrderSeat" SET "releasedAt"=now() WHERE id='old';INSERT INTO "OrderSeat" (id,"seatId") VALUES ('new','seat');`,
    );
    expect((await db.query('SELECT * FROM "OrderSeat"')).rows).toHaveLength(2);
    await expect(
      db.exec(
        `INSERT INTO "OrderSeat" (id,"seatId") VALUES ('duplicate','seat')`,
      ),
    ).rejects.toThrow();
    expect(
      (
        await db.query(
          "SELECT indexname FROM pg_indexes WHERE indexname='Payment_provider_refundLastCheckedAt_idx'",
        )
      ).rows,
    ).toHaveLength(1);
  } finally {
    await db.close();
  }
}, 30000);
