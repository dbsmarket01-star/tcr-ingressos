import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { extractBillingType } from "@/features/dashboard/dashboard.service";

describe("dashboard payment presentation", () => {
  it.each([
    [{ billingType: "CREDIT_CARD" }, false, "CREDIT_CARD"],
    [{ event: "PAYMENT_CONFIRMED", payment: { billingType: "CREDIT_CARD" } }, false, "CREDIT_CARD"],
    [{ payment: { billingType: "PIX" } }, false, "PIX"],
    [null, true, "PIX"],
    [null, false, "OTHER"]
  ])("recognizes provider and webhook payloads", (payload, hasPix, expected) => {
    expect(extractBillingType(payload, "ASAAS", hasPix as boolean)).toBe(expected);
  });
});
