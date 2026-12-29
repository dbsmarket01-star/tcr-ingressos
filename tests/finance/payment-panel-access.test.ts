import { expect, it } from "vitest";
import { canViewPaymentPanel } from "@/features/auth/payment-panel-access";
const organizationId = "cmoab7ubu0000kd47aoq4jp15";
it.each([
  ["Diego", "cmo0eqkma0000kdqc65pn452e", true],
  ["Pietro", "cmp9vpe9v0001lf0494aela2a", true],
  ["Lucas Laviola", "cmo3dce4l0000ju04ifdfb5b4", true],
  ["Lívia", "cmv2i9h8x0001kd1c31q0og58", false],
  ["Carlos", "cmv2i9hk60004kd1cra1tk752", false],
  ["Other owner", "cmo3q52qq0000js04w1gereyx", false],
  ["New admin", "new-admin", false]
])("payment overview access for %s", (_name, id, allowed) => {
  expect(canViewPaymentPanel({ id: id as string, organizationId })).toBe(allowed);
});
it("denies missing sessions and identities in another organization", () => {
  expect(canViewPaymentPanel(null)).toBe(false);
  expect(canViewPaymentPanel(undefined)).toBe(false);
  expect(canViewPaymentPanel({id:"cmo0eqkma0000kdqc65pn452e",organizationId:"another-org"})).toBe(false);
});
