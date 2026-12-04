import { z } from "zod";

export const supportOperations = ["manual", "page.load", "secretaria.documents.list", "balcao.payment", "balcao.reconciliation", "enrollment.finalize", "teacher.assignment", "grades.save", "documents.issue", "grades.historical", "grades.finalize"] as const;
export type SupportOperation = typeof supportOperations[number];
export const supportLabels: Record<SupportOperation, string> = {
  "enrollment.finalize": "Falha ao finalizar matrícula",
  "teacher.assignment": "Falha na atribuição docente",
  "grades.save": "Falha ao guardar notas",
  "documents.issue": "Falha na emissão de documento",
  "grades.historical": "Falha nas notas históricas",
  "grades.finalize": "Falha ao concluir notas",
  manual: "Pedido de suporte",
  "page.load": "Não foi possível carregar a página",
  "secretaria.documents.list": "Falha ao consultar documentos emitidos",
  "balcao.payment": "Falha no pagamento",
  "balcao.reconciliation": "Falha na reconciliação",
};
export const supportCategories = ["alunos", "matriculas", "financeiro", "academico", "documentos", "acesso", "tecnico", "outro"] as const;
export type SupportCategory = typeof supportCategories[number];
export const supportCategoryLabels: Record<SupportCategory,string> = { alunos:"Gestão de alunos",matriculas:"Matrículas",financeiro:"Financeiro",academico:"Académico",documentos:"Documentos",acesso:"Acesso",tecnico:"Problema técnico",outro:"Outro" };
export const supportStatusLabels = { new:"Novo",in_progress:"Em resolução",resolved:"Resolvido" } as const;
export type SupportReportSummary = { id:string; operation:SupportOperation; category:SupportCategory|null; subject:string|null; note:string|null; correlation_id:string|null; http_status:number|null; created_at:string; status:keyof typeof supportStatusLabels; revision:number; school_unread:boolean };
const uuid = z.string().uuid();
export const schoolParamSchema = z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/);
export const reportSchema = z.object({
  reportId: uuid,
  schoolParam: schoolParamSchema.optional(),
  operation: z.enum(supportOperations),
  correlationId: uuid.optional(),
  status: z.number().int().min(400).max(599).optional(),
  note: z.string().trim().max(1000).optional(),
  category: z.enum(supportCategories).optional(),
  subject: z.string().trim().min(3).max(120).optional(),
}).strict().superRefine((value, ctx) => {
  if(value.operation === "manual") {
    if(!value.category || !value.subject || !value.note || value.note.length < 3 || value.correlationId || value.status !== undefined)
      ctx.addIssue({code:z.ZodIssueCode.custom,message:"Pedido manual incompleto ou contexto inválido"});
  } else if(value.category !== undefined || value.subject !== undefined) {
    ctx.addIssue({code:z.ZodIssueCode.custom,message:"Contexto não pode ser substituído"});
  }
});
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

export function supportOperationForPath(path: string, method: string): SupportOperation | null {
  if (method === "GET" && path === "/api/secretaria/documentos/emitidos") return "secretaria.documents.list";
  if (method !== "POST") return null;
  if (/^\/api\/secretaria\/matriculas\/[^/]+\/finalizar$/.test(path)) return "enrollment.finalize";
  if (/^\/api\/(?:secretaria|escolas\/[^/]+)\/turmas\/[^/]+\/atribuir-professor$/.test(path)) return "teacher.assignment";
  if (path === "/api/secretaria/balcao/pagamentos") return "balcao.payment";
  if (path === "/api/secretaria/balcao/rematriculas/reconcile") return "balcao.reconciliation";
  if (path === "/api/professor/notas" || path === "/api/secretaria/notas") return "grades.save";
  if (path === "/api/secretaria/notas/historicas") return "grades.historical";
  if (path === "/api/professor/notas/concluir") return "grades.finalize";
  if (path === "/api/secretaria/documentos/emitir") return "documents.issue";
  return null;
}
