import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const PAGE_SIZE = 25;
type Params = { estado?: string; q?: string; page?: string };
type Row = {
  aluno_id: string;
  matricula_id: string;
  nome_aluno: string;
  nome_turma: string | null;
  qtd_mensalidades_pendentes: number;
  qtd_mensalidades_atrasadas: number;
  valor_em_aberto: number;
  valor_em_atraso: number;
};
const money = (value: number) => Number(value).toLocaleString("pt-PT", {
  style: "currency", currency: "AOA", maximumFractionDigits: 2,
});

export default async function SecretariaPropinasPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Params>;
}) {
  const { id } = await params;
  const query: Params = await searchParams ?? {};
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return notFound();
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, id);
  if (!escolaId) return notFound();
  // Use the live school guard; this page never grants finance write authority.
  const access = await requireRoleInSchool({
    supabase, escolaId,
    roles: ["secretaria", "admin_secretaria", "admin_secretario", "secretaria_financeiro", "admin", "admin_escola", "admin_financeiro", "staff_admin"],
    productContext: "k12",
  });
  if (access.error || !access.user) return notFound();

  const estado = query.estado === "atrasado" ? "atrasado" : "pendente";
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  const page = typeof query.page === "string" && /^\d{1,5}$/.test(query.page) ? Math.max(1, Number(query.page)) : 1;
  const base = "/escola/" + encodeURIComponent(escolaId) + "/secretaria/propinas";
  const href = (nextEstado: string, nextPage = 1) => base + "?" + new URLSearchParams({ estado: nextEstado, page: String(nextPage), ...(q ? { q } : {}) });
  const scope = await resolveAnoLetivoScope(supabase, escolaId);
  let rows: Row[] = [];
  let total = 0;
  let unavailable = !scope;
  if (scope) {
    // Reuse the canonical financial portfolio. No new calculation or broad
    // financial capability; project only the fields needed at the desk.
    let read = supabase.from("vw_financeiro_carteira_alunos" as never)
      .select("aluno_id,matricula_id,nome_aluno,nome_turma,qtd_mensalidades_pendentes,qtd_mensalidades_atrasadas,valor_em_aberto,valor_em_atraso", { count: "exact" })
      .eq("escola_id", escolaId).eq("ano_letivo", scope.ano)
      .gt(estado === "atrasado" ? "valor_em_atraso" : "valor_em_aberto", 0);
    if (q) read = read.ilike("nome_aluno", "%" + q.replace(/[\\%_]/g, (char) => "\\" + char) + "%");
    const result = await read.order("nome_aluno").order("aluno_id").order("matricula_id")
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    unavailable = Boolean(result.error) || result.count === null || !Array.isArray(result.data);
    if (!unavailable) {
      rows = result.data as unknown as Row[];
      total = result.count ?? 0;
    }
  }

  return (
    <div className={PORTAL_PAGE_INSET + " space-y-5"}>
      <DashboardHeader title="Propinas" breadcrumbs={[
        { label: "Secretaria", href: "/escola/" + escolaId + "/secretaria" },
        { label: "Propinas" },
      ]} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{scope ? "Ano lectivo " + scope.ano + " · Matrículas activas" : "Ano lectivo indisponível"}</p>
        <Link href={"/escola/" + escolaId + "/secretaria/relatorios/propinas"} className="text-sm font-medium text-foreground underline">Relatório de propinas</Link>
      </div>
      <div className="flex flex-wrap gap-2">
        {[["pendente", "Pendentes"], ["atrasado", "Em atraso"]].map(([value, label]) => (
          <Link key={value} href={href(value)} aria-current={estado === value ? "page" : undefined}
            className={"rounded-xl border px-4 py-2 text-sm font-medium " + (estado === value ? "border-klasse-gold bg-klasse-gold/10 text-foreground" : "border-border bg-card text-muted-foreground")}>{label}</Link>
        ))}
      </div>
      <form action={base} className="flex flex-wrap gap-2">
        <input type="hidden" name="estado" value={estado} />
        <input name="q" defaultValue={q} aria-label="Pesquisar aluno" placeholder="Pesquisar aluno" maxLength={80}
          className="min-w-0 flex-1 rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20" />
        <button className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">Pesquisar</button>
      </form>
      <p className="text-xs text-muted-foreground">{estado === "pendente" ? "Todas as propinas por liquidar, incluindo as vencidas." : "Propinas vencidas com saldo por liquidar."}</p>
      {unavailable ? <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">Não foi possível consultar as propinas. Tente novamente.</p> :
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-muted-foreground"><tr>
              {["Aluno", "Turma", "Pendentes", "Em atraso", "Saldo em aberto", "Saldo em atraso"].map(label => <th key={label} scope="col" className="whitespace-nowrap p-3 font-medium">{label}</th>)}
            </tr></thead>
            <tbody>{rows.map(row => <tr key={row.matricula_id} className="border-t border-border">
              <td className="p-3"><Link className="font-medium underline-offset-4 hover:underline" href={"/escola/" + escolaId + "/secretaria/alunos/" + row.aluno_id + "?tab=financeiro"}>{row.nome_aluno}</Link></td>
              <td className="p-3">{row.nome_turma ?? "—"}</td>
              <td className="p-3 tabular-nums">{row.qtd_mensalidades_pendentes}</td>
              <td className="p-3 tabular-nums">{row.qtd_mensalidades_atrasadas}</td>
              <td className="whitespace-nowrap p-3 tabular-nums">{money(row.valor_em_aberto)}</td>
              <td className="whitespace-nowrap p-3 tabular-nums">{money(row.valor_em_atraso)}</td>
            </tr>)}
              {!rows.length && <tr><td colSpan={6} className="p-5 text-muted-foreground">{total ? "Não existem resultados nesta página." : "Nenhum aluno encontrado para este filtro."}</td></tr>}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-3 text-sm">
            <span>{total} alunos · Página {page}</span>
            <div className="flex gap-3">{page > 1 && <Link href={href(estado, page - 1)}>Anterior</Link>}{page * PAGE_SIZE < total && <Link href={href(estado, page + 1)}>Seguinte</Link>}</div>
          </div>
        </div>}
    </div>
  );
}
