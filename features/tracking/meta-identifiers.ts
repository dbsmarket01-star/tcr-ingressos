import { createHash } from "node:crypto";

export function hashMetaExternalId(customerId: string) {
  return createHash("sha256").update(customerId).digest("hex");
}
