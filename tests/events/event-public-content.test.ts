import { describe, expect, it } from "vitest";
import { getEditorialSections, getImportantInfoTopics } from "../../features/events/event-public-content";

describe("padrão público das informações do evento", () => {
  it("mantém a descrição e apresenta setores em linhas sem bolinhas", () => {
    expect(getEditorialSections("Uma noite especial.\n\nSETORES DISPONÍVEIS\n• Primeira fileira: em frente ao palco.\n• Ouro: atrás da primeira fileira.")).toEqual([
      { paragraphs: ["Uma noite especial."], items: [] },
      { heading: "SETORES", paragraphs: ["Primeira fileira: em frente ao palco.", "Ouro: atrás da primeira fileira."], items: [] }
    ]);
  });

  it("dá uma bolinha por informação, sem transformar subitens em bullets aninhados", () => {
    expect(getImportantInfoTopics("Ingresso solidário: leve alimento.\n- Acima de 12 anos: inteiro.\nClassificação: Livre. Duração aproximada: 2 horas.\nIngressos para crianças:\n- Até 2 anos: entrada gratuita.\n- De 2 a 12 anos: meia-entrada.")).toEqual([
      "Classificação: Livre.", "Duração aproximada: 2 horas.", "Ingressos para crianças:",
      "Até 2 anos: entrada gratuita.", "De 2 a 12 anos: meia-entrada.", "Acima de 12 anos: inteiro.",
      "Ingresso solidário: leve alimento."
    ]);
  });

  it("não inventa classificação, duração ou regras infantis ausentes", () => {
    expect(getImportantInfoTopics("Acesso por ordem de chegada.")).toEqual(["Acesso por ordem de chegada."]);
  });

  it("mantém uma regra longa com várias frases em uma única bolinha", () => {
    expect(getImportantInfoTopics("Ingresso solidário: leve 1 kg de alimento. Não serão aceitos sal, açúcar ou farinha. Caso não leve, pagará a diferença.")).toEqual([
      "Ingresso solidário: leve 1 kg de alimento. Não serão aceitos sal, açúcar ou farinha. Caso não leve, pagará a diferença."
    ]);
  });
});
