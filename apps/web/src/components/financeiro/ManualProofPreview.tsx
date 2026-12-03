"use client";
import { ExternalLink, FileText } from "lucide-react";
import type { PagamentoPendenteRow } from "@/hooks/usePagamentosPendentes";
type Payment = Pick<PagamentoPendenteRow,"escola_id"|"pagamento_id"|"comprovante_url">;
export function manualProofHref(payment: Payment) {
  return "/api/financeiro/recebimentos/comprovativo?"+new URLSearchParams({ escolaId: payment.escola_id, pagamentoId: payment.pagamento_id });
}
export function ManualProofPreview({ payment }: { payment: Payment }) {
  const href=manualProofHref(payment);
  return <section className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-primary"><FileText className="h-4 w-4"/>Comprovativo</h3>
      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold"><ExternalLink className="h-4 w-4"/>Abrir ficheiro</a>
    </div>
    <iframe src={href} title="Pré-visualização do comprovativo" sandbox="" referrerPolicy="no-referrer" className="h-[360px] w-full rounded-xl border border-border bg-white"/>
    <p className="text-xs text-muted-foreground">Confirma o valor, a conta de destino e a entrada do dinheiro antes de validar.</p>
  </section>;
}
