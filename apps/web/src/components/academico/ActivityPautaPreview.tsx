import { readPedagogicalGradePage } from "@/lib/academico/pedagogical-grade-read.server";
import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { createSchoolRoleGuard } from '@/lib/authz';
import { PORTAL_PAGE_INSET } from '@/lib/layout/portal-page';
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status';
import { buildPortalHref } from '@/lib/navigation';
import { K12_ADMIN_GESTAO_ROLE_GROUP } from '@/lib/roles';
import { supabaseServer } from '@/lib/supabaseServer';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { resolveRegimeAcademico } from '@/lib/academico/regime-academico';
import { describeActivityPautaGrade, formatActivityPautaMark, parseActivityPautaScope, type ActivityPautaSearch } from '@/lib/academico/activity-pauta-preview';
import { formatTurmaNomeHumano } from '@/utils/formatters';

const pageSize = 50;

type Assessment = {
  id: string;
  nome: string;
  tipo: string;
  trimestre: number;
  nota_max: number;
  turma_disciplina_id: string;
};

type RosterEntry = { id: string; aluno: string };
type Mark = { matricula_id: string; avaliacao_id: string; valor: number | null; is_isento?: boolean | null };

export default async function ActivityPautaPreview({ escolaParam, search, portalBase }: {
  escolaParam: string;
  search: ActivityPautaSearch;
  portalBase: 'admin' | 'operacoes';
}) {
  const supabase = await supabaseServer();
  const guard = await createSchoolRoleGuard(supabase as any);
  if (!guard.user) notFound();

  const escolaId = await resolveEscolaIdForUser(supabase as any, guard.user.id, escolaParam);
  if (!escolaId) notFound();

  const { error: roleError } = await guard.requireRoleInSchool({
    escolaId,
    roles: [...K12_ADMIN_GESTAO_ROLE_GROUP, 'diretor'],
    productContext: 'k12',
  });
  if (roleError && !await hasPedagogicalCapability(supabase, escolaId, "grades.read")) notFound();

  const back = buildPortalHref(escolaParam, `/${portalBase}/dashboard`);
  const heading = (title: string, subtitle?: string) => (
    <div className="space-y-3">
      <Link href={back} className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="size-4" aria-hidden="true" /> Voltar ao painel
      </Link>
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
    </div>
  );
  const unavailable = (message: string) => (
    <section className={`${PORTAL_PAGE_INSET} space-y-5`}>
      {heading('Pauta')}
      <p role="status" className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">{message}</p>
    </section>
  );

  const scope = parseActivityPautaScope(search);
  if (!scope) return unavailable('Não foi possível identificar a pauta desta actividade.');
  const { turmaId, avaliacaoId, trimestre, page } = scope;
  const offset = (page - 1) * pageSize;
  const { data: turma, error: turmaError } = await supabase
    .from('turmas').select('id,nome,turno,session_id,ano_letivo,turma_codigo,turma_code,curso:cursos!turmas_curso_id_fkey(nome),classe:classes!turmas_classe_id_fkey(nome)')
    .eq('escola_id', escolaId).eq('id', turmaId).maybeSingle();
  if (turmaError) return unavailable('Não foi possível carregar a pauta agora.');
  if (!turma) return unavailable('A turma da actividade não está disponível.');

  const { data: assignments, error: assignmentsError } = await supabase
    .from('turma_disciplinas').select('id,curso_matriz_id')
    .eq('escola_id', escolaId).eq('turma_id', turmaId);
  if (assignmentsError) return unavailable('Não foi possível carregar as disciplinas da turma.');
  if (!assignments?.length) return unavailable('Esta turma não tem avaliações disponíveis.');

  let assessmentQuery = supabase.from('avaliacoes')
    .select('id,nome,tipo,trimestre,nota_max,turma_disciplina_id')
    .eq('escola_id', escolaId).in('turma_disciplina_id', assignments.map(item => item.id));
  if (turma.ano_letivo) assessmentQuery = assessmentQuery.eq('ano_letivo', turma.ano_letivo);
  if (avaliacaoId) assessmentQuery = assessmentQuery.eq('id', avaliacaoId);
  if (trimestre !== undefined) assessmentQuery = assessmentQuery.eq('trimestre', trimestre);
  const { data: assessments, error: assessmentsError } = await assessmentQuery
    .order('trimestre').order('nome').order('id');
  if (assessmentsError) return unavailable('Não foi possível carregar as avaliações da turma.');
  if (!assessments?.length) {
    return unavailable(avaliacaoId ? 'A avaliação da actividade não está disponível nesta turma.' : 'Ainda não há avaliações nesta pauta.');
  }
  const byAssessment = new Map(assessments.map((assessment: Assessment) => [assessment.id, assessment]));
  const selected = avaliacaoId ? assessments[0] : null;

  const matrixIds = [...new Set(assessments.flatMap(assessment => {
    const assignment = assignments.find(item => item.id === assessment.turma_disciplina_id);
    return assignment ? [assignment.curso_matriz_id] : [];
  }))];
  const [regime, matrixResult] = await Promise.all([
    resolveRegimeAcademico(supabase as any, turmaId).catch(() => null),
    supabase.from('curso_matriz').select('id,disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome)')
      .eq('escola_id', escolaId).in('id', matrixIds),
  ]);
  const namesByMatriz = new Map((matrixResult.data ?? []).map(row => [row.id, row.disciplinas_catalogo?.nome]));
  const disciplines = new Map(assignments.map(row => [row.id, namesByMatriz.get(row.curso_matriz_id)]));
  const turmaName = formatTurmaNomeHumano({
    ...turma, turma_codigo: turma.turma_codigo ?? turma.turma_code,
    curso_nome: turma.curso?.nome, classe_nome: turma.classe?.nome,
  });
  const subject = selected ? disciplines.get(selected.turma_disciplina_id) : null;
  const term = selected?.trimestre ?? trimestre;
  const context = [
    turmaName,
    subject,
    term ? `${term}.º trimestre` : null,
    turma.ano_letivo ? `${turma.ano_letivo}/${turma.ano_letivo + 1}` : null,
  ].filter(Boolean).join(' · ');

  let tableRows: Array<{ key: string; aluno: string; assessment: Assessment; grade: Mark }> = [];
  let hasNext = false;

  if (roleError) {
    const scoped=await readPedagogicalGradePage(supabase,escolaId,"activity",{
      turma:turmaId,assessment:avaliacaoId,term:trimestre,offset,limit:pageSize,
    }).catch(()=>null);
    if(!scoped)return unavailable('Não foi possível carregar a pauta pedagógica.');
    hasNext=scoped.hasMore;
    tableRows=scoped.items.flatMap(row=>{
      const assessment=byAssessment.get(row.avaliacao_id);
      return assessment?[{key:row.key,aluno:row.aluno??'Aluno sem nome',assessment,grade:{matricula_id:row.matricula_id,avaliacao_id:row.avaliacao_id,valor:row.valor,is_isento:row.is_isento}}]:[];
    });
  } else if (selected) {
    // Show currently assigned learners with no mark and retain recorded marks
    // for learners that left the class, when school policy still permits reading them.
    let rosterQuery = supabase.from('matriculas')
      .select('id,alunos!inner(nome,escola_id)')
      .eq('escola_id', escolaId).eq('turma_id', turmaId).eq('alunos.escola_id', escolaId);
    if (turma.session_id) rosterQuery = rosterQuery.eq('session_id', turma.session_id);
    const { data: rosterData, error: rosterError } = await rosterQuery
      .in('status', [...ACTIVE_MATRICULA_STATUSES, 'concluido', 'reprovado', 'encerrada', 'transferido'])
      .order('numero_chamada', { ascending: true, nullsFirst: false }).order('id')
      .range(offset, offset + pageSize);
    if (rosterError) return unavailable('Não foi possível carregar os alunos desta pauta.');
    const roster: RosterEntry[] = (rosterData ?? []).map(row => ({
      id: row.id, aluno: row.alunos?.nome ?? 'Aluno sem nome',
    }));
    hasNext = roster.length > pageSize;
    const visible = roster.slice(0, pageSize);
    const notes = visible.length ? await supabase.from('notas').select('matricula_id,avaliacao_id,valor,is_isento')
      .eq('escola_id', escolaId).eq('avaliacao_id', selected.id).in('matricula_id', visible.map(row => row.id))
      : { data: [], error: null };
    if (notes.error) return unavailable('Não foi possível carregar as notas desta avaliação.');
    const byMatricula = new Map<string, Mark>();
    for (const row of notes.data ?? []) byMatricula.set(row.matricula_id, row);
    tableRows = visible.map(row => ({
      key: row.id, aluno: row.aluno, assessment: selected,
      grade: byMatricula.get(row.id) ?? { matricula_id: row.id, avaliacao_id: selected.id, valor: null },
    }));
  } else {
    // An older activity may have no assessment id. Keep the read fenced to
    // this class (and term if supplied), and show only recorded marks.
    let notesQuery = supabase.from('notas')
      .select('id,matricula_id,avaliacao_id,valor,is_isento,matriculas!inner(escola_id,turma_id,session_id,alunos!inner(nome,escola_id))')
      .eq('escola_id', escolaId).eq('matriculas.escola_id', escolaId).eq('matriculas.turma_id', turmaId)
      .eq('matriculas.alunos.escola_id', escolaId).in('avaliacao_id', Array.from(byAssessment.keys()));
    if (turma.session_id) notesQuery = notesQuery.eq('matriculas.session_id', turma.session_id);
    const { data: notes, error } = await notesQuery.order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize);
    if (error) return unavailable('Não foi possível carregar as notas desta turma.');
    hasNext = (notes?.length ?? 0) > pageSize;
    tableRows = (notes ?? []).slice(0, pageSize).flatMap(row => {
      const assessment = byAssessment.get(row.avaliacao_id);
      return assessment ? [{ key: row.id, aluno: row.matriculas?.alunos?.nome ?? 'Aluno sem nome', assessment, grade: row }] : [];
    });
  }

  function pageHref(next: number) {
    const params = new URLSearchParams({ turma_id: turmaId, pagina: String(next) });
    if (avaliacaoId) params.set('avaliacao_id', avaliacaoId);
    if (trimestre !== undefined) params.set('trimestre', String(trimestre));
    return buildPortalHref(escolaParam, `/${portalBase}/notas?${params}`);
  }

  return (
    <section className={`${PORTAL_PAGE_INSET} space-y-5`}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        {heading(selected ? selected.nome || selected.tipo : 'Pauta da turma', context)}
        {selected && selected.nota_max > 0 && (
          <p className="text-sm text-muted-foreground">Cotação: <span className="font-medium text-foreground">{selected.nota_max} valores</span></p>
        )}
      </header>
      <section aria-label="Notas da pauta" className="overflow-hidden rounded-xl border border-border bg-card">
        {tableRows.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">{page > 1 ? 'Não há notas nesta página.' : selected ? 'Não há alunos nesta pauta.' : 'Ainda não há notas registadas nesta pauta.'}</p>
        ) : (
          <table className="w-full table-fixed text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2.5 font-medium sm:px-4">{selected ? 'Aluno' : 'Aluno e avaliação'}</th>
                <th scope="col" className="w-[8rem] px-3 py-2.5 text-right font-medium sm:w-[10rem] sm:px-4">Nota</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tableRows.map(({ key, aluno, assessment, grade }) => {
                const status = describeActivityPautaGrade(grade, assessment.nota_max, regime?.escala ?? null);
                const mark = formatActivityPautaMark(grade, assessment.nota_max);
                return (
                  <tr key={key}>
                    <th scope="row" className="break-words px-3 py-3 font-medium text-foreground sm:px-4">
                      {aluno}
                      {!selected && (
                        <div className="mt-1 space-y-0.5 text-xs font-normal text-muted-foreground">
                          <p>{assessment.nome || assessment.tipo}</p>
                          <p>{[disciplines.get(assessment.turma_disciplina_id), assessment.trimestre ? `${assessment.trimestre}.º trimestre` : null].filter(Boolean).join(' · ')}</p>
                        </div>
                      )}
                    </th>
                    <td className="px-3 py-3 text-right sm:px-4">
                      {mark !== '—' && <span className={`whitespace-nowrap font-semibold tabular-nums ${status.tone}`}>{mark}</span>}
                      <span className="block text-xs text-muted-foreground">{status.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {(page > 1 || hasNext) && (
        <nav aria-label="Páginas da pauta" className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Página {page}</span>
          <div className="flex gap-3">
            {page > 1 && <Link href={pageHref(page - 1)} className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-foreground hover:underline"><ArrowLeft className="size-4" aria-hidden="true" /> Anterior</Link>}
            {hasNext && <Link href={pageHref(page + 1)} className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-foreground hover:underline">Seguinte <ArrowRight className="size-4" aria-hidden="true" /></Link>}
          </div>
        </nav>
      )}
    </section>
  );
}
