// First-pass import identity check. It must not pick a student by name alone.
export type StudentIdentity = {
  nome?: string | null;
  nome_completo?: string | null;
  data_nascimento?: string | null;
  bi_numero?: string | null;
  numero_documento?: string | null;
  numero_processo_legado?: string | null;
  deleted_at?: string | null;
};
export type StagedIdentity = StudentIdentity & {
  row_number?: number | null;
  numero_processo?: string | null;
  raw_data?: unknown;
};
export type IdentityBlock = {
  linha: number;
  codigo: "IDENTIDADE_INSUFICIENTE" | "DUPLICADO_LOTE" | "IDENTIDADE_AMBIGUA" | "IDENTIDADE_DIVERGENTE" | "PROCESSO_ARQUIVADO" | "RESOLUCAO_INSEGURA";
};
const clean = (v: unknown) => typeof v === "string" ? v.trim() : "";
const nameKey = (v: unknown) => clean(v).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const docKey = (v: unknown) => clean(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
const birthKey = (v: unknown) => {
  const value = clean(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
};
const nameDateKey = (name: unknown, birth: unknown) => {
  const n = nameKey(name), b = birthKey(birth);
  return n && b ? n + ":" + b : "";
};
const raw = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
function add(index: Map<string, Set<number>>, key: string, id: number) {
  if (!key) return;
  const values = index.get(key) ?? new Set<number>();
  values.add(id);
  index.set(key, values);
}
function collect(index: Map<string, Set<number>>, keys: string[]) {
  const result = new Set<number>();
  for (const key of keys) for (const id of index.get(key) ?? []) result.add(id);
  return result;
}
export function findImportIdentityBlocks(staged: readonly StagedIdentity[], existing: readonly StudentIdentity[]): IdentityBlock[] {
  const canonical = new Map<string, Set<number>>();
  const exact = new Map<string, Set<number>>();
  const docKeys = (student: StudentIdentity) => [docKey(student.bi_numero), docKey(student.numero_documento)].filter(Boolean);
  existing.forEach((student, index) => {
    for (const doc of docKeys(student)) add(canonical, "d:" + doc, index);
    const nd = nameDateKey(student.nome_completo || student.nome, student.data_nascimento);
    if (nd) add(canonical, "n:" + nd, index);
    const legacy = clean(student.numero_processo_legado);
    if (legacy) add(canonical, "p:" + legacy, index);
    // Mirror the current RPC's raw matching exactly (not a normalised approximation).
    if (student.bi_numero) add(exact, "d:" + student.bi_numero, index);
    if (student.nome_completo && student.data_nascimento)
      add(exact, "n:" + student.nome_completo.toLowerCase() + ":" + student.data_nascimento, index);
  });
  const rows = staged.map((student, index) => {
    const data = raw(student.raw_data);
    const name = clean(student.nome) || clean(data.NOME_COMPLETO);
    const birth = birthKey(student.data_nascimento) || birthKey(data.DATA_NASCIMENTO);
    const doc = docKey(clean(student.bi_numero) || clean(data.BI_NUMERO));
    const legacy = clean(student.numero_processo) || clean(data.NUMERO_PROCESSO);
    const nd = nameDateKey(name, birth);
    const keys = [...(doc ? ["d:" + doc] : []), ...(nd ? ["n:" + nd] : []), ...(legacy ? ["p:" + legacy] : [])];
    return { student, index, name, birth, doc, legacy, nd, keys, linha: student.row_number ?? index + 1 };
  });
  const batch = new Map<string, Set<number>>();
  for (const row of rows) for (const key of row.keys) add(batch, key, row.index);
  const blocks: IdentityBlock[] = [];
  for (const row of rows) {
    const reject = (codigo: IdentityBlock["codigo"]) => blocks.push({ linha: row.linha, codigo });
    if (!nameKey(row.name) || (!row.doc && !row.nd)) {
      reject("IDENTIDADE_INSUFICIENTE"); continue;
    }
    if (row.keys.some(key => (batch.get(key)?.size ?? 0) > 1)) {
      reject("DUPLICADO_LOTE"); continue;
    }
    const matches = collect(canonical, row.keys);
    if (matches.size > 1) { reject("IDENTIDADE_AMBIGUA"); continue; }
    if (matches.size === 0) continue;
    const id = [...matches][0]!;
    const student = existing[id]!;
    if (student.deleted_at) { reject("PROCESSO_ARQUIVADO"); continue; }
    const knownDocuments = docKeys(student);
    if ((row.doc && knownDocuments.length && !knownDocuments.includes(row.doc)) ||
        nameKey(row.name) !== nameKey(student.nome_completo || student.nome) ||
        (row.birth && student.data_nascimento && row.birth !== student.data_nascimento)) {
      reject("IDENTIDADE_DIVERGENTE"); continue;
    }
    // A unique normalised match is not enough: the legacy RPC must target the same record.
    const rawBi = clean(row.student.bi_numero);
    const rawName = clean(row.student.nome);
    const rawBirth = birthKey(row.student.data_nascimento);
    const byBi = rawBi ? exact.get("d:" + rawBi) : undefined;
    const byName = rawName && rawBirth ? exact.get("n:" + rawName.toLowerCase() + ":" + rawBirth) : undefined;
    const actual = byBi?.size ? byBi : byName;
    // Do not allow the name/date fallback to silently reuse a homonym with no supporting document.
    if (!actual || actual.size !== 1 || !actual.has(id) ||
        (!rawBi || !byBi?.has(id)) && (!row.doc || !knownDocuments.includes(row.doc))) {
      reject("RESOLUCAO_INSEGURA");
    }
  }
  return blocks;
}
