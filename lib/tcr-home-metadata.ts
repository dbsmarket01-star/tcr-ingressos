import type { Metadata } from "next";

export const TCR_HOME_SOCIAL_IMAGE = "/social/tcr-home-v1";

/** Homepage only: event pages keep their own artwork and tenant branding. */
export function getTcrHomeMetadata(context: {
  organization: { slug: string };
  isPlatformHost: boolean;
}): Metadata {
  if (context.isPlatformHost || context.organization.slug !== "tcr-ingressos") return {};

  const url = "https://www.tcringressos.com.br/";
  const title = "TCR Ingressos | Bilheteria oficial";
  const description = "Encontre seu próximo evento e compre seus ingressos na bilheteria oficial TCR.";
  const image = {
    url: new URL(TCR_HOME_SOCIAL_IMAGE, url).toString(),
    width: 1200,
    height: 630,
    type: "image/png",
    alt: "TCR Ingressos — Bilheteria oficial"
  };

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", locale: "pt_BR", siteName: "TCR Ingressos", title, description, url, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] }
  };
}
