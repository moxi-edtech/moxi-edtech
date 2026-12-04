export type ManualReceivingHistoryItem = {
  pagamentoId: string;
  escolaId: string;
  alunoNome: string;
  descricao: string;
  valor: number;
  estado: "approved" | "rejected" | "failed";
  registadoEm: string;
  enviadoEm: string | null;
  decididoEm: string | null;
  motivo: string | null;
};
export function manualHistoryDecision(status: string, meta: unknown, settledAt: string | null) {
  const obj = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
  const root = obj(meta), validation = obj(root.validacao);
  const str = (v: unknown) => typeof v === "string" && v.trim() ? v : null;
  const motivo = str(validation.mensagem_secretaria) ?? str(root.reject_reason);
  const approved = status === "settled";
  const estado: ManualReceivingHistoryItem["estado"] = approved ? "approved" : status === "rejected" || motivo ? "rejected" : "failed";
  const candidate = (approved ? settledAt : null) ?? str(validation.validated_at) ?? str(root.validated_at);
  return { estado, motivo: approved ? null : motivo, decididoEm: candidate && Number.isFinite(Date.parse(candidate)) ? candidate : null };
}

/** RPC submission timestamps, never the bank transfer date or mutable updated_at. */
export function proofSubmittedAt(meta: unknown): string | null {
  const obj = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
  const root = obj(meta);
  for (const candidate of [obj(root.comprovativo).resubmitted_at, root.submitted_at]) {
    if (typeof candidate === "string" && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(candidate) && Number.isFinite(Date.parse(candidate))) return candidate;
  }
  return null;
}
const dateFormatter = new Intl.DateTimeFormat("pt-AO", {timeZone:"Africa/Luanda",day:"2-digit",month:"2-digit",year:"numeric"});
const timeFormatter = new Intl.DateTimeFormat("pt-AO", {timeZone:"Africa/Luanda",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function receivingDateTime(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const date = new Date(value);
  return { date:dateFormatter.format(date),time:timeFormatter.format(date) };
}
export function receivingDateLabel(value: string | null | undefined) {
  const parts=receivingDateTime(value);
  return parts ? parts.date+" · "+parts.time : "Não registado";
}
