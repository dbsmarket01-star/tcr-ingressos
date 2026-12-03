const CLOSED_CAMAROTE_PATTERN = /camarote/i;

export function isUnreservedClosedCamarote(organizationSlug: string | null | undefined, lotName: string, admissionsPerUnit: number) {
  return organizationSlug === "tcr-ingressos" && admissionsPerUnit > 1 && CLOSED_CAMAROTE_PATTERN.test(lotName);
}

export function effectiveOrderReservationMinutes(organizationSlug: string | null | undefined, configuredMinutes: number) {
  return organizationSlug === "tcr-ingressos" ? 1440 : configuredMinutes;
}
