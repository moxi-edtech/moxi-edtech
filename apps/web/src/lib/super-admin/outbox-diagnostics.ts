// Shared diagnostic contract: only known event types are exposed to the UI.
export const OUTBOX_OPERATIONS = [
  { value: "school_welcome_email", label: "Boas-vindas e primeiro acesso", module: "Escolas" },
  { value: "financeiro_propina_validada_email", label: "Confirmação de propina por e-mail", module: "Financeiro" },
  { value: "financeiro_recibo_pagamento", label: "Emissão de recibo", module: "Financeiro" },
  { value: "auth_provision_student", label: "Activação de acesso do aluno", module: "Acessos" },
  { value: "secretaria_expediente_email", label: "Envio do resumo do expediente", module: "Secretaria" },
] as const;
export type Operation = typeof OUTBOX_OPERATIONS[number]["value"];
export type FailureStatus = "failed" | "dead";
export type FailurePeriod = "all" | "24h" | "7d" | "30d";
export type FailureFilters = { offset: number; schoolId: string | null; status: FailureStatus | null; operation: Operation | "other" | null; since: string | null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseFailureFilters(params: URLSearchParams, now: number): FailureFilters | null {
  for (const key of ["offset", "school", "status", "operation", "period"]) if (params.getAll(key).length > 1) return null;
  const offsetRaw = params.get("offset") ?? "0";
  if (!/^\d{1,6}$/.test(offsetRaw)) return null;
  const offset = Number(offsetRaw);
  if (offset > 100000 || offset % 25 !== 0 || !Number.isFinite(now)) return null;
  const schoolId = params.get("school");
  if (schoolId !== null && !UUID.test(schoolId)) return null;
  const status = params.get("status");
  if (status !== null && status !== "failed" && status !== "dead") return null;
  const raw = params.get("operation");
  const operation = raw === "other" ? "other" : OUTBOX_OPERATIONS.find(x => x.value === raw)?.value ?? null;
  if (raw !== null && operation === null) return null;
  const period = params.get("period") ?? "all";
  const days = period === "24h" ? 1 : period === "7d" ? 7 : period === "30d" ? 30 : null;
  if (period !== "all" && days === null) return null;
  return { offset, schoolId, status, operation, since: days === null ? null : new Date(now - days * 86400000).toISOString() };
}
export function describeOperation(eventType: string) {
  const operation = OUTBOX_OPERATIONS.find(x => x.value === eventType);
  return operation ? { operation: operation.value, event: operation.label, module: operation.module } : { operation: "other" as const, event: "Operação não classificada", module: "Por classificar" };
}
const SQL_CAUSES: Readonly<Record<string, string>> = {
  "23502": "Campo obrigatório em falta", "23503": "Referência relacionada inválida", "23505": "Conflito de unicidade",
  "23514": "Restrição de integridade", "42501": "Permissão insuficiente", "40001": "Conflito de concorrência",
  "40P01": "Deadlock", "57014": "Execução cancelada ou expirada", "22P02": "Formato de dados inválido",
};
export function describeFailure(eventType: string, status: string, error: string | null) {
  if (eventType === "financeiro_recibo_pagamento" && error === "RECEIPT_PAYMENT_VOIDED") {
    return { cause: "Pagamento anulado", nextStep: "Confirmar o estado do pagamento. Não reprocessar.", disposition: "business_block" as const };
  }
  const code = error?.match(/^(?:OUTBOX_ERROR:(?:handler|persist):)?([0-9A-Z]{5})(?::|$| \| )/)?.[1];
  const cause = code && Object.prototype.hasOwnProperty.call(SQL_CAUSES, code) ? SQL_CAUSES[code] + " · " + code : null;
  const nextStep = eventType === "financeiro_recibo_pagamento"
    ? "Conferir pagamento e recibo existente antes de qualquer decisão."
    : eventType === "school_welcome_email" ? "Consultar a ficha da escola; repetir apenas quando o envio for seguro."
    : eventType === "auth_provision_student" ? "Conferir vínculo escolar, perfil e identidade antes de repetir."
    : eventType === "secretaria_expediente_email" ? "Conferir fecho e destinatário autorizado; verificar entrega."
    : "Consultar os logs técnicos pelo ID do evento.";
  return { cause, nextStep, disposition: status === "dead" ? "exhausted" as const : "failed" as const };
}
