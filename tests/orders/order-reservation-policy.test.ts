import { describe, expect, it } from "vitest";
import { effectiveOrderReservationMinutes, isUnreservedClosedCamarote, isUnreservedTcrCamarote } from "@/features/orders/order-reservation-policy";

describe("TCR checkout reservation policy", () => {
  it("gives ordinary TCR orders 24 hours without changing other organizations", () => {
    expect(effectiveOrderReservationMinutes("tcr-ingressos", 15)).toBe(1440);
    expect(effectiveOrderReservationMinutes("a2-imergidos", 15)).toBe(15);
  });

  it("does not reserve TCR shared or closed camarotes, but keeps other lots reserved", () => {
    expect(isUnreservedClosedCamarote("tcr-ingressos", "Camarote para 10 pessoas", 10)).toBe(true);
    expect(isUnreservedClosedCamarote("tcr-ingressos", "Camarote Prime 12 - Compartilhado", 1)).toBe(false);
    expect(isUnreservedTcrCamarote("tcr-ingressos", "Camarote Prime 12 - Compartilhado")).toBe(true);
    expect(isUnreservedTcrCamarote("tcr-ingressos", "Camarote M13 - Compartilhado")).toBe(true);
    expect(isUnreservedTcrCamarote("tcr-ingressos", "Pista dupla")).toBe(false);
    expect(isUnreservedClosedCamarote("tcr-ingressos", "Pista dupla", 2)).toBe(false);
    expect(isUnreservedClosedCamarote("a2-imergidos", "Camarote para 10", 10)).toBe(false);
  });
});
