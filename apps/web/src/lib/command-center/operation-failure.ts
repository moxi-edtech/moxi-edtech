import { outboxErrorCode } from "../server/outbox-error";

type Operation = "balcao.payment" | "balcao.reconciliation";
type Phase = "authorization" | "validation" | "payment" | "finalization" | "receipt";
export function operationDiagnostics(operation: Operation) {
  const requestId = crypto.randomUUID();
  const started = performance.now();
  let school: string | null = null;
  return {
    authorized(escolaId: string) { school = escolaId; },
    failure(error: unknown, phase: Phase, status: number, message: string, businessCode?: string) {
      const code = outboxErrorCode(error);
      const duration = Math.max(0, performance.now() - started).toFixed(1);
      console.error("[command-center] operation failed", {
        operation, phase, code, status, school, requestId, durationMs: Number(duration),
      });
      return Response.json({ ok: false, error: message, code: businessCode ?? code, requestId }, {
        status, headers: { "Cache-Control": "private, no-store", "X-Correlation-ID": requestId, "Server-Timing": "cc;dur=" + duration },
      });
    },
  };
}
