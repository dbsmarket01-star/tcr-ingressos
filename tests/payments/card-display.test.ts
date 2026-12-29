import { describe, expect, it } from "vitest";
import { getAsaasCardLast4 } from "@/features/payments/card-display";

describe("Asaas card display", () => {
  it("uses the card field even when the payment ID appears first", () => {
    expect(getAsaasCardLast4({ id: "pay_0_1vbotvu82umb96", creditCard: { creditCardNumber: "9146" } })).toBe("9146");
  });
  it.each(["0007", "**** **** **** 0007", "XXXX-XXXX-XXXX-0007", "•••• 0007"])("reads current and masked historical values: %s", (number) => {
    expect(getAsaasCardLast4({ creditCard: { creditCardNumber: number } })).toBe("0007");
  });
  it.each([null, {}, { id: "pay_12345678" }, { customer: "cus_12345678", dueDate: "2026-12-29" }, { creditCard: { creditCardToken: "token_12345678" } }, { creditCardNumber: "1234" }])("does not infer digits from unrelated metadata", (payload) => {
    expect(getAsaasCardLast4(payload)).toBeNull();
  });
  it.each([1234, "", "123", "12345", "4111111111111111", "token_1234"])("rejects malformed or unmasked full values", (number) => {
    expect(getAsaasCardLast4({ creditCard: { creditCardNumber: number } })).toBeNull();
  });
});
