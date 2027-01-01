import { NextResponse } from "next/server";

// The internal simulator uses an authenticated server action in development.
// There is no provider that needs to call an anonymous simulation webhook.
export async function POST(_request: Request) {
  return NextResponse.json({ error: "Nao encontrado." }, { status: 404 });
}
