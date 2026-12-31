import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { Clock3, Download, History, Search } from "lucide-react";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { FilaValidacaoPagamentos } from "@/components/financeiro/FilaValidacaoPagamentos";
import { PagamentosListClient } from "@/components/financeiro/PagamentosListClient";
import { InstantWorkspaceTabs } from "@/components/financeiro/InstantWorkspaceTabs";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const PERIODOS = [["1", "24 horas"], ["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"]] as const;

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
  const q = filters.q || "";
  const days = filters.days || "30";
  const yearQuery = filters.ano_letivo_id ? `&ano_letivo_id=${encodeURIComponent(filters.ano_letivo_id)}` : "";
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const escolaId = user
    ? await resolveEscolaIdForUser(supabase, user.id, escolaParam)
    : null;

  const historico = `/escola/${encodeURIComponent(escolaParam)}/financeiro/pagamentos/export?format=csv&days=${encodeURIComponent(days)}&q=${encodeURIComponent(q)}`;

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
                <section className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <form action="" className="min-w-64 flex-1">
                      <input type="hidden" name="vista" value="historico" />
                      <input type="hidden" name="days" value={days} />
                      {filters.ano_letivo_id && <input type="hidden" name="ano_letivo_id" value={filters.ano_letivo_id} />}
                      <label className="relative block">
                        <span className="sr-only">Pesquisar pagamentos</span>
                        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                          key={q}
                          type="search"
                          name="q"
                          defaultValue={q}
                          placeholder="Aluno, método ou referência"
                          className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"
                        />
                      </label>
                    </form>
                    <nav aria-label="Período" className="flex rounded-xl border border-border bg-card p-1">
                      {PERIODOS.map(([period, label]) => (
                        <Link
                          key={period}
                          href={`?vista=historico&days=${period}&q=${encodeURIComponent(q)}${yearQuery}`}
                          aria-current={days === period ? "page" : undefined}
                          className={`rounded-lg px-3 py-1.5 text-sm font-medium ${days === period ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          {label}
                        </Link>
                      ))}
                    </nav>
                    <a href={historico} className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted">
                      <Download aria-hidden="true" className="h-4 w-4" /> Exportar
                    </a>
                  </div>
                  <PagamentosListClient escolaId={escolaId} />
                </section>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
