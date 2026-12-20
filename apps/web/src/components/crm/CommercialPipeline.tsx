import { Fragment, type ReactNode } from "react";

type Stage = { id: string; label: string };

export default function CommercialPipeline<T extends { id: string; etapa: string }>({
  leads, stages, renderLead,
}: { leads: readonly T[]; stages: readonly Stage[]; renderLead: (lead: T) => ReactNode }) {
  const columns = new Map(stages.map(stage => [stage.id, [] as T[]]));
  const unknown: T[] = [];
  for (const lead of leads) {
    const column = columns.get(lead.etapa);
    if (column) column.push(lead);
    else unknown.push(lead);
  }
  const visibleStages = unknown.length ? [...stages, { id: "__unknown", label: "Por definir" }] : stages;
  return (
    <div className="flex w-full min-w-0 gap-4 overflow-x-auto pb-4" role="region" tabIndex={0} aria-label="Pipeline comercial">
      {visibleStages.map(stage => {
        const items = stage.id === "__unknown" ? unknown : columns.get(stage.id) ?? [];
        return (
          <section key={stage.id} className="flex w-72 shrink-0 flex-col gap-2" aria-label={stage.label}>
            <div className="flex items-center gap-2 px-2 py-1">
              <h3 className="text-sm font-semibold text-muted-foreground">{stage.label}</h3>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">{items.length}</span>
            </div>
            <div className="flex min-h-[220px] flex-1 flex-col gap-2.5 rounded-xl border border-border bg-muted/30 p-2">
              {items.length ? items.map(lead => <Fragment key={lead.id}>{renderLead(lead)}</Fragment>) : <p className="p-5 text-center text-xs text-muted-foreground">Sem escolas</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
