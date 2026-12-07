"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAuditLog } from "@/features/audit/audit.service";
import { getAdminAllowedEventIds, requirePermission } from "@/features/auth/auth.service";
import { getFriendlyErrorMessage } from "@/lib/friendly-error";
import { cancelPendingOrderByCode, expirePendingOrders, refundPaidOrderByCode } from "./order.service";

export async function expirePendingOrdersAction() {
  const admin = await requirePermission("ORDERS_WRITE");
  const result = await expirePendingOrders({
    limit: 200,
    organizationId: admin.organizationId,
    allowedEventIds: getAdminAllowedEventIds(admin)
  });
  const params = new URLSearchParams({
    expired: String(result.expiredCount),
    released: String(result.releasedQuantity)
  });

  revalidatePath("/admin/orders");
  revalidatePath("/admin/events");
  revalidatePath("/admin/finance");

  redirect(`/admin/orders?${params.toString()}`);
}

export async function cancelPendingOrderAction(formData: FormData) {
  const admin = await requirePermission("ORDERS_WRITE");
  const allowedEventIds = getAdminAllowedEventIds(admin);
  const orderCode = String(formData.get("orderCode") ?? "").trim();

  if (!orderCode) {
    throw new Error("Pedido não informado.");
  }

  try {
    const result = await cancelPendingOrderByCode(orderCode, undefined, allowedEventIds, admin.organizationId);
    if (!result.canceled) {
      throw new Error("O pedido já mudou de status. Atualize a página.");
    }

    await createAuditLog({
      adminUserId: admin.id,
      action: "ORDER_CANCELED_MANUALLY",
      entityType: "Order",
      entityId: orderCode,
      metadata: {
        releasedQuantity: result.releasedQuantity
      }
    });

    revalidatePath("/admin/orders");
    revalidatePath("/admin/events");
    revalidatePath("/admin/finance");
    revalidatePath("/admin/audit");
    if (result.eventSlug) revalidatePath(`/evento/${result.eventSlug}`);

  } catch (error) {
    const message = getFriendlyErrorMessage(error, "Não foi possível cancelar o pedido.");
    redirect(`/admin/orders?orderError=${encodeURIComponent(message)}`);
  }
  redirect(`/admin/orders?canceled=${encodeURIComponent(orderCode)}`);
}

export async function refundPaidOrderAction(formData: FormData) {
  const admin = await requirePermission("ORDERS_WRITE");
  const allowedEventIds = getAdminAllowedEventIds(admin);
  const orderCode = String(formData.get("orderCode") ?? "").trim();
  const refundReason =
    String(formData.get("refundReason") ?? "").trim() || "Reembolso registrado manualmente pela operacao.";

  if (!orderCode) {
    throw new Error("Pedido não informado.");
  }

  try {
    const result = await refundPaidOrderByCode(orderCode, refundReason, allowedEventIds, admin.organizationId);

    await createAuditLog({
      adminUserId: admin.id,
      action: "ORDER_REFUNDED_MANUALLY",
      entityType: "Order",
      entityId: orderCode,
      metadata: {
        releasedQuantity: result.releasedQuantity,
        canceledTickets: result.canceledTickets,
        refundReason
      }
    });

    revalidatePath("/admin/orders");
    revalidatePath(`/admin/orders/${orderCode}`);
    revalidatePath("/admin/events");
    revalidatePath("/admin/finance");
    revalidatePath("/admin/tickets");
    revalidatePath("/admin/audit");
    if (result.eventSlug) {
      revalidatePath(`/evento/${result.eventSlug}`);
    }

    redirect(
      `/admin/orders/${orderCode}?refunded=1&released=${result.releasedQuantity}&ticketsCanceled=${result.canceledTickets}`
    );
  } catch (error) {
    const message = getFriendlyErrorMessage(error, "Não foi possível registrar o reembolso.");
    redirect(`/admin/orders/${orderCode}?orderError=${encodeURIComponent(message)}`);
  }
}
