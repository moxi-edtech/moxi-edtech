import { DashboardHeader } from "@/components/layout/DashboardHeader";
import type { FiscalSchoolProjection } from "@/lib/fiscal/school-portal";

const types = { FT: "Factura", FR: "Factura-recibo", RC: "Recibo", NC: "Nota de crédito", ND: "Nota de débito" } as const;
const date = (value: string) => value.split("-").reverse().join("/");
const money = (value: string) => { const [whole, cents] = value.split("."); return whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + "," + cents + " Kz"; };

export function FiscalSchoolWorkspace({ data }: { data: FiscalSchoolProjection }) {
  return (
    <div className="space-y-6">
      <DashboardHeader title="Fiscal" description="Documentos fiscais da escola" />
      <section className="rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">Documentos emitidos</h2>
          <span className="text-xs text-muted-foreground">Ambiente de teste</span>
        </div>
        {!data.documents.length ? <p className="py-8 text-center text-sm text-muted-foreground">Ainda não há documentos.</p> :
          <ul className="divide-y divide-border">
            {data.documents.map(doc => (
              <li key={doc.id} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_8rem] sm:items-center">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-foreground">{doc.number}</p>
                  <p className="text-xs text-muted-foreground">{types[doc.type]}</p>
                </div>
                <time dateTime={doc.date} className="text-sm text-muted-foreground">{date(doc.date)}</time>
                <p className="text-sm font-semibold tabular-nums text-foreground sm:text-right">{money(doc.total)}</p>
              </li>
            ))}
          </ul>}
        {data.hasMore && <p className="pt-3 text-xs text-muted-foreground">A apresentar os 50 documentos mais recentes.</p>}
      </section>
    </div>
  );
}
