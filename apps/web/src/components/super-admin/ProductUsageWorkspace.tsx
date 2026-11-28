import { BarChart3 } from "lucide-react";

const measures = [
  { label: "Acessos por módulo", description: "Distribuição da utilização" },
  { label: "Utilizadores únicos", description: "Adopção do produto" },
  { label: "Operações concluídas", description: "Execução efectiva" },
  { label: "Taxa de abandono", description: "Fricção nos fluxos" },
  { label: "Tempo activo", description: "Envolvimento" },
  { label: "Erros por módulo", description: "Qualidade da experiência" },
] as const;

/** Presentation only: no collection, requests or synthetic production data. */
export default function ProductUsageWorkspace() {
  return (
    <section aria-label="Utilização do produto" className="min-w-0 space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <BarChart3 aria-hidden="true" className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Dados ainda indisponíveis</h3>
          <p className="mt-1 text-sm text-muted-foreground">Aguardam uma fonte de métricas validada.</p>
        </div>
      </div>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {measures.map(({ label, description }) => (
          <div key={label} className="min-w-0 rounded-xl border border-border bg-card p-4">
            <dt className="break-words text-sm font-medium text-foreground">{label}</dt>
            <dd className="mt-2 text-xl font-semibold text-muted-foreground">
              <span aria-hidden="true">—</span><span className="sr-only">Indisponível</span>
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">{description}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
