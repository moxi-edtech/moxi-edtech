"use client";

import { WorkspaceLink as Link } from "@/components/super-admin/workspace-navigation";
import { ArrowRight, Check, CircleDashed } from "lucide-react";
import { WidgetEmpty, WidgetSkeleton } from "@/components/super-admin/WidgetStates";

interface Escola {
  id: string;
  nome: string;
  plano: string;
  onboarding_finalizado: boolean;
  progresso_onboarding: number;
  alunos_ativos: number;
  semActividadeRecente?: boolean;
}

interface Props {
  escolas?: Escola[];
  isLoading?: boolean;
}

export default function SchoolsSection({ escolas, isLoading = false }: Props) {
  if (isLoading) return <WidgetSkeleton lines={4} />;

  const schools = [...(escolas ?? [])].sort((a, b) => Number(Boolean(b.semActividadeRecente)) - Number(Boolean(a.semActividadeRecente)));

  return (
    <section className="rounded-xl border border-border bg-card p-6 shadow-sm">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">Escolas</h2>
          <p className="mt-1 text-sm text-muted-foreground">Activação, alunos e registo recente de actividade por escola.</p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-emerald/10 px-3 py-1 text-sm font-medium text-emerald">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald" />
          {schools.length} unidades
        </span>
      </div>

      <div className="grid gap-3">
        {schools.length === 0 ? (
          <WidgetEmpty
            title="Sem escolas"
            message="Nenhuma escola disponível."
            nextStep="Actualize e tente novamente."
          />
        ) : (
          schools.map((escola) => (
            <article
              key={escola.id}
              className="flex flex-col justify-between gap-4 rounded-xl border border-border p-4 transition hover:ring-1 hover:ring-amber/25 md:flex-row md:items-center"
            >
              <div className="min-w-0 md:w-1/3">
                <h3 className="truncate text-sm font-semibold text-foreground">{escola.nome}</h3>
                <p className="text-sm text-muted-foreground">Plano {escola.plano}</p>{escola.semActividadeRecente && <p className="mt-1 text-xs font-medium text-destructive">Sem registo de actividade há 5 dias</p>}
              </div>

              <div className="w-full md:max-w-md">
                <div className="mb-1 flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    {escola.onboarding_finalizado ? "Tudo pronto para operar" : "Em fase de configuração"}
                  </span>
                  <span className="font-semibold text-foreground">{escola.progresso_onboarding}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-emerald transition-all duration-700"
                    style={{ width: `${escola.progresso_onboarding}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 md:w-1/4 md:justify-end">
                <p className="text-sm text-muted-foreground">Alunos: {escola.alunos_ativos?.toLocaleString("pt-AO") ?? "—"}</p>

                <span
                  className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm ${
                    escola.onboarding_finalizado ? "bg-emerald/10 text-klasse-green dark:text-emerald-300" : "bg-muted text-muted-foreground"
                  }`}
                >
                  {escola.onboarding_finalizado ? <Check className="h-4 w-4" /> : <CircleDashed className="h-4 w-4" />}
                  {escola.onboarding_finalizado ? "Concluído" : "Em curso"}
                </span>

                <Link href={"/super-admin/escolas/" + encodeURIComponent(escola.id)} prefetch={false} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm text-foreground transition hover:ring-1 hover:ring-amber/25">
                  Ver escola
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
