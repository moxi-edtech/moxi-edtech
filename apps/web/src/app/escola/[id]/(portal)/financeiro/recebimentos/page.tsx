import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { FinancialPortalLink as Link } from "@/components/layout/FinancialPortalLink";
import { ArrowRight, Clock3, History, Wallet } from "lucide-react";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { FilaValidacaoPagamentos } from "@/components/financeiro/FilaValidacaoPagamentos";
import { PagamentosListClient } from "@/components/financeiro/PagamentosListClient";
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

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title="Recebimentos"
        contextualFinancialNavigation
        description="Registe entradas, valide comprovativos e consulte o histórico num único lugar."
        breadcrumbs={[
          { label: "Início", href: `/escola/${escolaParam}` },
          { label: "Financeiro", href: `/escola/${escolaParam}/financeiro` },
          { label: "Recebimentos" },
        ]}
      />

      {!escolaId ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          Não foi possível identificar a escola ativa.
        </div>
      ) : (
        <InstantWorkspaceTabs
          initialTab={vista}
          ariaLabel="Vistas de recebimentos"
          actions={
            <Link
              href={`/escola/${encodeURIComponent(escolaParam)}/financeiro/cobrancas${filters.ano_letivo_id ? `?ano_letivo_id=${encodeURIComponent(filters.ano_letivo_id)}` : ""}`}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Wallet className="h-4 w-4" /> Abrir carteira de cobranças
            </Link>
          }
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
                <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm md:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Mostrar pagamentos dos últimos
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {["1", "7", "30", "90"].map((period) => (
                          <Link
                            key={period}
                            href={`?vista=historico&days=${period}&q=${encodeURIComponent(q)}${yearQuery}`}
                            className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
                              days === period
                                ? "border-emerald-600 bg-emerald-600 text-white"
                                : "border-border text-muted-foreground hover:bg-muted"
                            }`}
                          >
                            {period === "1" ? "1 dia" : `${period} dias`}
                          </Link>
                        ))}
                      </div>
                    </div>
                    <form action="" className="flex w-full gap-2 lg:max-w-xl">
                      <input type="hidden" name="vista" value="historico" />
                      <input type="hidden" name="days" value={days} />
                      {filters.ano_letivo_id && <input type="hidden" name="ano_letivo_id" value={filters.ano_letivo_id} />}
                      <input
                        type="search"
                        name="q"
                        defaultValue={q}
                        placeholder="Pesquisar por método ou referência…"
                        className="h-10 min-w-0 flex-1 rounded-lg border border-border px-3 text-sm outline-none focus:border-border"
                      />
                      <button className="inline-flex h-10 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">
                        Pesquisar <ArrowRight className="h-4 w-4" />
                      </button>
                    </form>
                  </div>
                  <div className="flex justify-end gap-2 text-xs">
                    <span className="self-center text-muted-foreground">Exportar:</span>
                    <Link
                      href={`/escola/${escolaParam}/financeiro/pagamentos/export?format=csv&days=${encodeURIComponent(days)}&q=${encodeURIComponent(q)}`}
                      target="_blank"
                      className="rounded-lg border border-border px-3 py-1.5 font-semibold text-muted-foreground"
                    >
                      Excel/CSV
                    </Link>
                    <Link
                      href={`/escola/${escolaParam}/financeiro/pagamentos/export?format=json&days=${encodeURIComponent(days)}&q=${encodeURIComponent(q)}`}
                      target="_blank"
                      className="rounded-lg border border-border px-3 py-1.5 font-semibold text-muted-foreground"
                    >
                      JSON
                    </Link>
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
