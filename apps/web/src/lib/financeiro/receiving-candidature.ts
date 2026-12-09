import type { PagamentoPendenteRow } from "@/hooks/usePagamentosPendentes";

export const CANDIDATURE_RECEIVING_STATES = ["aguardando_compensacao", "aguardando_pagamento"] as const;
export type ReceivingEntity = "todos" | "mensalidade" | "servico" | "matricula";
export type CandidateReceiving = Omit<PagamentoPendenteRow, "tipo_entidade" | "valor_esperado" | "valor_enviado"> & {
  tipo_entidade: "matricula";
  valor_esperado: number | null;
  valor_enviado: number | null;
  candidatura_id: string;
  candidatura_status: string;
  receiving_revision: string | null;
  turma_preferencial_id: string | null;
  parcial: boolean;
};
export type UnifiedReceivingRow = PagamentoPendenteRow | CandidateReceiving;
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const str = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
export function receivingAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)$/.test(raw)) return null;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : /\.\d{3}$/.test(raw) ? raw.replace(/\./g, "") : raw;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}
export function candidateProofPath(payment: unknown, school: string, candidate: string, supabaseUrl = ""): string | null {
  const p = record(payment);
  let path = str(p.comprovativo_path) ?? str(p.comprovativo_url);
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (url.origin !== new URL(supabaseUrl).origin) return null;
      const match = url.pathname.match(/^\/storage\/v1\/object\/(?:sign|public|authenticated)\/candidaturas\/(.+)$/);
      if (!match) return null;
      path = decodeURIComponent(match[1]!);
    } catch { return null; }
  }
  if (path.length > 512 || path.includes("..") || /[\\\x00-\x1f?#%]/.test(path) || !path.startsWith(school + "/" + candidate + "/") || path.endsWith("/")) return null;
  return path;
}
export function candidateReceivingRow(raw: unknown, school: string, supabaseUrl: string): CandidateReceiving {
  const row = record(raw), p = record(row.pagamento), course = record(row.cursos);
  const id = str(row.id) ?? "";
  const uploaded = str(p.uploaded_at);
  const uploadedAt = uploaded && /^\d{4}-\d\d-\d\dT/.test(uploaded) && Number.isFinite(Date.parse(uploaded)) ? uploaded : null;
  const path = candidateProofPath(p, school, id, supabaseUrl);
  return {
    pagamento_id: "candidatura:" + id, candidatura_id: id, candidatura_status: str(row.status) ?? "", receiving_revision: str(row.updated_at),
    escola_id: school, mensalidade_id: "", aluno_id: "", aluno_nome: str(row.nome_candidato) ?? "Candidato sem nome",
    turma_codigo: str(course.nome), turma_preferencial_id: str(row.turma_preferencial_id),
    valor_esperado: receivingAmount(p.valor_esperado),
    valor_enviado: receivingAmount(p.valor_declarado ?? p.valor ?? p.amount),
    comprovante_url: path, mensagem_aluno: null, reference: str(p.referencia), metodo: str(p.metodo),
    tipo_entidade: "matricula", servico_codigo: null, servico_nome: "Matrícula",
    created_at: str(row.created_at) ?? new Date(0).toISOString(), comprovativo_enviado_em: uploadedAt,
    estado_operacional: path ? "comprovativo_enviado" : "sem_comprovativo", idade_horas: 0, prioridade: "normal",
    parcial: p.parcial === true || ["true","1","sim","yes"].includes(String(p.parcial ?? "").toLowerCase()),
  };
}
export function candidateConversionPayload(row: CandidateReceiving) {
  if (!(CANDIDATURE_RECEIVING_STATES as readonly string[]).includes(row.candidatura_status)) throw Error("O processo já não aguarda pagamento.");
  if (!row.receiving_revision) throw Error("Actualize a fila antes de confirmar.");
  if (!row.turma_preferencial_id) throw Error("Defina a turma na matrícula antes de compensar.");
  if (row.parcial) throw Error("Pagamento parcial não permitido. Reveja o processo de matrícula.");
  const method = (row.metodo ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  const metodo = /^(tpa|mcx|multicaixa)$/.test(method) ? "TPA" : /^(transferencia|transfer)$/.test(method) ? "TRANSFERENCIA" : /^(cash|dinheiro|numerario)$/.test(method) ? "CASH" : null;
  if (!metodo) throw Error("Método de pagamento não registado. Reveja o processo de matrícula.");
  if (row.valor_enviado === null || row.valor_enviado <= 0) throw Error("Valor declarado não registado. Reveja o processo de matrícula.");
  if (row.valor_esperado !== null && Math.abs(row.valor_esperado-row.valor_enviado) >= 0.005) throw Error("O valor declarado diverge do valor esperado.");
  if (metodo === "TRANSFERENCIA" && !row.comprovante_url) throw Error("Comprovativo de transferência indisponível.");
  if (metodo === "TPA" && !row.reference) throw Error("Referência TPA não registada.");
  return { candidatura_id: row.candidatura_id, escola_id: row.escola_id, confirm_receiving: true, receiving_revision: row.receiving_revision, turma_id: row.turma_preferencial_id, metodo_pagamento: metodo,
    comprovativo_path: row.comprovante_url ?? undefined, referencia: row.reference ?? undefined,
    amount: row.valor_enviado, parcial: false };
}
/** Fair deterministic pagination across already-authorized ordered read sources.
 * No full-table fetch and no duplicated/skipped rows in a stable snapshot.
 * Sources alternate until one is exhausted; each keeps its internal order. */
export function receivingPageWindow(counts: readonly number[], offset: number, limit: number) {
  const prefix = (pos: number) => {
    let lo = 0, hi = Math.max(0, ...counts);
    const sum = (round: number) => counts.reduce((total, n) => total + Math.min(n, round), 0);
    const target = Math.max(0, Math.min(pos, sum(hi)));
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (sum(mid) <= target) lo = mid; else hi = mid - 1;
    }
    const used = counts.map(n => Math.min(n, lo));
    let rest = target - sum(lo);
    for (let i = 0; rest > 0 && i < counts.length; i++) if (used[i]! < counts[i]!) { used[i]!++; rest--; }
    return used;
  };
  const start = prefix(offset), end = prefix(offset+limit), order: number[] = [];
  const current = [...start];
  for (;;) {
    let selected = -1;
    for (let i = 0; i < counts.length; i++) if (current[i]! < end[i]! && (selected < 0 || current[i]! < current[selected]!)) selected=i;
    if (selected < 0) break;
    order.push(selected); current[selected]!++;
  }
  return { offsets:start, sizes:end.map((n,i)=>n-start[i]!), order };
}
export function interleaveReceivingPage<T>(order: readonly number[], sources: readonly T[][]): T[] {
  const indexes = sources.map(()=>0);
  return order.flatMap(i => {
    const row = sources[i]?.[indexes[i]!++];
    return row === undefined ? [] : [row];
  });
}
