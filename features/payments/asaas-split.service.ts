import type { SplitRuleType } from "@prisma/client";
import { getDefaultOrganizationId } from "@/features/organizations/organization.service";
import { prisma } from "@/lib/prisma";
import type { AsaasSplit } from "./payment-provider";

type OrderItemForSplit = {
  quantity: number;
  totalInCents: number;
  admissionsPerUnit?: number | null;
};

function moneyFromCents(valueInCents: number) {
  return Number((valueInCents / 100).toFixed(2));
}

function fixedValueForRule(type: SplitRuleType, fixedValueInCents: number | null, ticketQuantity: number) {
  if (!fixedValueInCents) {
    return undefined;
  }

  if (type === "FIXED_PER_TICKET") {
    return moneyFromCents(fixedValueInCents * ticketQuantity);
  }

  if (type === "FIXED_PER_ORDER") {
    return moneyFromCents(fixedValueInCents);
  }

  return undefined;
}

export function assertRequiredTcrAccountOneSplits(rules: Array<{
  name: string;
  walletId: string;
  type: SplitRuleType;
  percentageBps: number | null;
  fixedValueInCents: number | null;
}>) {
  const recipients = new Map(rules.map((rule) => [rule.name.trim().toLowerCase(), rule]));
  const diego = recipients.get("diego");
  const pietro = recipients.get("pietro") ?? recipients.get("eventpay");
  const lucas = recipients.get("lucas");
  const selected = [diego, pietro, lucas];
  if (
    rules.length !== 3 || selected.some((rule) => !rule) ||
    new Set(selected.map((rule) => rule?.walletId)).size !== 3 ||
    selected.some((rule) => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(rule?.walletId ?? "")) ||
    diego?.type !== "PERCENTAGE" || !diego.percentageBps ||
    pietro?.type !== "PERCENTAGE" || !pietro.percentageBps ||
    lucas?.type !== "FIXED_PER_TICKET" || !lucas.fixedValueInCents
  ) {
    throw new Error("SPLIT_RECIPIENTS_ACCOUNT_1_INVALID");
  }
}

export async function buildAsaasSplitsForOrder(
  items: OrderItemForSplit[],
  organizationId?: string | null,
  options?: { discountInCents?: number; installments?: number; requireTcrAccountOneSplits?: boolean }
): Promise<AsaasSplit[] | undefined> {
  const resolvedOrganizationId = organizationId || (await getDefaultOrganizationId());
  const rules = await prisma.paymentSplitRule.findMany({
    where: {
      organizationId: resolvedOrganizationId,
      isActive: true
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
  });

  if (options?.requireTcrAccountOneSplits) {
    assertRequiredTcrAccountOneSplits(rules);
  }

  return calculateAsaasSplitsForOrder(items, rules, options);
}

export function calculateAsaasSplitsForOrder(
  items: OrderItemForSplit[],
  rules: Array<{
    walletId: string;
    type: SplitRuleType;
    percentageBps: number | null;
    fixedValueInCents: number | null;
  }>,
  options?: { discountInCents?: number; installments?: number }
) {
  const ticketQuantity = items.reduce(
    (sum, item) => sum + item.quantity * Math.max(item.admissionsPerUnit ?? 1, 1),
    0
  );
  const ticketSubtotalInCents = items.reduce((sum, item) => sum + item.totalInCents, 0);
  const netTicketAmountInCents = Math.max(ticketSubtotalInCents - Math.max(options?.discountInCents ?? 0, 0), 0);
  const splits = rules
    .map((rule): AsaasSplit | null => {
      const fixedValue = fixedValueForRule(rule.type, rule.fixedValueInCents, ticketQuantity);
      const percentageFixedValueInCents =
        rule.type === "PERCENTAGE" && rule.percentageBps
          ? Math.round(netTicketAmountInCents * (rule.percentageBps / 10000))
          : undefined;
      const fixedValueInCents = fixedValue === undefined ? percentageFixedValueInCents : Math.round(fixedValue * 100);

      if (fixedValueInCents === undefined || fixedValueInCents <= 0) {
        return null;
      }

      return {
        walletId: rule.walletId,
        ...(options?.installments && options.installments > 1
          ? { totalFixedValue: moneyFromCents(fixedValueInCents) }
          : { fixedValue: moneyFromCents(fixedValueInCents) })
      };
    })
    .filter((split): split is AsaasSplit => Boolean(split));

  return splits.length > 0 ? splits : undefined;
}

export function sumAsaasSplitsInCents(splits?: AsaasSplit[]) {
  return (splits ?? []).reduce(
    (sum, split) => sum + Math.round((split.totalFixedValue ?? split.fixedValue ?? 0) * 100),
    0
  );
}
