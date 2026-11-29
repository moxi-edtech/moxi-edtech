/** Persist only bounded machine-readable diagnostics, never exception payloads. */
export function outboxErrorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3}|ECONNRESET|ETIMEDOUT|ENOTFOUND)$/.test(code)) return code;
  }
  if (error instanceof Error && error.name === "TimeoutError") return "TIMEOUT";
  return "UNCLASSIFIED";
}
export function summarizeOutboxError(value: string | null): string {
  if (!value) return "Sem diagnóstico registado";
  const match = /^OUTBOX_ERROR:(handler|persist):([0-9A-Z_]+)(?:$| \| )/.exec(value);
  if (match && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3}|ECONNRESET|ETIMEDOUT|ENOTFOUND|TIMEOUT|UNCLASSIFIED)$/.test(match[2])) {
    return (match[1] === "handler" ? "Execução" : "Registo do resultado") + " · " + match[2];
  }
  if (value.includes("[object Object]")) return "Erro antigo sem código técnico" + (value.includes("released_stuck_processing") ? " · Recuperação de processamento" : "");
  return "Erro registado · Consultar logs técnicos pelo ID";
}
