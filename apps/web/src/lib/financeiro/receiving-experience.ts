export type DocumentProgressInput = {
  requestId: string | null;
  requestStatus: "available" | "pending_payment" | "pending" | "blocked" | "granted" | "canceled" | "rejected";
  paymentRequired: boolean;
  paymentStatus: "none" | "awaiting" | "proof_review" | "processing" | "confirmed" | "rejected" | "failed" | "cancelled";
  requestedAt?: string | null;
  proofSubmittedAt?: string | null;
  confirmedAt?: string | null;
  // Must come from the existing authoritative access decision, not from settlement.
  canIssue: boolean;
};
export type ProgressStep = { id: string; label: string; state: "complete" | "current" | "waiting" | "error"; at?: string | null };
function knownTimestamp(value?: string | null): string | null {
  return typeof value === "string" && /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}
export function buildDocumentProgress(input: DocumentProgressInput): ProgressStep[] {
  if (!input.requestId || input.requestStatus === "available") return [];
  const steps: ProgressStep[] = [{id:"request",label:"Pedido registado",state:"complete",at:knownTimestamp(input.requestedAt)}];
  const terminal = input.requestStatus === "canceled" || input.requestStatus === "rejected";
  if (input.paymentRequired || input.paymentStatus !== "none") {
    const submitted = knownTimestamp(input.proofSubmittedAt);
    if (submitted || input.paymentStatus === "proof_review") steps.push({id:"proof",label:"Comprovativo enviado",state:"complete",at:submitted});
    switch(input.paymentStatus) {
      case "confirmed": steps.push({id:"payment",label:"Pagamento confirmado",state:"complete",at:knownTimestamp(input.confirmedAt)}); break;
      case "proof_review": steps.push({id:"payment",label:"Comprovativo em verificação",state:terminal?"waiting":"current"}); break;
      case "processing": steps.push({id:"payment",label:"Pagamento em processamento",state:terminal?"waiting":"current"}); break;
      case "rejected": steps.push({id:"payment",label:"Comprovativo rejeitado",state:"error"}); break;
      case "failed": steps.push({id:"payment",label:"Pagamento não concluído",state:"error"}); break;
      case "cancelled": steps.push({id:"payment",label:"Pagamento cancelado",state:"error"}); break;
      default: if(!terminal) steps.push({id:"payment",label:"A aguardar pagamento",state:"current"});
    }
  }
  if(terminal) {
    steps.push({id:"document",label:input.requestStatus==="canceled"?"Pedido cancelado":"Pedido rejeitado",state:"error"});
    return steps;
  }
  if (input.requestStatus === "granted" && (!input.paymentRequired || input.paymentStatus==="confirmed")) {
    steps.push({id:"document",label:input.canIssue?"Disponível para impressão":"Pedido aprovado",state:input.canIssue?"complete":"current"});
  } else if (input.paymentStatus==="confirmed" || (!input.paymentRequired && input.paymentStatus==="none")) {
    steps.push({id:"document",label:input.requestStatus==="blocked"?"Pedido em análise":"A aguardar disponibilização",state:"current"});
  } else steps.push({id:"document",label:"Documento disponível",state:"waiting"});
  return steps;
}
export const REJECTION_REASONS = [
  {id:"unreadable",label:"Comprovativo ilegível"},
  {id:"amount",label:"Valor incorrecto"},
  {id:"account",label:"Conta bancária incorrecta"},
  {id:"duplicate",label:"Comprovativo duplicado"},
  {id:"other",label:"Outro motivo"},
] as const;
export type RejectionReasonId = typeof REJECTION_REASONS[number]["id"];
export function rejectionMessage(reason: RejectionReasonId | "", details: string): string | null {
  const selected = REJECTION_REASONS.find(item=>item.id===reason);
  if (!selected) return null;
  const note = details.trim();
  if(reason==="other" && !note) return null;
  const message=reason==="other"?note: selected.label+(note?" — "+note:"");
  return message.length<=500 ? message : null;
}
