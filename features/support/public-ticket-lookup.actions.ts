"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { getCurrentOrganizationContext } from "@/features/organizations/organization.service";
import { resendPublicAccessEmailsByCustomerEmail } from "@/features/support/support.service";
import { assertDistributedRateLimit } from "@/features/security/distributed-rate-limit";

export async function resendPublicAccessByEmailAction(formData: FormData) {
  const parsed = z.string().trim().toLowerCase().email().max(254).safeParse(formData.get("email"));
  if (parsed.success) {
    const context = await getCurrentOrganizationContext();
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
    try {
      await assertDistributedRateLimit(`recovery-ip:${context.organization.id}:${ip}`, { limit: 10, windowMs: 600_000 });
      await assertDistributedRateLimit(`recovery-email:${context.organization.id}:${parsed.data}`, { limit: 1, windowMs: 300_000 });
      // Same response and timing path regardless of whether this email owns tickets.
      // Delivery is exclusively to the stored buyer email, never a submitted target.
      after(async () => {
        try {
          await resendPublicAccessEmailsByCustomerEmail(parsed.data, context.organization.id);
        } catch {
          // Do not reveal existence, order codes, addresses or provider errors.
          console.info("[ticket-recovery] Solicitação concluída sem divulgação de dados.");
        }
      });
    } catch {
      // Fail closed on limiter outage; existing ticket links remain operational.
    }
  }
  redirect("/meus-ingressos?sent=1");
}
