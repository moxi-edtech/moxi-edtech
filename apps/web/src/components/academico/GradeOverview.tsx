import { formatActivityPautaMark } from "@/lib/academico/activity-pauta-preview";
import { gradeLaunchProgress, gradeNamePattern, gradeOverviewParams, legacyTeacherOfferingIds, parseGradeOverview, type GradeOverviewSearch } from "@/lib/academico/grade-overview";
import { curricularSelectionEnabled } from "@/lib/academico/matricula-curricular";
import { createSchoolRoleGuard } from "@/lib/authz";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { K12_ADMIN_GESTAO_ROLE_GROUP } from "@/lib/roles";
import { formatTurmaDisplayName } from "@/utils/formatters";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { buildPortalHref } from "@/lib/navigation";
import Link from "next/link";
import { notFound } from "next/navigation";

type DB = Awaited<ReturnType<typeof supabaseServer>>;
type Progress = ReturnType<typeof gradeLaunchProgress>;
type Assessment = { id: string; nome: string; tipo: string; trimestre: number; nota_max: number; turma_disciplina_id: string; disciplinaNome: string | null; obrigatoria: boolean };
const rosterBatch = 200;
const filterBatch = 500;

async function loadOptions<T>(fetchPage: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let start = 0; ; start += filterBatch) {
    const { data, error } = await fetchPage(start, start + filterBatch - 1);
    if (error || !data) return { data: null, error: true };
    rows.push(...data);
    if (data.length < filterBatch) return { data: rows, error: false };
  }
}

async function loadTeacherLegacyOfferings(db: DB, escola: string, professor: string, turma?: string, disciplina?: string) {
  const links = await loadOptions((start, end) => {
    let query = db.from('turma_disciplinas_professores').select('turma_id,disciplina_id')
      .eq('escola_id', escola).eq('professor_id', professor);
    if (turma) query = query.eq('turma_id', turma);
    if (disciplina) query = query.eq('disciplina_id', disciplina);
    return query.order('id').range(start, end);
  });
  if (links.error || !links.data) return null;
  if (!links.data.length) return [];
  const classes = [...new Set(links.data.map(row => row.turma_id))];
  const ids: string[] = [];
  for (let offset = 0; offset < classes.length; offset += 50) {
    const offerings = await loadOptions((start, end) => db.from('turma_disciplinas')
      .select('id,turma_id,curso_matriz!inner(escola_id,disciplina_id)')
      .eq('escola_id', escola).eq('curso_matriz.escola_id', escola)
      .is('professor_id', null).in('turma_id', classes.slice(offset, offset + 50))
      .order('id').range(start, end));
    if (offerings.error || !offerings.data) return null;
    ids.push(...legacyTeacherOfferingIds(links.data, offerings.data.map(row => ({
      id: row.id, turma_id: row.turma_id, disciplina_id: row.curso_matriz?.disciplina_id,
    }))));
  }
  return ids;
}

async function loadProgress(db: DB, escola: string, turma: { id: string; session_id: string | null }, assessment: Assessment): Promise<Progress | null> {
  // The optional-subject roster RPC is restricted to the assigned teacher.
  // Do not count classmates with a potentially different curriculum as pending.
  if (!turma.session_id || (!assessment.obrigatoria && curricularSelectionEnabled())) return null;
  const year = await db.from('anos_letivos').select('ativo').eq('escola_id', escola).eq('id', turma.session_id).maybeSingle();
  if (year.error || !year.data) return null;
  const progress: Progress = { recorded: 0, exempt: 0, pending: 0 };
  for (let offset = 0; ; offset += rosterBatch) {
    let roster = db.from('matriculas')
      .select('id,alunos!inner(escola_id),notas(valor,is_isento)')
      .eq('escola_id', escola).eq('alunos.escola_id', escola)
      .eq('turma_id', turma.id).eq('session_id', turma.session_id)
      .eq('notas.escola_id', escola).eq('notas.avaliacao_id', assessment.id);
    roster = year.data.ativo ? roster.eq('ativo', true) : roster.in('status', [
      ...ACTIVE_MATRICULA_STATUSES, 'concluido', 'reprovado', 'encerrada', 'transferido',
    ]);
    const { data, error } = await roster.order('id').range(offset, offset + rosterBatch - 1);
    if (error || !data) return null;
    const counts = gradeLaunchProgress(data);
    progress.recorded += counts.recorded;
    progress.exempt += counts.exempt;
    progress.pending += counts.pending;
    if (data.length < rosterBatch) return progress;
  }
}

