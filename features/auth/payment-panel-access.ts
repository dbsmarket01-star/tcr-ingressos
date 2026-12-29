// Access explicitly granted to these TCR accounts, not to every OWNER/FINANCE user.
const TCR_ORGANIZATION_ID = "cmoab7ubu0000kd47aoq4jp15";
const PAYMENT_PANEL_ADMIN_IDS = new Set([
  "cmo0eqkma0000kdqc65pn452e", // Diego Berto
  "cmp9vpe9v0001lf0494aela2a", // Pietro Prozzo Garcia
  "cmo3dce4l0000ju04ifdfb5b4" // Lucas Laviola
]);

export function canViewPaymentPanel(admin: { id: string; organizationId: string } | null | undefined) {
  return Boolean(admin && admin.organizationId === TCR_ORGANIZATION_ID && PAYMENT_PANEL_ADMIN_IDS.has(admin.id));
}
