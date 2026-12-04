import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createPublicOrderUrl } from "@/features/email/email.service";
import { isRealPaidPurchase } from "./meta-purchase-policy";
import { hashMetaExternalId } from "./meta-identifiers";

const META_GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || "v22.0";

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeEmail(value?: string | null) {
  const email = value?.trim().toLowerCase();
  return email ? sha256(email) : undefined;
}

function normalizePhone(value?: string | null) {
  const digits = value?.replace(/\D/g, "") || "";
  return digits ? sha256(digits) : undefined;
}

function buildLeadEventId(eventId: string, email: string) {
  return `lead:${eventId}:${sha256(email.trim().toLowerCase()).slice(0, 16)}`;
}

async function getPaidOrderForMeta(orderId: string) {
  return prisma.order.findUnique({
    where: { id: orderId },
    include: {
      payment: {
        select: { provider: true, status: true }
      },
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true
        }
      },
      event: {
        include: {
          organization: {
            select: {
              name: true,
              publicDomain: true
            }
          }
        }
      },
      items: {
        include: {
          lot: {
            select: {
              name: true
            }
          }
        }
      }
    }
  });
}

type PaidOrderForMeta = NonNullable<Awaited<ReturnType<typeof getPaidOrderForMeta>>>;

function buildUserData(order: PaidOrderForMeta) {
  const em = normalizeEmail(order.customer.email);
  const ph = normalizePhone(order.customer.phone);

  return Object.fromEntries(
    Object.entries({
      em: em ? [em] : undefined,
      ph: ph ? [ph] : undefined,
      external_id: hashMetaExternalId(order.customer.id),
      client_ip_address: order.clientIpAddress || undefined,
      client_user_agent: order.clientUserAgent || undefined,
      fbp: order.metaFbp || undefined,
      fbc: order.metaFbc || undefined
    }).filter(([, value]) => value !== undefined)
  );
}

