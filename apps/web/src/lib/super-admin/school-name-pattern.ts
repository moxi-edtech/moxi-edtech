const letters: Record<string, string> = { a: "aáàâã", e: "eéèê", i: "iíì", o: "oóòôõ", u: "uúùü", c: "cç", n: "nñ" };

/** PostgreSQL pattern that finds a name with or without accents; everything else is literal. */
export function schoolNamePattern(term: string): string {
  return term.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\s+/).filter(Boolean)
    .map(word => [...word].map(char => letters[char] ? `[${letters[char]}${letters[char].toUpperCase()}]` : char.replace(/[^\p{L}\p{N}]/u, "\\$&")).join(""))
    .join("\\s+");
}
