import ActivityPautaPreview from "@/components/academico/ActivityPautaPreview";
import { formatActivityPautaMark, type ActivityPautaSearch } from "@/lib/academico/activity-pauta-preview";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { buildPortalHref } from "@/lib/navigation";
import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = 'force-dynamic';

type Search = ActivityPautaSearch & { orderBy?: string; dir?: string; page?: string; pageSize?: string };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>, searchParams?: Promise<Search> }) {
  const [{ id: idParam }, search] = await Promise.all([params, searchParams]);
  if (search && (search.turma_id !== undefined || search.avaliacao_id !== undefined || search.trimestre !== undefined)) {
    return <ActivityPautaPreview escolaParam={idParam} search={search} portalBase="admin" />;
  }
  const s = await supabaseServer();

  const { data: { user } } = await s.auth.getUser();
  if (!user) return notFound();

  const escolaId = await resolveEscolaIdForUser(s as any, user.id, idParam);
  if (!escolaId) return notFound();

  const sp = search ?? {};
  const orderBy = sp.orderBy === 'nota' ? 'nota' : 'recentes';
  const dir = orderBy === 'nota' && sp.dir === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(sp.pageSize || '20', 10) || 20));

  // Ajustado ao schema atual:
  // - notas: matricula_id, avaliacao_id, valor
  // - joins manuais com matriculas/avaliacoes/disciplinas
  let total = 0;
  let notas: Array<{
    id: string;
    nota: number | null;
    isento: boolean;
    avaliacao: { id: string; nome: string; nota_max: number } | null;
    turma_id: string | null;
    aluno?: string | null;
    turma?: string | null;
    disciplina?: string | null;
  }> = [];

  let loadError = false;

  // Contagem total
  {
    const countQuery = s
      .from('notas')
      .select('id', { count: 'exact', head: true })
      .eq('escola_id', escolaId);
    const { count, error } = await countQuery;
    loadError = Boolean(error);
    total = count || 0;
  }

  // Busca dados paginados
  {
    let dataQuery = s
      .from('notas')
      .select('id, valor, is_isento, matricula_id, avaliacao_id')
      .eq('escola_id', escolaId)
      .range((page - 1) * pageSize, page * pageSize - 1);
    if (orderBy === 'nota') dataQuery = dataQuery.order('valor', { ascending: dir === 'asc' });
    else dataQuery = dataQuery.order('created_at', { ascending: dir === 'asc' });

    const { data, error } = await dataQuery.order('id');
    loadError ||= Boolean(error);
    const rows = (data || []) as Array<{
      id: string;
      valor: number | null;
      matricula_id: string | null;
      avaliacao_id: string | null;
      is_isento: boolean | null;
    }>;

    // Coleta IDs para join manual
    const matriculaIds = Array.from(new Set(rows.map(r => r.matricula_id).filter(Boolean))) as string[];
    const avaliacaoIds = Array.from(new Set(rows.map(r => r.avaliacao_id).filter(Boolean))) as string[];

    // Dicionários auxiliares
    const alunoNomeById = new Map<string, string | null>();
    const turmaNomeById = new Map<string, string | null>();

    const matriculaById = new Map<string, { aluno_id: string | null; turma_id: string | null }>();
    if (matriculaIds.length > 0) {
      const { data: matriculas } = await s
        .from('matriculas')
        .select('id, aluno_id, turma_id')
        .in('id', matriculaIds);
      for (const m of (matriculas || []) as Array<{ id: string; aluno_id: string | null; turma_id: string | null }>) {
        matriculaById.set(m.id, { aluno_id: m.aluno_id, turma_id: m.turma_id });
      }
    }

    const alunoIds = Array.from(new Set(Array.from(matriculaById.values()).map(r => r.aluno_id).filter(Boolean))) as string[];
    const turmaIds = Array.from(new Set(Array.from(matriculaById.values()).map(r => r.turma_id).filter(Boolean))) as string[];

    if (alunoIds.length > 0) {
      const { data: alunos } = await s.from('alunos').select('id, nome').in('id', alunoIds);
      for (const a of (alunos || []) as Array<{ id: string; nome: string }>) {
        alunoNomeById.set(a.id, a.nome ?? null);
      }
    }
    if (turmaIds.length > 0) {
      const { data: turmas } = await s.from('turmas').select('id, nome').in('id', turmaIds);
      for (const t of (turmas || []) as Array<{ id: string; nome: string }>) {
        turmaNomeById.set(t.id, t.nome ?? null);
      }
    }

    type Avaliacao = { id: string; nome: string; nota_max: number; turma_disciplina_id: string | null };
    const avaliacaoById = new Map<string, Avaliacao>();
    if (avaliacaoIds.length > 0) {
      const { data: avaliacoes } = await s
        .from('avaliacoes')
        .select('id, nome, nota_max, turma_disciplina_id')
        .eq('escola_id', escolaId)
        .in('id', avaliacaoIds);
      for (const av of (avaliacoes || []) as Avaliacao[]) {
        avaliacaoById.set(av.id, av);
      }
    }

    const turmaDiscIds = Array.from(new Set(Array.from(avaliacaoById.values(), av => av.turma_disciplina_id).filter(Boolean))) as string[];
    const turmaDisciplinaById = new Map<string, string | null>();
    const disciplinaById = new Map<string, { nome: string; sigla: string | null }>();
    if (turmaDiscIds.length > 0) {
      const { data: turmaDisciplinas } = await s
        .from('turma_disciplinas')
        .select('id, curso_matriz_id')
        .in('id', turmaDiscIds);
      
      const cursoMatrizIds = Array.from(new Set((turmaDisciplinas || []).map((td: any) => td.curso_matriz_id).filter(Boolean))) as string[];
      const cursoMatrizMap = new Map<string, string | null>();

      if (cursoMatrizIds.length > 0) {
        const { data: cursoMatrizes } = await s
          .from('curso_matriz')
          .select('id, disciplina_id')
          .in('id', cursoMatrizIds);
        for (const cm of (cursoMatrizes || []) as Array<{ id: string; disciplina_id: string | null }>) {
          cursoMatrizMap.set(cm.id, cm.disciplina_id);
        }
      }

      for (const td of (turmaDisciplinas || []) as Array<{ id: string; curso_matriz_id: string | null }>) {
        if (td.curso_matriz_id) {
          const disciplinaId = cursoMatrizMap.get(td.curso_matriz_id) || null;
          turmaDisciplinaById.set(td.id, disciplinaId);
        }
      }

      const disciplinaIds = Array.from(new Set(Array.from(turmaDisciplinaById.values()).filter(Boolean))) as string[];
      if (disciplinaIds.length > 0) {
        const { data: disciplinas } = await s
          .from('disciplinas_catalogo')
          .select('id, nome, sigla')
          .in('id', disciplinaIds);
        for (const d of (disciplinas || []) as Array<{ id: string; nome: string; sigla: string | null }>) {
          disciplinaById.set(d.id, { nome: d.nome, sigla: d.sigla });
        }
      }
    }
    const disciplinaLabelByTurmaDiscId = new Map<string, string>();
    for (const [turmaDiscId, disciplinaId] of turmaDisciplinaById.entries()) {
      if (!disciplinaId) continue;
      const disciplina = disciplinaById.get(disciplinaId);
      if (disciplina) disciplinaLabelByTurmaDiscId.set(turmaDiscId, disciplina.sigla || disciplina.nome);
    }

    notas = rows.map((row) => {
      const matricula = row.matricula_id ? matriculaById.get(row.matricula_id) : null;
      const alunoId = matricula?.aluno_id ?? null;
      const turmaId = matricula?.turma_id ?? null;
      const alunoNome = alunoId ? alunoNomeById.get(alunoId) ?? null : null;
      const turmaNome = turmaId ? turmaNomeById.get(turmaId) ?? null : null;

      const avaliacao = row.avaliacao_id ? avaliacaoById.get(row.avaliacao_id) ?? null : null;
      const turmaDiscId = avaliacao?.turma_disciplina_id;
      const disciplinaNome = turmaDiscId ? disciplinaLabelByTurmaDiscId.get(turmaDiscId) ?? null : null;

      return {
        id: row.id,
        nota: row.valor ?? null,
        isento: row.is_isento === true,
        avaliacao,
        turma_id: turmaId,
        aluno: alunoNome,
        turma: turmaNome,
        disciplina: disciplinaNome,
      }
    });
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pageHref = (next: number) => {
    const query = new URLSearchParams({ orderBy, dir, page: String(next), pageSize: String(pageSize) });
    return buildPortalHref(idParam, `/admin/notas?${query}`);
  };
  const actionClass = "inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <section className={`${PORTAL_PAGE_INSET} space-y-4`}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Gestão de Notas</h1>
          {!loadError && <p className="mt-1 text-sm text-muted-foreground">{total} {total === 1 ? 'registo' : 'registos'}</p>}
        </div>
        <form method="get" className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Ordenar por
            <select name="orderBy" defaultValue={orderBy} className="min-h-11 rounded-lg border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <option value="recentes">Mais recentes</option>
              <option value="nota">Nota mais alta</option>
            </select>
          </label>
          <button type="submit" className={actionClass}>Aplicar</button>
        </form>
      </header>

      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <p>Não foi possível carregar as notas.</p>
          <Link href={pageHref(page)} className={actionClass}>Tentar novamente</Link>
        </div>
      ) : notas.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">Ainda não há notas nesta página.</p>
      ) : (
        <section aria-label="Notas registadas" className="overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2.5 font-medium sm:px-4">Aluno e avaliação</th>
                <th scope="col" className="w-[6rem] px-3 py-2.5 text-right font-medium sm:w-[8rem] sm:px-4">Nota</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {notas.map((nota) => {
                const assessment = nota.avaliacao;
                const pautaHref = nota.turma_id && assessment
                  ? buildPortalHref(idParam, `/admin/notas?${new URLSearchParams({ turma_id: nota.turma_id, avaliacao_id: assessment.id })}`)
                  : null;
                return (
                  <tr key={nota.id}>
                    <th scope="row" className="break-words px-3 py-3 font-medium text-foreground sm:px-4">
                      <div>{nota.aluno || 'Aluno não identificado'}</div>
                      <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                        {[nota.turma, nota.disciplina].filter(Boolean).join(' · ')}
                      </div>
                      {pautaHref
                        ? <Link href={pautaHref} className="mt-1 inline-block text-xs font-medium text-foreground underline-offset-4 hover:underline focus-visible:underline">{assessment?.nome || 'Ver pauta'}</Link>
                        : assessment?.nome && <p className="mt-1 text-xs font-normal text-muted-foreground">{assessment.nome}</p>}
                    </th>
                    <td className="px-3 py-3 text-right sm:px-4">
                      <span className="whitespace-nowrap font-semibold tabular-nums">{formatActivityPautaMark({ valor: nota.nota, is_isento: nota.isento }, assessment?.nota_max ?? null)}</span>
                      {(nota.isento || nota.nota === null) && <span className="block text-xs text-muted-foreground">{nota.isento ? 'Isento' : 'Por lançar'}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {!loadError && (page > 1 || page < totalPages) && (
        <nav aria-label="Páginas das notas" className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Página {page} de {totalPages}</p>
          <div className="flex flex-wrap gap-2">
            {page > 1 && <Link href={pageHref(page - 1)} className={actionClass}><ArrowLeft className="size-4" aria-hidden="true" /> Anterior</Link>}
            {page < totalPages && <Link href={pageHref(page + 1)} className={actionClass}>Seguinte <ArrowRight className="size-4" aria-hidden="true" /></Link>}
          </div>
        </nav>
      )}
    </section>
  );
}