export async function trackMetaPurchaseForPaidOrder(orderId: string) {
  const order = await getPaidOrderForMeta(orderId);

  if (!order || !isRealPaidPurchase(order) || order.metaPurchaseTrackedAt) {
    return { tracked: false as const, reason: "not_needed" as const };
  }

  if (!order.event.metaPixelId || !order.event.metaConversionsApiToken) {
    return { tracked: false as const, reason: "tracking_not_configured" as const };
  }

  const eventSourceUrl =
    order.landingPage || createPublicOrderUrl(order.code, order.event.organization);

  const userData = buildUserData(order);
  const payload = {
    data: [
      {
        event_name: "Purchase",
        event_time: Math.floor((order.paidAt || order.updatedAt).getTime() / 1000),
        event_id: order.code,
        action_source: "website",
        event_source_url: eventSourceUrl,
        user_data: userData,
        custom_data: {
          currency: order.currency || "BRL",
          value: Number((order.totalInCents / 100).toFixed(2)),
          order_id: order.code,
          content_name: order.event.title,
          content_ids: [order.event.slug],
          content_type: "product",
          contents: order.items.map((item) => ({
            id: item.lotId,
            quantity: item.quantity,
            item_price: Number(((item.totalInCents + item.serviceFeeInCents) / Math.max(item.quantity, 1) / 100).toFixed(2)),
            title: item.lot.name
          })),
          num_items: order.items.reduce((sum, item) => sum + item.quantity, 0),
          utm_source: order.utmSource || undefined,
          utm_medium: order.utmMedium || undefined,
          utm_campaign: order.utmCampaign || undefined,
          utm_content: order.utmContent || undefined,
          utm_term: order.utmTerm || undefined
        }
      }
    ],
    test_event_code: order.event.metaTestEventCode || undefined
  };

  const endpoint = new URL(
    `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${order.event.metaPixelId}/events`
  );
  endpoint.searchParams.set("access_token", order.event.metaConversionsApiToken);

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    signal: AbortSignal.timeout(4_000),
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Meta CAPI rejeitou a venda: ${response.status} ${body}`.trim());
  }

  const confirmation = await response.json() as { events_received?: number };
  if (confirmation.events_received !== 1) {
    throw new Error("Meta CAPI não confirmou o recebimento de Purchase.");
  }

  await prisma.order.update({
    where: { id: order.id },
    data: {
      metaPurchaseTrackedAt: new Date()
    }
  });

  return { tracked: true as const };
}

// A webhook failure must not permanently lose a paid sale. Include old orders
// paid recently: creation time is not the conversion time.
export async function retryRecentUntrackedMetaPurchases(limit = 10, now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const orders = await prisma.order.findMany({
    where: {
      status: "PAID",
      totalInCents: { gt: 0 },
      payment: { is: { status: "APPROVED", provider: { in: ["ASAAS", "MERCADO_PAGO"] } } },
      paidAt: { gte: since, lte: now },
      metaPurchaseTrackedAt: null,
      event: { metaPixelId: { not: null }, metaConversionsApiToken: { not: null } }
    },
    orderBy: { paidAt: "asc" },
    select: { id: true, code: true },
    take: Math.max(1, Math.min(limit, 10))
  });

  const result = { checked: 0, sent: 0, errors: [] as string[] };
  for (const order of orders) {
    result.checked += 1;
    try {
      if ((await trackMetaPurchaseForPaidOrder(order.id)).tracked) result.sent += 1;
    } catch (error) {
      console.error("[meta-capi] Falha na retentativa de Purchase", {
        orderCode: order.code,
        error: error instanceof Error ? error.message : String(error)
      });
      result.errors.push(order.code);
    }
  }
  return result;
}

export async function trackMetaInitiateCheckoutForOrder(orderId: string) {
  const order = await getPaidOrderForMeta(orderId);
  if (!order || order.status !== "PENDING_PAYMENT") return { tracked: false as const, reason: "not_needed" as const };
  if (!order.event.metaPixelId || !order.event.metaConversionsApiToken || !order.clientUserAgent) {
    return { tracked: false as const, reason: "tracking_not_configured" as const };
  }

  const endpoint = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${order.event.metaPixelId}/events`);
  endpoint.searchParams.set("access_token", order.event.metaConversionsApiToken);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(4_000),
    body: JSON.stringify({
      data: [{
        event_name: "InitiateCheckout",
        event_time: Math.floor(order.createdAt.getTime() / 1000),
        event_id: order.code,
        action_source: "website",
        event_source_url: order.landingPage || createPublicOrderUrl(order.code, order.event.organization),
        user_data: buildUserData(order),
        custom_data: {
          currency: order.currency || "BRL",
          value: Number((order.totalInCents / 100).toFixed(2)),
          order_id: order.code,
          content_name: order.event.title,
          content_ids: [order.event.slug],
          content_type: "product",
          contents: order.items.map((item) => ({ id: item.lotId, quantity: item.quantity })),
          num_items: order.items.reduce((sum, item) => sum + item.quantity, 0)
        }
      }],
      test_event_code: order.event.metaTestEventCode || undefined
    })
  });
  if (!response.ok) throw new Error(`Meta CAPI rejeitou InitiateCheckout: ${response.status}`);
  return { tracked: true as const };
}

