import { NextResponse } from "next/server";

export function GET(request: Request) {
  const destination = new URL(request.url);
  destination.pathname = "/";
  const isA2 = ["a2imergidos.com.br", "www.a2imergidos.com.br"].includes(destination.hostname);
  if (!destination.searchParams.has("utm_source")) destination.searchParams.set("utm_source", "instagram");
  if (!destination.searchParams.has("utm_medium")) destination.searchParams.set("utm_medium", "organic_social");
  if (!destination.searchParams.has("utm_campaign")) destination.searchParams.set("utm_campaign", isA2 ? "bio_a2_geral" : "bio_tcr");
  if (!destination.searchParams.has("utm_content")) destination.searchParams.set("utm_content", isA2 ? "perfil_a2" : "perfil");

  return NextResponse.redirect(destination, {
    status: 307,
    headers: { "Cache-Control": "no-store" }
  });
}
