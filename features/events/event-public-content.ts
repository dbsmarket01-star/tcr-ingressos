type EditorialSection = { heading?: string; paragraphs: string[]; items: string[] };

const sectionHeading = /^(setores(?: disponíveis)?|condições especiais|ingressos especiais|mesa|camarotes disponíveis):?$/iu;
const listPrefix = /^(?:✅\s*|[•-]\s+)/u;

export function getEditorialSections(value?: string | null): EditorialSection[] {
  const sections: EditorialSection[] = [];
  let current: EditorialSection = { paragraphs: [], items: [] };
  for (const block of String(value ?? "").replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    for (const line of block.split("\n").map((part) => part.trim()).filter(Boolean)) {
      const heading = line.match(sectionHeading)?.[1];
      if (heading) {
        if (current.paragraphs.length || current.items.length) sections.push(current);
        current = { heading: /^setores/iu.test(heading) ? "SETORES" : heading, paragraphs: [], items: [] };
      } else if (listPrefix.test(line)) {
        const item = line.replace(listPrefix, "");
        // O bloco de setores do modelo aprovado usa linhas simples, sem bolinhas.
        if (current.heading === "SETORES") current.paragraphs.push(item);
        else current.items.push(item);
      } else {
        current.paragraphs.push(line);
      }
    }
  }
  if (current.paragraphs.length || current.items.length) sections.push(current);
  return sections;
}

export function getImportantInfoTopics(value?: string | null): string[] {
  const topics = String(value ?? "")
    .split(/\r?\n|(?<=\.)\s+(?=(?:Classifica[çc][ãa]o|Dura[çc][ãa]o aproximada|Ingressos? para crian[çc]as|At[eé] 2 anos|De 2 a 12 anos|Acima de 12 anos)\b)/iu)
    .map((topic) => topic.trim().replace(listPrefix, ""))
    .filter(Boolean);
  // Mantém as regras próprias de cada evento, mas começa sempre pelos mesmos campos.
  const priority = [/^classifica[çc][ãa]o\b/iu, /^dura[çc][ãa]o aproximada\b/iu,
    /^ingressos? para crian[çc]as\b/iu, /^at[eé] 2 anos\b/iu,
    /^de 2 a 12 anos\b/iu, /^acima de 12 anos\b/iu];
  return topics.map((text, index) => ({ text, index, rank: priority.findIndex((pattern) => pattern.test(text)) }))
    .sort((a, b) => (a.rank < 0 ? priority.length : a.rank) - (b.rank < 0 ? priority.length : b.rank) || a.index - b.index)
    .map(({ text }) => text);
}
