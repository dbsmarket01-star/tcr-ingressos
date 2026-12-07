const CLOSED_CAMAROTE_PATTERN = /camarote/i;

export function isUnreservedTcrCamarote(organizationSlug: string | null | undefined, lotName: string) {
  return organizationSlug === "tcr-ingressos" && CLOSED_CAMAROTE_PATTERN.test(lotName);
}

export function isUnreservedClosedCamarote(organizationSlug: string | null | undefined, lotName: string, admissionsPerUnit: number) {
  return admissionsPerUnit > 1 && isUnreservedTcrCamarote(organizationSlug, lotName);
}

export function effectiveOrderReservationMinutes(organizationSlug: string | null | undefined, configuredMinutes: number) {
  return organizationSlug === "tcr-ingressos" ? 1440 : configuredMinutes;
}
