import { z } from "zod";

export const supportOperations = ["manual", "page.load", "secretaria.documents.list", "balcao.payment", "balcao.reconciliation"] as const;
export type SupportOperation = typeof supportOperations[number];
export const supportLabels: Record<SupportOperation, string> = {
  manual: "Pedido de suporte",
  "page.load": "Não foi possível carregar a página",
  "secretaria.documents.list": "Falha ao consultar documentos emitidos",
  "balcao.payment": "Falha no pagamento",
  "balcao.reconciliation": "Falha na reconciliação",
};
const uuid = z.string().uuid();
export const reportSchema = z.object({
  reportId: uuid,
  schoolParam: z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  operation: z.enum(supportOperations),
  correlationId: uuid.optional(),
  status: z.number().int().min(400).max(599).optional(),
  note: z.string().trim().max(1000).optional(),
}).strict();
export type ReportInput = z.infer<typeof reportSchema>;
export type ReportContext = Pick<ReportInput, "operation" | "correlationId" | "status">;

// Never copy response bodies, request URLs, query parameters, or exception messages.
export function responseContext(operation: SupportOperation, response: Pick<Response, "headers" | "status">): ReportContext {
  const id = uuid.safeParse(response.headers.get("X-Correlation-ID"));
  return { operation, ...(id.success ? { correlationId: id.data } : {}),
    ...(response.status >= 400 && response.status <= 599 ? { status: response.status } : {}) };
}
export function schoolParamFromPath(path: string): string | undefined {
  const match = /^\/escola\/([a-zA-Z0-9_-]{1,100})(?:\/|$)/.exec(path);
  return match?.[1];
}
