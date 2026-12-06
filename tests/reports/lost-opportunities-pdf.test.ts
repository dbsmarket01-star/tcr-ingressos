import { describe, expect, it } from "vitest";
import { buildLostOpportunitiesPdf } from "@/features/reports/lost-opportunities-pdf";

const row = {
  eventId: "event-1",
  eventTitle: "Rodrigo Teaser em Sao Caetano do Sul",
  people: 12,
  orders: 15,
  admissions: 20,
  ticketPotentialInCents: 167900,
  feePotentialInCents: 20000,
  potentialInCents: 187900
};

describe("PDF de pedidos não convertidos", () => {
  it("separa ingressos e taxas e preserva o critério do quadro", () => {
    const pdf = buildLostOpportunitiesPdf({ rows: [row], startDate: "2026-11-01", endDate: "2026-11-30" }).toString("latin1");
    expect(pdf).toMatch(/^%PDF-1\.4/);
    expect(pdf).toContain("Pedidos nao convertidos ate agora");
    expect(pdf).toContain("1.679,00");
    expect(pdf).toContain("200,00");
    expect(pdf).toContain("1.879,00");
    expect(pdf).toContain("sem compra no mesmo evento com CPF, telefone ou e-mail coincidente");
    expect(pdf).toContain("/Count 1");
  });

  it("não expõe valores para o perfil sem acesso financeiro", () => {
    const pdf = buildLostOpportunitiesPdf({ rows: [row], ticketsOnly: true }).toString("latin1");
    expect(pdf).not.toContain("1.679,00");
    expect(pdf).not.toContain("1.879,00");
    expect(pdf).toContain("Ingressos potenciais");
  });

  it("quebra eventos em páginas sem perder totais", () => {
    const pdf = buildLostOpportunitiesPdf({ rows: Array.from({ length: 12 }, (_, index) => ({ ...row, eventId: String(index) })) }).toString("latin1");
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("20.148,00");
  });
});
