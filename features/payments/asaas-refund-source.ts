import {
  getAsaasConfigForOrganization,
  type PaymentOrganizationContext,
} from "./payment-organization-config";
import type { RefundCharge } from "./asaas-refund-policy";
// Read-only adapter: this module cannot create charges or execute refunds.
function reader(organization: PaymentOrganizationContext) {
  const config = getAsaasConfigForOrganization(organization);
  const base = new URL(config.apiUrl);
  if (
    base.protocol !== "https:" ||
    !["api.asaas.com", "api-sandbox.asaas.com"].includes(base.hostname) ||
    base.pathname.replace(/\/$/, "") !== "/v3"
  )
    throw Error("ASAAS_REFUND_URL_INVALID");
  if (
    process.env.NODE_ENV === "production" &&
    base.hostname !== "api.asaas.com"
  )
    throw Error("ASAAS_REFUND_PRODUCTION_ACCOUNT_REQUIRED");
  const deadline = Date.now() + 35000;
  const get = async (path: string) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw Error("ASAAS_REFUND_READ_BUDGET_EXHAUSTED");
        const res = await fetch(`${config.apiUrl.replace(/\/$/, "")}${path}`, {
          method: "GET", cache: "no-store", redirect: "error",
          signal: AbortSignal.timeout(Math.min(20000, remaining)),
          headers: { access_token: config.accessToken, "User-Agent": "TCRRefundReconciliation/1.0" },
        });
        if (!res.ok) throw Error(`ASAAS_REFUND_READ_FAILED:${res.status}`);
        return await res.json();
      } catch (error) {
        const transient = error instanceof Error && (error.name === "TimeoutError" || /^ASAAS_REFUND_READ_FAILED:50[234]$/.test(error.message));
        if (attempt > 0 || !transient) throw error;
        // Only read operations are retried. Rate limits and authorization errors stop immediately.
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
    throw Error("ASAAS_REFUND_READ_FAILED");
  };
  return get;
}
export async function fetchAsaasRefundPage(
  organization: PaymentOrganizationContext,
  offset: number,
) {
  const page = await reader(organization)(
    `/payments?limit=100&offset=${offset}`,
  );
  if (
    !Array.isArray(page.data) ||
    typeof page.totalCount !== "number" ||
    typeof page.hasMore !== "boolean"
  )
    throw Error("ASAAS_REFUND_PAGE_INVALID");
  return page as { data: RefundCharge[]; hasMore: boolean; totalCount: number };
}
export async function fetchAsaasRefundCharges(
  organization: PaymentOrganizationContext,
  externalId: string,
) {
  const get = reader(organization);
  const anchor = (await get(
    `/payments/${encodeURIComponent(externalId)}`,
  )) as RefundCharge;
  if (anchor.id !== externalId) throw Error("ASAAS_REFUND_PAYMENT_ID_MISMATCH");
  if (!anchor.installment) return [anchor];
  const result: RefundCharge[] = [];
  let count: number | undefined;
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = await get(
      `/payments?installment=${encodeURIComponent(anchor.installment)}&limit=100&offset=${offset}`,
    );
    if (
      !Array.isArray(page.data) ||
      typeof page.totalCount !== "number" ||
      typeof page.hasMore !== "boolean" ||
      (count !== undefined && count !== page.totalCount)
    )
      throw Error("ASAAS_REFUND_INCOMPLETE_INSTALLMENTS");
    count = page.totalCount;
    result.push(...page.data);
    if (!page.hasMore) {
      if (result.length !== count)
        throw Error("ASAAS_REFUND_INCOMPLETE_INSTALLMENTS");
      return result;
    }
  }
  throw Error("ASAAS_REFUND_INSTALLMENT_LIMIT");
}
