"use server";

import { headers } from "next/headers";
import { assertDistributedRateLimit } from "@/features/security/distributed-rate-limit";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import {
  changePasswordSchema,
  loginSchema,
  requestPasswordResetSchema,
  resetPasswordSchema
} from "./auth.schema";
import { createAuditLog } from "@/features/audit/audit.service";
import { changeAdminPassword, requestAdminPasswordReset, resetAdminPassword } from "./password.service";
import {
  clearAdminSession,
  createAdminSession,
  findActiveAdminByEmail,
  getAdminLandingPath,
  requireAdmin
} from "./auth.service";
import { getCurrentOrganizationContext } from "@/features/organizations/organization.service";

async function limitAuthAttempt(action: string, identity: string, organizationId: string | null, limit: number, windowMs: number) {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  await assertDistributedRateLimit(`auth-ip:${action}:${ip}`, { limit: 30, windowMs: 600_000 });
  await assertDistributedRateLimit(`auth-account:${action}:${organizationId ?? "platform"}:${identity.trim().toLowerCase()}`, { limit, windowMs });
}

export async function loginAction(formData: FormData) {
  const parsed = loginSchema.safeParse({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? "")
  });

  if (!parsed.success) {
    redirect("/login?error=invalid");
  }

  const organizationContext = await getCurrentOrganizationContext();
  const scopedOrganizationId = organizationContext.isPlatformHost ? null : organizationContext.organization.id;
  try {
    await limitAuthAttempt("login", parsed.data.email, scopedOrganizationId, 10, 600_000);
  } catch {
    redirect("/login?error=limited");
  }
  const admin = await findActiveAdminByEmail(parsed.data.email.toLowerCase(), scopedOrganizationId);

  if (!admin) {
    redirect("/login?error=invalid");
  }

  const isPasswordValid = await bcrypt.compare(parsed.data.password, admin.passwordHash);

  if (!isPasswordValid) {
    redirect("/login?error=invalid");
  }

  await createAdminSession(admin);
  const landingPath = getAdminLandingPath(admin.role);
  if (organizationContext.isAdminHost && landingPath === "/admin") {
    redirect("/");
  }

  redirect(landingPath);
}

export async function logoutAction() {
  await clearAdminSession();
  redirect("/login");
}

export async function changePasswordAction(formData: FormData) {
  const admin = await requireAdmin();
  const parsed = changePasswordSchema.safeParse({
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? "")
  });

  if (!parsed.success) {
    redirect("/admin/account?error=invalid");
  }

  try {
    await limitAuthAttempt("password-change", admin.id, admin.organizationId, 5, 600_000);
    await changeAdminPassword(admin.id, parsed.data.currentPassword, parsed.data.newPassword);
  } catch {
    redirect("/admin/account?error=invalid");
  }

  await createAuditLog({
    adminUserId: admin.id,
    action: "ADMIN_PASSWORD_CHANGED",
    entityType: "AdminUser",
    entityId: admin.id
  });

  redirect("/admin/account?changed=1");
}

export async function requestPasswordResetAction(formData: FormData) {
  const parsed = requestPasswordResetSchema.safeParse({
    email: String(formData.get("email") ?? "")
  });

  if (parsed.success) {
    const organizationContext = await getCurrentOrganizationContext();
    const scopedOrganizationId = organizationContext.isPlatformHost ? null : organizationContext.organization.id;
    try {
      await limitAuthAttempt("reset-request", parsed.data.email, scopedOrganizationId, 1, 300_000);
      await requestAdminPasswordReset(parsed.data.email, scopedOrganizationId);
    } catch {
      // Identical response for unknown email, rate limit and delivery failures.
    }
  }

  redirect("/login/forgot?sent=1");
}

export async function resetPasswordAction(formData: FormData) {
  const parsed = resetPasswordSchema.safeParse({
    token: String(formData.get("token") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? "")
  });

  if (!parsed.success) {
    redirect(`/login/reset/${String(formData.get("token") ?? "")}?error=invalid`);
  }

  try {
    await limitAuthAttempt("reset-confirm", parsed.data.token, null, 5, 600_000);
    await resetAdminPassword(parsed.data.token, parsed.data.newPassword);
  } catch {
    redirect(`/login/reset/${parsed.data.token}?error=invalid`);
  }

  await clearAdminSession();
  redirect("/login?reset=1");
}
