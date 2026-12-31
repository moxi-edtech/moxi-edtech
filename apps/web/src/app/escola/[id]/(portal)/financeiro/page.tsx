import { GerarMensalidadesDialog } from "@/app/financeiro/_components/GerarMensalidadesDialog";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { ExtratoAlunoFinanceiro } from "@/components/financeiro/ExtratoAlunoFinanceiro";
import { FinanceiroDashboard } from "@/components/financeiro/FinanceiroDashboard";
import { FinanceiroModais } from "@/components/financeiro/FinanceiroModais";
import { requireRoleInSchool } from "@/lib/authz";
import { readPainelFinanceiro } from "@/lib/financeiro/painel";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

export default async function FinanceiroDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ aluno?: string; ano_letivo_id?: string }>;
}) {
  const { id: escolaParam } = await params;
  const { aluno, ano_letivo_id: anoLetivoPedido } = (await searchParams) ?? {};
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const escolaId = user ? await resolveEscolaIdForUser(supabase, user.id, escolaParam) : null;

  const [painel, precos] = escolaId
    ? await Promise.all([
        readPainelFinanceiro(supabase, escolaId, anoLetivoPedido),
        requireRoleInSchool({ supabase, escolaId, roles: ["admin", "admin_escola", "staff_admin", "admin_financeiro", "financeiro"], productContext: "k12" }),
      ])
    : [null, null];

  const conteudo = (
    <div className={`${PORTAL_PAGE_INSET} operations-dashboard-flow pb-16`} style={{ containerType: "inline-size" }}>
      <DashboardHeader
        title="Financeiro"
        largeDesktopTitle
        description="Recebimentos e cobranças do dia"
        actions={
          escolaId && painel?.ano?.activo ? <GerarMensalidadesDialog /> : null
        }
      />
      {user && escolaId && painel ? (
        <FinanceiroDashboard escolaId={escolaId} userId={user.id} painel={painel} />
      ) : (
        <p role="status" className="rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          Não foi possível abrir esta escola. Volte a entrar.
        </p>
      )}
    </div>
  );

  if (!escolaId || !painel) return conteudo;
  return (
    <FinanceiroModais
      key={escolaId}
      escolaId={escolaId}
      anoLetivoId={painel.ano?.id ?? null}
      podeGerirPrecos={Boolean(precos?.user && !precos.error)}
      alunoAberto={aluno ?? null}
      extrato={aluno ? <ExtratoAlunoFinanceiro supabase={supabase} escolaId={escolaId} alunoId={aluno} /> : null}
    >
      {conteudo}
    </FinanceiroModais>
  );
}
