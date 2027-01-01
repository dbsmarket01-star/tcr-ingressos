/** Simulation is deliberately unavailable in every production runtime. */
export function isPaymentSimulatorEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.SHOW_PAYMENT_SIMULATOR === "true";
}

export function assertPaymentSimulatorEnabled() {
  if (!isPaymentSimulatorEnabled()) throw new Error("Simulação de pagamento indisponível.");
}
