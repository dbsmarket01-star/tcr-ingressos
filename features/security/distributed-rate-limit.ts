import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

export class RateLimitExceededError extends Error {
  constructor() { super("Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente novamente."); }
}

let nextCleanupAt = 0;

/** Atomic across server instances; a single indexed statement per attempt. */
export async function assertDistributedRateLimit(key: string, options: { limit: number; windowMs: number }) {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.windowMs < 1) throw new Error("Limite inválido.");
  const digest = createHash("sha256").update(key).digest("hex");
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "SecurityRateLimit" ("key", "count", "resetAt")
    VALUES (${digest}, 1, CURRENT_TIMESTAMP + ${options.windowMs} * INTERVAL '1 millisecond')
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "SecurityRateLimit"."resetAt" <= CURRENT_TIMESTAMP THEN 1 ELSE "SecurityRateLimit"."count" + 1 END,
      "resetAt" = CASE WHEN "SecurityRateLimit"."resetAt" <= CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP + ${options.windowMs} * INTERVAL '1 millisecond' ELSE "SecurityRateLimit"."resetAt" END
    WHERE "SecurityRateLimit"."resetAt" <= CURRENT_TIMESTAMP OR "SecurityRateLimit"."count" < ${options.limit}
    RETURNING "count"
  `;
  if (rows.length === 0) throw new RateLimitExceededError();
  // Bounded maintenance, at most once per minute per warm instance. Never scan
  // orders and never retain email/IP in the table. Failure does not undo a grant.
  if (Date.now() >= nextCleanupAt) {
    nextCleanupAt = Date.now() + 60_000;
    await prisma.$executeRaw`
      DELETE FROM "SecurityRateLimit" WHERE "key" IN (
        SELECT "key" FROM "SecurityRateLimit" WHERE "resetAt" < CURRENT_TIMESTAMP - INTERVAL '1 hour'
        ORDER BY "resetAt" LIMIT 100
      )
    `.catch(() => undefined);
  }
}
