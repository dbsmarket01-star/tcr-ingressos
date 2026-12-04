import { z } from "zod";
import { isValidCpf } from "@/lib/document-validation";
import { isValidBrazilianPhone } from "@/lib/phone-validation";

export const checkoutOrderSchema = z.object({
  eventId: z.string().min(1),
  eventSlug: z.string().min(1),
  buyerName: z.string().min(3),
  buyerEmail: z.string().email(),
  buyerDocument: z.string().refine(isValidCpf, {
    message: "Informe um CPF válido."
  }),
  buyerPhone: z.string().refine(isValidBrazilianPhone, {
    message: "Informe um telefone válido com DDD."
  }).optional(),
  buyerPostalCode: z.string().refine((value) => value.replace(/\D/g, "").length === 8, {
    message: "Informe um CEP válido."
  }),
  buyerCity: z.string().min(2),
  buyerState: z.string().max(2).optional(),
  buyerNeighborhood: z.string().max(100).optional(),
  churchName: z.string().max(120).optional(),
  couponCode: z.string().optional(),
  utmSource: z.string().optional(),
  utmMedium: z.string().optional(),
  utmCampaign: z.string().optional(),
  utmContent: z.string().optional(),
  utmTerm: z.string().optional(),
  referrer: z.string().optional(),
  landingPage: z.string().optional(),
  firstTouchLandingPage: z.string().optional(),
  firstTouchUtmSource: z.string().optional(),
  firstTouchUtmMedium: z.string().optional(),
  firstTouchUtmCampaign: z.string().optional(),
  firstTouchUtmContent: z.string().optional(),
  firstTouchMetaFbc: z.string().optional(),
  firstTouchAt: z.date().optional(),
  metaFbp: z.string().optional(),
  metaFbc: z.string().optional(),
  clientIpAddress: z.string().optional(),
  clientUserAgent: z.string().optional(),
  items: z
    .array(
      z.object({
        lotId: z.string().min(1),
        lotOptionId: z.string().optional(),
        seatIds: z.array(z.string().min(1)).optional(),
        quantity: z.number().int().min(0)
      })
    )
    .refine((items) => items.some((item) => item.quantity > 0), {
      message: "Selecione pelo menos um ingresso."
    }),
  hotelGuests: z.array(
    z.object({
      lotId: z.string().min(1),
      guestIndex: z.number().int().min(1),
      guest1Name: z.string().optional(),
      guest1Document: z.string().optional(),
      guest1BirthDate: z.string().optional(),
      guest1Email: z.string().optional(),
      guest1Phone: z.string().optional(),
      guest2Name: z.string().optional(),
      guest2Document: z.string().optional(),
      guest2BirthDate: z.string().optional()
    })
  ).optional()
});

export type CheckoutOrderInput = z.infer<typeof checkoutOrderSchema>;
