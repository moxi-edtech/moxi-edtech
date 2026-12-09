"use client";
import { ExternalLink, FileText } from "lucide-react";
import type { PagamentoPendenteRow } from "@/hooks/usePagamentosPendentes";
type Payment = Pick<PagamentoPendenteRow,"escola_id"|"pagamento_id"|"comprovante_url"> & { candidatura_id?: string };
export function manualProofHref(payment: Pick<Payment,"escola_id"|"pagamento_id"|"candidatura_id">) {
  return "/api/financeiro/recebimentos/comprovativo?"+new URLSearchParams({ escolaId: payment.escola_id, ...(payment.candidatura_id ? { candidaturaId: payment.candidatura_id } : { pagamentoId: payment.pagamento_id }) });
}
export function ManualProofPreview({ payment }: { payment: Payment }) {
  const href=manualProofHref(payment);
  const pdf = /\.pdf(?:[?#]|$)/i.test(payment.comprovante_url ?? "");
  return <section className="space-y-2 rounded-xl border border-border bg-card p-3 text-card-foreground">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-card-foreground"><FileText className="h-4 w-4"/>Comprovativo</h3>
      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-card-foreground focus-visible:ring-2 focus-visible:ring-ring"><ExternalLink aria-hidden className="h-4 w-4"/>{pdf ? "Abrir PDF" : "Abrir comprovativo"}<span className="sr-only"> (noutra aba)</span></a>
    </div>
    <p className="text-xs text-muted-foreground">Abre o comprovativo numa nova aba e regressa aqui para concluir a validação.</p>
  </section>;
}