function Filter({ label, name, value, children }: {
  label: string; name: string; value?: string | number; children: React.ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <select name={name} defaultValue={value ?? ''} className={fieldClass}>{children}</select>
    </label>
  );
}

const fieldClass = "min-h-11 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const actionClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default async function GradeOverview({ escolaParam: idParam, search, portalBase }: {
  escolaParam: string; search: GradeOverviewSearch; portalBase: 'admin' | 'operacoes';
}) {
  const db = await supabaseServer();
  const guard = await createSchoolRoleGuard(db);
  if (!guard.user) notFound();
  const escola = await resolveEscolaIdForUser(db, guard.user.id, idParam);
  if (!escola) notFound();
  const { error: roleError } = await guard.requireRoleInSchool({
    escolaId: escola,
    roles: portalBase === 'admin'
      ? [...K12_ADMIN_GESTAO_ROLE_GROUP, 'diretor', 'admin_secretaria']
      : [...K12_ADMIN_GESTAO_ROLE_GROUP, 'diretor'],
    productContext: 'k12',
  });
  if (roleError) notFound();

  const filters = parseGradeOverview(search);
  const { q, turma, disciplina, professor, periodo, avaliacao, orderBy, dir, page, pageSize } = filters;
  const base = buildPortalHref(idParam, `/${portalBase}/notas`);
  const pageHref = (next: number) => {
    const params = gradeOverviewParams(filters, next);
    return params.size ? `${base}?${params}` : base;
  };

  const [turmas, disciplines, teachers] = await Promise.all([
    loadOptions((start, end) => db.from('turmas').select('id,nome,turno,ano_letivo,session_id')
      .eq('escola_id', escola).order('ano_letivo', { ascending: false }).order('nome').order('id').range(start, end)),
    loadOptions((start, end) => db.from('disciplinas_catalogo').select('id,nome,curso_matriz!curso_matriz_disciplina_id_fkey!inner(escola_id)')
      .eq('escola_id', escola).eq('curso_matriz.escola_id', escola).order('nome').order('id')
      .limit(1, { referencedTable: 'curso_matriz' }).range(start, end)),
    loadOptions((start, end) => db.from('professores').select('id,apelido,profiles!professores_profile_id_fkey(nome)')
      .eq('escola_id', escola).order('id').range(start, end)),
  ]);
  // Keep old-year cohorts selectable and distinguish identical names from different years.
  const selectedTurma = turmas.data?.find(item => item.id === turma);
  const teachersById = new Map((teachers.data ?? []).flatMap(row => {
    const nome = row.profiles?.nome?.trim() || row.apelido?.trim();
    return nome ? [[row.id, nome] as const] : [];
  }));
  const teacherOptions = [...teachersById].sort((a, b) => a[1].localeCompare(b[1], 'pt'));
  const invalidScope = (!turmas.error && !!turma && !selectedTurma)
    || (!disciplines.error && !!disciplina && !disciplines.data?.some(item => item.id === disciplina))
    || (!teachers.error && !!professor && !teachersById.has(professor));

  const legacyOfferings = professor && !invalidScope && !teachers.error
    ? await loadTeacherLegacyOfferings(db, escola, professor, turma, disciplina)
    : [];
  const teacherFilterError = !!professor && (teachers.error || legacyOfferings === null);
  // The current offering owner wins. Legacy class+subject assignments only fill
  // offerings with no primary owner; never ascribe a note to an unknown author.
  const legacyIds = legacyOfferings ?? [];

  let assessments: Assessment[] = [];
  let assessmentError = false;
  if (selectedTurma && !invalidScope && !teacherFilterError) {
    let query = db.from('avaliacoes').select('id,nome,tipo,trimestre,nota_max,turma_disciplina_id,turma_disciplinas!inner(id,professor_id,escola_id,turma_id,curso_matriz!inner(escola_id,disciplina_id,obrigatoria,disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome)))')
      .eq('escola_id', escola).eq('turma_disciplinas.escola_id', escola)
      .eq('turma_disciplinas.turma_id', selectedTurma.id)
      .eq('turma_disciplinas.curso_matriz.escola_id', escola);
    if (selectedTurma.ano_letivo) query = query.eq('ano_letivo', selectedTurma.ano_letivo);
    if (disciplina) query = query.eq('turma_disciplinas.curso_matriz.disciplina_id', disciplina);
    if (periodo) query = query.eq('trimestre', periodo);
    if (professor) query = legacyIds.length
      ? query.or(`professor_id.eq.${professor},and(professor_id.is.null,id.in.(${legacyIds.join(',')}))`, { referencedTable: 'turma_disciplinas' })
      : query.eq('turma_disciplinas.professor_id', professor);
    const ordered = query.order('trimestre').order('nome').order('id');
    const result = await loadOptions((start, end) => ordered.range(start, end));
    assessmentError = Boolean(result.error);
    assessments = (result.data ?? []).map(item => ({
      ...item,
      disciplinaNome: item.turma_disciplinas.curso_matriz?.disciplinas_catalogo?.nome ?? null,
      obrigatoria: item.turma_disciplinas.curso_matriz?.obrigatoria !== false,
    }));
  }
  const selected = assessments.find(item => item.id === avaliacao);
  const unavailableAssessment = !!avaliacao && !selected && !assessmentError;

  let notes = db.from('notas').select(`
    id,valor,is_isento,
    matriculas!inner(escola_id,turma_id,alunos!inner(nome,escola_id),turmas!inner(id,nome,turno,escola_id)),
    avaliacoes!inner(id,nome,tipo,nota_max,escola_id,trimestre,
      turma_disciplinas!inner(id,professor_id,escola_id,turma_id,
        curso_matriz!inner(escola_id,disciplina_id,disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome))))
  `)
    .eq('escola_id', escola).eq('matriculas.escola_id', escola)
    .eq('matriculas.alunos.escola_id', escola).eq('matriculas.turmas.escola_id', escola)
    .eq('avaliacoes.escola_id', escola).eq('avaliacoes.turma_disciplinas.escola_id', escola)
    .eq('avaliacoes.turma_disciplinas.curso_matriz.escola_id', escola);
  if (q) notes = notes.ilike('matriculas.alunos.nome', gradeNamePattern(q));
  if (turma) {
    notes = notes.eq('matriculas.turma_id', turma).eq('avaliacoes.turma_disciplinas.turma_id', turma);
    if (selectedTurma?.ano_letivo) notes = notes.eq('avaliacoes.ano_letivo', selectedTurma.ano_letivo);
  }
  if (disciplina) notes = notes.eq('avaliacoes.turma_disciplinas.curso_matriz.disciplina_id', disciplina);
  if (periodo) notes = notes.eq('avaliacoes.trimestre', periodo);
  if (professor) notes = legacyIds.length
    ? notes.or(`professor_id.eq.${professor},and(professor_id.is.null,id.in.(${legacyIds.join(',')}))`, { referencedTable: 'avaliacoes.turma_disciplinas' })
    : notes.eq('avaliacoes.turma_disciplinas.professor_id', professor);
  if (selected) notes = notes.eq('avaliacao_id', selected.id);

  const [noteResult, progress] = await Promise.all([
    invalidScope || unavailableAssessment || (avaliacao && assessmentError) || teacherFilterError ? { data: null, error: null } :
      notes.order(orderBy === 'nota' ? 'valor' : 'created_at', { ascending: dir === 'asc', nullsFirst: false })
        .order('id').range((page - 1) * pageSize, page * pageSize),
    selected && selectedTurma ? loadProgress(db, escola, selectedTurma, selected).catch(() => null) : null,
  ]);
  const loadError = Boolean(noteResult.error || turmas.error || disciplines.error || assessmentError || teacherFilterError);
  const hasNext = (noteResult.data?.length ?? 0) > pageSize;
  const notas = (noteResult.data ?? []).slice(0, pageSize).map(row => ({
    id: row.id,
    nota: row.valor,
    isento: row.is_isento === true,
    turma_id: row.matriculas?.turmas?.id,
    turma: row.matriculas?.turmas ? formatTurmaDisplayName(row.matriculas.turmas) : null,
    aluno: row.matriculas?.alunos?.nome,
    professor: row.avaliacoes?.turma_disciplinas?.professor_id ? teachersById.get(row.avaliacoes.turma_disciplinas.professor_id) : professor ? teachersById.get(professor) : undefined,
    avaliacao: row.avaliacoes,
    disciplina: row.avaliacoes?.turma_disciplinas?.curso_matriz?.disciplinas_catalogo?.nome,
  }));
  const hasFilters = Boolean(q || turma || disciplina || professor || periodo || avaliacao);
  const assessmentFormFilters = gradeOverviewParams({ ...filters, avaliacao: undefined });
  const progressUnavailable = selected && !selected.obrigatoria && curricularSelectionEnabled();

  return (
    <section className={`${PORTAL_PAGE_INSET} space-y-4`}>
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Gestão de Notas</h1>
      <form method="get" action={base} className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-6">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">
          Aluno
          <input name="q" type="search" placeholder="Pesquisar por nome" defaultValue={q} maxLength={100} className={fieldClass} />
        </label>
        <Filter label="Turma" name="turma" value={turma}>
          <option value="">Todas</option>
          {(turmas.data ?? []).map(item => <option key={item.id} value={item.id}>{formatTurmaDisplayName(item)}{item.ano_letivo ? ` · ${item.ano_letivo}/${item.ano_letivo + 1}` : ''}</option>)}
        </Filter>
        <Filter label="Disciplina" name="disciplina" value={disciplina}>
          <option value="">Todas</option>
          {(disciplines.data ?? []).map(item => <option key={item.id} value={item.id}>{item.nome}</option>)}
        </Filter>
        <Filter label="Professor da disciplina" name="professor" value={professor}>
          <option value="">Todos</option>
          {teacherOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Filter>
        <Filter label="Trimestre" name="periodo" value={periodo}>
          <option value="">Todos</option>
          {[1,2,3].map(item => <option key={item} value={item}>{item}.º trimestre</option>)}
        </Filter>
        <Filter label="Ordenar por" name="orderBy" value={orderBy}>
          <option value="recentes">Mais recentes</option>
          <option value="nota">Nota mais alta</option>
        </Filter>
        <div className="flex flex-wrap items-end gap-2">
          <button type="submit" className={actionClass}>Aplicar filtros</button>
          {hasFilters && <Link href={base} className={actionClass}>Limpar</Link>}
        </div>
        {teachers.error && <p className="text-xs text-muted-foreground sm:col-span-2">O filtro por professor não está disponível agora.</p>}
      </form>

      {selectedTurma && assessments.length > 0 && (
        <section aria-label="Progresso dos lançamentos" className="space-y-3 rounded-xl border border-border bg-card p-4">
          <form method="get" action={base} className="flex flex-wrap items-end gap-2">
            {Array.from(assessmentFormFilters.entries(), ([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            <Filter label="Avaliação" name="avaliacao" value={selected?.id}>
              <option value="">Todas</option>
              {assessments.map(item => <option key={item.id} value={item.id}>{[item.nome || item.tipo, item.disciplinaNome, `${item.trimestre}.º trimestre`].filter(Boolean).join(' · ')}</option>)}
            </Filter>
            <button type="submit" className={actionClass}>Ver progresso</button>
          </form>
          {selected && (progress ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              <span className="text-muted-foreground">Progresso da turma</span>
              <span><strong>{progress.recorded}</strong> lançadas</span>
              <span><strong>{progress.pending}</strong> por lançar</span>
              {progress.exempt > 0 && <span><strong>{progress.exempt}</strong> isentos</span>}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" role="status">
              <p>{progressUnavailable ? 'O progresso por aluno não está disponível para esta disciplina opcional.' : 'Não foi possível carregar o progresso desta avaliação.'}</p>
              {!progressUnavailable && <Link href={pageHref(page)} className={actionClass}>Tentar novamente</Link>}
            </div>
          ))}
          {selected && <Link className={actionClass} href={`${base}?${new URLSearchParams({ pauta: 'oficial', turma_id: selectedTurma.id, trimestre: String(selected.trimestre) })}`}>Ver pauta oficial</Link>}
        </section>
      )}

      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <p>Não foi possível carregar a consulta de notas.</p>
          <Link href={pageHref(page)} className={actionClass}>Tentar novamente</Link>
        </div>
      ) : invalidScope || unavailableAssessment ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">Um dos filtros seleccionados já não está disponível. Ajusta os filtros.</p>
      ) : notas.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">{hasFilters ? 'Nenhuma nota corresponde aos filtros.' : 'Ainda não há notas nesta página.'}</p>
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
                  ? buildPortalHref(idParam, `/${portalBase}/notas?${new URLSearchParams({ turma_id: nota.turma_id, avaliacao_id: assessment.id })}`)
                  : null;
                return (
                  <tr key={nota.id}>
                    <th scope="row" className="break-words px-3 py-3 font-medium text-foreground sm:px-4">
                      <div>{nota.aluno || 'Aluno não identificado'}</div>
                      <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                        {[nota.turma, nota.disciplina, nota.professor].filter(Boolean).join(' · ')}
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
      {!loadError && !invalidScope && !unavailableAssessment && (page > 1 || hasNext) && (
        <nav aria-label="Páginas das notas" className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Página {page}</p>
          <div className="flex flex-wrap gap-2">
            {page > 1 && <Link href={pageHref(page - 1)} className={actionClass}><ArrowLeft className="size-4" aria-hidden="true" /> Anterior</Link>}
            {hasNext && <Link href={pageHref(page + 1)} className={actionClass}>Seguinte <ArrowRight className="size-4" aria-hidden="true" /></Link>}
          </div>
        </nav>
      )}
    </section>
  );
}
