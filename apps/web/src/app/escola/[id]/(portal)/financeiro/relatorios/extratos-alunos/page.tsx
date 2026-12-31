import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { ExtratoActions } from "@/components/financeiro/ExtratoActions";

export const dynamic = 'force-dynamic'
export const revalidate = 0

type SearchParams = { q?: string }

export default async function Page({
  params,
  searchParams: sParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<SearchParams>;
}) {
  const { id: escolaParam } = await params;
  const searchParams = (await sParams) ?? ({} as SearchParams)
  const q = (searchParams.q || '').trim()
  const s = await supabaseServer()
  const {
    data: { user },
  } = await s.auth.getUser()
  const escolaId = user ? await resolveEscolaIdForUser(s, user.id, escolaParam) : null

  let alunos: { id: string; nome: string | null; bi_numero: string | null; responsavel: string | null; telefone_responsavel: string | null }[] = []
  
  if (escolaId) {
    let query = s
      .from('alunos')
      .select('id, nome, bi_numero, responsavel, telefone_responsavel')
      .eq('escola_id', escolaId)
      .order('nome', { ascending: true })
      .limit(50)

    if (q) query = query.ilike('nome', `%${q}%`)

    const { data } = await query
    alunos = (data ?? []) as typeof alunos
  }

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-4`}>
      <div className="flex items-end justify-between gap-4">
      <DashboardHeader title="Extractos de alunos" contextualFinancialNavigation breadcrumbs={[
        { label: "Relatórios", href: `/escola/${escolaParam}/financeiro/relatorios` },
        { label: "Extractos de alunos" },
      ]} />
        <form action="" className="flex gap-2 text-sm">
          <input type="text" name="q" defaultValue={q} placeholder="Nome do aluno" aria-label="Nome do aluno" className="h-9 rounded-xl border border-border bg-card px-3" />
          <button className="px-3 py-1.5 rounded-xl bg-klasse-gold text-klasse-gold-900 hover:brightness-95">Pesquisar</button>
        </form>
      </div>

      <div className="bg-card rounded-xl shadow-sm border border-border p-4 overflow-x-auto">
        <table className="min-w-full text-sm align-middle">
          <thead>
            <tr className="text-left text-muted-foreground border-b">
              <th className="py-2 pr-4">Nome</th>
              <th className="py-2 pr-4">BI</th>
              <th className="py-2 pr-4">Encarregado</th>
              <th className="py-2 pr-4">Telefone</th>
              <th className="py-2 pr-4">Extracto</th>
            </tr>
          </thead>
          <tbody>
            {alunos.map((a) => (
              <tr key={a.id} className="border-b last:border-b-0">
                <td className="py-2 pr-4">{a.nome ?? '—'}</td>
                <td className="py-2 pr-4">{a.bi_numero ?? '—'}</td>
                <td className="py-2 pr-4">{a.responsavel ?? '—'}</td>
                <td className="py-2 pr-4">{a.telefone_responsavel ?? '—'}</td>
                <td className="py-2 pr-4">
                  <ExtratoActions alunoId={a.id} />
                </td>
              </tr>
            ))}
            {alunos.length === 0 && (
              <tr><td className="py-6 text-center text-muted-foreground" colSpan={5}>Nenhum aluno encontrado.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
