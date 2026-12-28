import type { LeadRequest, RelatedLead } from "@/lib/crm/lead-request";

const date = (value: string | null) => value ? new Date(value).toLocaleString("pt-AO", { timeZone: "Africa/Luanda", dateStyle: "short", timeStyle: "short" }) : null;

export default function LeadRequestSummary({ request, related, unavailable }: { request: LeadRequest | null; related: RelatedLead[]; unavailable: boolean }) {
  if (!request && !related.length && !unavailable) return null;
  const rows: Array<[string, string]> = request ? [
    ["Origem", request.canal ?? "Sem campanha identificada"],
    ["Campanha", request.campanha ?? "Não indicada"],
    ["Tipo de escola", request.segmento_label ?? "Não indicado"],
    ["Número de alunos", request.alunos_faixa ?? "Não indicado"],
    ["Província", request.provincia ?? "Não indicada"],
    ["Função do contacto", request.cargo ?? "Não indicada"],
  ] : [];
  return <section aria-label="Pedido recebido" className="mb-4 space-y-3 rounded-xl border border-border p-3 text-sm">
    {request && <>
      <div><p className="font-semibold text-foreground">{request.formulario}</p>{request.recebido_em && <p className="text-xs text-muted-foreground">Recebido pelo site em {date(request.recebido_em)}</p>}</div>
      <dl className="grid gap-2 sm:grid-cols-3">{rows.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words text-foreground">{value}</dd></div>)}</dl>
    </>}
    {related.length > 0 && <div role="note" className="rounded-xl border border-klasse-gold/40 bg-klasse-gold/10 p-3">
      <p className="font-medium text-foreground">Contacto repetido. Confira antes de ligar:</p>
      <ul className="mt-1 space-y-1 text-muted-foreground">{related.map(item => <li key={item.id} className="break-words">{item.nome_escola}{item.created_at ? " · " + date(item.created_at) : ""}{item.archived ? " · arquivado" : ""}</li>)}</ul>
    </div>}
    {unavailable && <p role="status" className="text-muted-foreground">Não foi possível carregar todos os dados do pedido. Actualize a ficha para tentar novamente.</p>}
  </section>;
}
