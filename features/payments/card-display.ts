/** Read only the provider's card field; never infer card digits from IDs or other metadata. */
export function getAsaasCardLast4(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const card = (payload as Record<string, unknown>).creditCard;
  if (!card || typeof card !== "object" || Array.isArray(card)) return null;
  const number = (card as Record<string, unknown>).creditCardNumber;
  if (typeof number !== "string") return null;
  // Asaas returns the last four digits. Also accept explicitly masked historical values.
  const match = number.trim().match(/^(?:[*xX•\s-]*)(\d{4})$/);
  return match?.[1] ?? null;
}
