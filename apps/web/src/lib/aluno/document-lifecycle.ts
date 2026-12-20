export type DocumentPaymentState = "confirmed" | "proof_review" | "processing" | "awaiting" | "rejected" | "failed" | "cancelled" | "none";
type Intent = { status: string; evidence_url?: string | null; meta?: unknown; created_at?: string | null; settled_at?: string | null };
const asObject = (value:unknown):Record<string,unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
export function documentPaymentState(intent:Intent|null|undefined):DocumentPaymentState {
  if (!intent) return "none";
  switch (intent.status) {
    case "settled": return "confirmed";
    case "pending": return intent.evidence_url ? "proof_review" : "processing";
    case "draft": return "awaiting";
    case "failed": return typeof asObject(intent.meta).reject_reason === "string" ? "rejected" : "failed";
    case "rejected": return "rejected";
    case "canceled": case "cancelled": return "cancelled";
    default: return "none";
  }
}
export function documentPaymentLabel(state:DocumentPaymentState) {
  return {confirmed:"Pagamento confirmado",proof_review:"Comprovativo em verificação",processing:"Pagamento em processamento",awaiting:"A aguardar pagamento",rejected:"Comprovativo rejeitado",failed:"Pagamento não concluído",cancelled:"Pagamento cancelado",none:""}[state];
}
export function documentRequestLabel(status:string) {
  switch(status) {
    case "granted": return "Pedido aprovado";
    case "pending_payment": return "Solicitação registada";
    case "pending": case "blocked": return "Pedido em análise";
    case "canceled": case "cancelled": return "Pedido cancelado";
    case "rejected": return "Pedido rejeitado";
    default: return "Estado por confirmar";
  }
}
export type DocumentRequestHistoryItem = {
  id:string; nome:string; codigo:string; estado:string; pagamento:DocumentPaymentState; solicitado_em:string; actualizado_em:string|null;
};
