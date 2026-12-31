import { formatTurmaNomeHumano } from "../../utils/formatters";

/** Download names are presentation only; never use them to authorize or locate an artifact. */
export type PautaTurmaName = { nome?: string | null; turma_codigo?: string | null; turma_code?: string | null };
export const PAUTA_TURMA_NAME_FIELDS = "id,nome,turma_codigo,turma_code";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function filenamePart(value: string | null | undefined): string {
  const characters = Array.from((value ?? "").normalize("NFC")
    // No paths, quoted headers, control/bidi characters, or unpaired surrogates.
    .replace(/[\\\/<>:"|?*%\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, " ")
    .replace(/[\ud800-\udfff]/gu, " ")
    .replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, ""))
    .slice(0, 90);
  // Filesystem entry names are limited in bytes, not merely characters.
  const encoder = new TextEncoder();
  let bytes = 0;
  let result = "";
  for (const character of characters) {
    bytes += encoder.encode(character).length;
    if (bytes > 170) break;
    result += character;
  }
  return result.replace(/[.\s]+$/g, "");
}
export function pautaFilename(turma: PautaTurmaName | undefined, prefix = "Pauta"): string {
  // Reuse the same human formatter as the documents workspace, preserving
  // custom names and expanding recognized legacy identifiers (CCH-10-T-I).
  const human = formatTurmaNomeHumano({ nome: turma?.nome, turma_codigo: turma?.turma_codigo ?? turma?.turma_code });
  const name = (human === "Nome não definido" ? "" : filenamePart(human))
    || filenamePart(turma?.turma_codigo) || filenamePart(turma?.turma_code) || "Turma";
  return `${prefix} - ${name}.pdf`;
}

export function pautaContentDisposition(filename: string, disposition: "inline" | "attachment" = "inline"): string {
  const ascii = filename.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 ._()\-]/g, "") || "Pauta.pdf";
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Stable on retry and safe on case-insensitive extraction. Reserve genuine names first. */
export function pautaZipFilenames(items: readonly { turmaId: string }[], names: ReadonlyMap<string, PautaTurmaName>): Map<string, string> {
  const key = (filename: string) => filename.normalize("NFKC").toLowerCase();
  const sorted = [...items].sort((a, b) => a.turmaId < b.turmaId ? -1 : a.turmaId > b.turmaId ? 1 : 0);
  const bases = new Set(sorted.map(item => key(pautaFilename(names.get(item.turmaId)))));
  const used = new Set<string>();
  const result = new Map<string, string>();
  for (const { turmaId } of sorted) {
    if (result.has(turmaId)) throw new Error("DOCUMENT_BATCH_DUPLICATE_CLASS");
    const base = pautaFilename(names.get(turmaId));
    let filename = base;
    let suffix = 2;
    while (used.has(key(filename)) || (filename !== base && bases.has(key(filename)))) {
      filename = base.slice(0, -4) + ` (${suffix++}).pdf`;
    }
    used.add(key(filename));
    result.set(turmaId, filename);
  }
  return result;
}

/** For partial direct editions only, after the exact path was authorized by RPC. */
export function directPartialPautaTurma(path: string, escolaId: string): string | null {
  const [school, turma, period, flow, claim, token, ...rest] = path.split("/");
  return rest.length === 0 && school === escolaId && UUID.test(turma ?? "") &&
    UUID.test(period ?? "") && flow === "balcao" && UUID.test(claim ?? "") &&
    token?.endsWith(".pdf") && UUID.test(token.slice(0, -4)) ? turma : null;
}
