import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { Clock3, History } from "lucide-react";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { FilaValidacaoPagamentos } from "@/components/financeiro/FilaValidacaoPagamentos";
import { HistoricoPagamentos } from "@/components/financeiro/HistoricoPagamentos";
import { InstantWorkspaceTabs } from "@/components/financeiro/InstantWorkspaceTabs";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SearchParams = {
  vista?: "validar" | "historico";
  q?: string;
  tipo?: string;
  candidatura?: string;
  days?: string;
  ano_letivo_id?: string;
};

export default async function RecebimentosPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<SearchParams>;
}) {
  const { id: escolaParam } = await params;
  const filters = (await searchParams) ?? {};
  const vista = filters.vista === "historico" ? "historico" : "validar";
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const escolaId = user
    ? await resolveEscolaIdForUser(supabase, user.id, escolaParam)
    : null;

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title="Recebimentos"
        contextualFinancialNavigation
        breadcrumbs={[
          { label: "Financeiro", href: `/escola/${escolaParam}/financeiro` },
          { label: "Recebimentos" },
        ]}
      />

      {!escolaId ? (
        <p role="status" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          Não foi possível abrir esta escola. Volte a entrar.
        </p>
      ) : (
        <InstantWorkspaceTabs
          initialTab={vista}
          ariaLabel="Vistas de recebimentos"
          tabs={[
            {
              id: "validar",
              label: "Por validar",
              icon: <Clock3 className="h-4 w-4" />,
              content: <FilaValidacaoPagamentos escolaId={escolaId} initialEntity={filters.tipo==="matricula"?"matricula":undefined} initialCandidaturaId={filters.candidatura} />,
            },
            {
              id: "historico",
              label: "Histórico",
              icon: <History className="h-4 w-4" />,
              content: (
                <HistoricoPagamentos escolaId={escolaId} initialQuery={filters.q} initialDays={filters.days} />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