export async function trackMetaAddToCart(input: {
  organizationId: string;
  eventId: string;
  trackingEventId: string;
  contents: Array<{ id: string; quantity: number }>;
  sourceUrl: string;
  fbp?: string;
  fbc?: string;
  clientIpAddress?: string;
  clientUserAgent: string;
}) {
  const event = await prisma.event.findFirst({
    where: { id: input.eventId, organizationId: input.organizationId, status: "PUBLISHED" },
    select: { slug: true, title: true, metaPixelId: true, metaConversionsApiToken: true, metaTestEventCode: true,
      lots: { where: { id: { in: input.contents.map((item) => item.id) }, status: "ACTIVE" },
        select: { id: true, priceInCents: true, maxPerOrder: true } }
    }
  });
  if (!event?.metaPixelId || !event.metaConversionsApiToken) return { tracked: false as const, reason: "tracking_not_configured" as const };
  if (new URL(input.sourceUrl).pathname !== `/evento/${event.slug}`) {
    return { tracked: false as const, reason: "invalid_selection" as const };
  }
  const lots = new Map(event.lots.map((lot) => [lot.id, lot]));
  if (input.contents.some((item) => !lots.has(item.id) || item.quantity > lots.get(item.id)!.maxPerOrder)) {
    return { tracked: false as const, reason: "invalid_selection" as const };
  }

  const endpoint = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${event.metaPixelId}/events`);
  endpoint.searchParams.set("access_token", event.metaConversionsApiToken);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(4_000),
    body: JSON.stringify({
      data: [{
        event_name: "AddToCart",
        event_time: Math.floor(Date.now() / 1000),
        event_id: input.trackingEventId,
        action_source: "website",
        event_source_url: input.sourceUrl,
        user_data: {
          client_user_agent: input.clientUserAgent,
          client_ip_address: input.clientIpAddress || undefined,
          fbp: input.fbp || undefined,
          fbc: input.fbc || undefined
        },
        custom_data: {
          currency: "BRL",
          value: Number((input.contents.reduce((sum, item) => sum + lots.get(item.id)!.priceInCents * item.quantity, 0) / 100).toFixed(2)),
          content_name: event.title,
          content_type: "product",
          content_ids: input.contents.map((item) => item.id),
          contents: input.contents
        }
      }],
      test_event_code: event.metaTestEventCode || undefined
    })
  });
  if (!response.ok) throw new Error(`Meta CAPI rejeitou AddToCart: ${response.status}`);
  return { tracked: true as const };
}

type TrackMetaLeadPayload = {
  eventId: string;
  eventTitle: string;
  email: string;
  leadEventId?: string | null;
  phone?: string | null;
  landingPage?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  clientIpAddress?: string | null;
  clientUserAgent?: string | null;
  metaFbp?: string | null;
  metaFbc?: string | null;
};

export async function trackMetaLeadForEventSubmission(payload: TrackMetaLeadPayload) {
  const event = await prisma.event.findUnique({
    where: { id: payload.eventId },
    select: {
      id: true,
      metaPixelId: true,
      metaConversionsApiToken: true,
      metaTestEventCode: true
    }
  });

  if (!event?.metaPixelId || !event.metaConversionsApiToken) {
    return { tracked: false as const, reason: "tracking_not_configured" as const };
  }

  const userData = Object.fromEntries(
    Object.entries({
      em: [sha256(payload.email.trim().toLowerCase())],
      ph: payload.phone ? [sha256(payload.phone.replace(/\D/g, ""))] : undefined,
      client_ip_address: payload.clientIpAddress || undefined,
      client_user_agent: payload.clientUserAgent || undefined,
      fbp: payload.metaFbp || undefined,
      fbc: payload.metaFbc || undefined
    }).filter(([, value]) => value !== undefined)
  );

  const body = {
    data: [
      {
        event_name: "Lead",
        event_time: Math.floor(Date.now() / 1000),
        event_id: payload.leadEventId || buildLeadEventId(payload.eventId, payload.email),
        action_source: "website",
        event_source_url: payload.landingPage || undefined,
        user_data: userData,
        custom_data: {
          content_name: payload.eventTitle,
          content_category: "lead_capture",
          utm_source: payload.utmSource || undefined,
          utm_medium: payload.utmMedium || undefined,
          utm_campaign: payload.utmCampaign || undefined,
          utm_content: payload.utmContent || undefined,
          utm_term: payload.utmTerm || undefined
        }
      }
    ],
    test_event_code: event.metaTestEventCode || undefined
  };

  const endpoint = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${event.metaPixelId}/events`);
  endpoint.searchParams.set("access_token", event.metaConversionsApiToken);

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(`Meta CAPI rejeitou o lead: ${response.status} ${errorBody}`.trim());
  }

  return { tracked: true as const };
}
