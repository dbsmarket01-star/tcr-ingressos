import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement } from "react";
import { ImageResponse } from "next/og";

export const runtime = "nodejs";
export const dynamic = "force-static";

/** Versioned, opaque card; never use the transparent header logo as the OG image. */
export async function GET() {
  const logo = await readFile(join(process.cwd(), "public/brands/tcr-logomarca.png"));
  return new ImageResponse(
    createElement("div", {
      style: {
        width: "100%", height: "100%", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center", background: "#084b36",
        color: "#ffffff", fontFamily: "sans-serif", border: "12px solid #28734f"
      }
    },
    createElement("img", { src: `data:image/png;base64,${logo.toString("base64")}`, width: 520, height: 169, alt: "TCR Ingressos", style: { objectFit: "contain" } }),
    createElement("div", { style: { display: "flex", marginTop: 34, fontSize: 32, fontWeight: 700 } }, "Sua próxima experiência começa aqui."),
    createElement("div", { style: { display: "flex", marginTop: 22, fontSize: 25, color: "#cce9dc" } }, "tcringressos.com.br")),
    { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=86400, immutable" } }
  );
}
