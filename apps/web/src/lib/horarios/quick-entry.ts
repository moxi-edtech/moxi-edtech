/** Escrita rápida no quadro: nomes de disciplina digitados.
 * Só interpreta texto para a grelha local; guardar, validar e publicar continuam
 * no fluxo canónico do editor. */
export type QuickSubject = { id: string; disciplina: string; sigla?: string | null };

export const normalizeEntry = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const FILLER = new Set(["de", "da", "do", "das", "dos", "e", "a", "o", "em", "para"]);
const words = (value: string) => normalizeEntry(value).split(" ").filter((word) => word && !FILLER.has(word));

/** 0 = nome exacto; maior = mais fraco; null = não corresponde. */
function rank(query: string, subject: QuickSubject): number | null {
  const typed = normalizeEntry(query), name = normalizeEntry(subject.disciplina);
  if (!typed) return null;
  if (typed === name) return 0;
  if (subject.sigla && typed === normalizeEntry(subject.sigla)) return 1;
  if (name.startsWith(typed)) return 2;
  const parts = words(query), target = words(subject.disciplina);
  if (!parts.length) return null;
  // «ling port», «inf. gestão»: cada palavra abrevia, pela ordem, uma do nome.
  let at = 0;
  if (parts.every((part) => { while (at < target.length && !target[at]!.startsWith(part)) at++; return at++ < target.length; })) return 3;
  if (parts.length === 1 && parts[0]!.length > 1 && target.length > 1 && target.map((word) => word[0]).join("") === parts[0]) return 4;
  return null;
}

/** Sugestões ao escrever, da mais forte para a mais fraca. */
export function suggestSubjects<T extends QuickSubject>(query: string, subjects: readonly T[]): T[] {
  if (!normalizeEntry(query)) return [...subjects];
  return subjects.map((subject, index) => ({ subject, index, score: rank(query, subject) }))
    .filter((row) => row.score !== null).sort((a, b) => a.score! - b.score! || a.index - b.index).map((row) => row.subject);
}
