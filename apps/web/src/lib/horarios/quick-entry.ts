/** Escrita rápida no quadro: nomes de disciplina digitados ou colados de Excel/Word.
 * Só interpreta texto para a grelha local; guardar, validar e publicar continuam
 * no fluxo canónico do editor. */
export type QuickSubject = { id: string; disciplina: string; sigla?: string | null };
type Grid = Record<string, string | null>;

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

/** Ao colar não há quem confirme: só aceita uma correspondência única no melhor nível. */
export function resolveSubject<T extends QuickSubject>(text: string, subjects: readonly T[]): T | null {
  // A célula pode trazer o professor por baixo ou entre parênteses.
  for (const candidate of [text, text.split(/\r?\n/)[0]!, text.split(/[(\n\/]/)[0]!, text.split(/\s[-–—]\s/)[0]!]) {
    const scored = subjects.map((subject) => ({ subject, score: rank(candidate, subject) })).filter((row) => row.score !== null);
    if (!scored.length) continue;
    const best = Math.min(...scored.map((row) => row.score!));
    const top = scored.filter((row) => row.score === best);
    return top.length === 1 ? top[0]!.subject : null;
  }
  return null;
}

/** Texto tabulado da área de transferência, incluindo células com várias linhas. */
export function parseClipboardTable(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const source = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === "\t") { row.push(cell.trim()); cell = ""; }
    else if (char === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else cell += char;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  while (rows.length && rows[rows.length - 1]!.every((item) => !item)) rows.pop();
  return rows;
}

const DAY_NAMES: Record<string, string> = { seg: "segunda", ter: "terca", qua: "quarta", qui: "quinta", sex: "sexta", sab: "sabado",
  "2a": "segunda", "3a": "terca", "4a": "quarta", "5a": "quinta", "6a": "sexta" };
const dayOf = (value: string) => {
  // NFD não separa «ª»; no cabeçalho vale como «a».
  const name = normalizeEntry(value.replace(/ª/g, "a")).replace(/ feira$/, "").trim();
  return DAY_NAMES[name] ?? (Object.values(DAY_NAMES).includes(name) ? name : null);
};
const startOf = (value: string) => { const m = value.match(/(\d{1,2})\s*[:hH.]\s*(\d{2})/); return m ? m[1]!.padStart(2, "0") + ":" + m[2] : null; };
const FREE = new Set(["livre", "tempo livre", "vago", "x"]);
const BREAK = new Set(["intervalo", "recreio", "pausa", "almoco"]);
const letters = (value: string) => normalizeEntry(value).replace(/ /g, "");

export type PastePlan = {
  grid: Grid; placed: number; kept: number; outside: number;
  unknown: Array<{ text: string; keys: string[] }>;
};

/** Distribui a tabela colada. Com cabeçalho de dias, segue os dias e as horas da tabela;
 * sem cabeçalho, começa na célula indicada. Vazios nunca apagam aulas. */
export function planTimetablePaste(args: {
  rows: readonly (readonly string[])[]; anchor: string | null; grid: Grid; days: readonly string[];
  slotRows: ReadonlyArray<ReadonlyArray<string | null>>; startTime: (key: string) => string | null;
  subjects: readonly QuickSubject[]; canUse: (key: string, id: string) => boolean; locked: (key: string) => boolean;
}): PastePlan {
  const { rows, anchor, grid, days, slotRows, subjects, canUse, locked } = args;
  const plan: PastePlan = { grid: { ...grid }, placed: 0, kept: 0, outside: 0, unknown: [] };
  const header = rows.findIndex((row) => row.filter((cell) => dayOf(cell)).length >= Math.min(2, days.length));
  const isBreak = (row: readonly string[]) => { const text = row.filter((cell) => cell && !startOf(cell)).map(letters).join(""); return !!text && [...BREAK].some((word) => text.split(word).join("") === ""); };
  const columns = new Map<number, number>();
  let body: (readonly string[])[], firstRow = 0, firstColumn = 0;
  if (header >= 0) {
    rows[header]!.forEach((cell, index) => { const day = dayOf(cell), at = days.findIndex((item) => dayOf(item) === day); if (day && at >= 0) columns.set(index, at); else if (day) columns.set(index, -1); });
    body = rows.slice(header + 1);
  } else {
    body = rows.slice();
    slotRows.forEach((cells, r) => cells.forEach((key, c) => { if (key && key === anchor) { firstRow = r; firstColumn = c; } }));
  }
  body = body.filter((row) => !isBreak(row));
  // Uma nota de rodapé não anula as horas das outras linhas.
  const written = body.filter((row) => row.some((cell) => cell)), timed = written.filter((row) => startOf(row[0] ?? "")).length;
  const timeColumn = timed > 0 && !columns.has(0) && (header >= 0 || timed * 2 >= written.length) ? 0 : -1;
  if (header < 0) {
    const width = Math.max(0, ...body.map((row) => row.length));
    for (let c = timeColumn + 1; c < width; c++) columns.set(c, firstColumn + c - timeColumn - 1);
  }
  const unknown = new Map<string, { text: string; keys: string[] }>();
  body.forEach((row, index) => columns.forEach((dayIndex, column) => {
    const text = row[column] ?? "", clean = normalizeEntry(text);
    if (!clean || FREE.has(clean) || BREAK.has(clean)) return;
    const time = timeColumn === 0 ? startOf(row[0] ?? "") : null;
    if (timeColumn === 0 && !time) { plan.outside++; return; }
    // Com horas na tabela, a hora manda: nunca encaixar uma aula noutro tempo.
    const key = time ? slotRows.map((cells) => cells[dayIndex]).find((item) => item && args.startTime(item) === time) ?? null
      : slotRows[firstRow + index]?.[dayIndex] ?? null;
    if (!key) { plan.outside++; return; }
    if (locked(key)) { plan.kept++; return; }
    const subject = resolveSubject(text, subjects);
    if (!subject) {
      const entry = unknown.get(clean) ?? { text: text.split("\n")[0]!, keys: [] };
      entry.keys.push(key); unknown.set(clean, entry); return;
    }
    if (!canUse(key, subject.id)) { plan.kept++; return; }
    if (plan.grid[key] !== subject.id) { plan.grid[key] = subject.id; plan.placed++; }
  }));
  plan.unknown = [...unknown.values()];
  return plan;
}
