import { schoolDocumentUrl } from "@/lib/documentos/revocable-school-document";
import { notFound } from 'next/navigation';
import { PORTAL_PAGE_INSET } from '@/lib/layout/portal-page';
import { buildPortalHref } from '@/lib/navigation';
import { createSchoolRoleGuard } from '@/lib/authz';
import { K12_ADMIN_GESTAO_ROLE_GROUP } from '@/lib/roles';
import { supabaseServer } from '@/lib/supabaseServer';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { formatTurmaNomeHumano } from '@/utils/formatters';
import { officialPautaState, parseOfficialPautaScope, type OfficialPautaSearch } from '@/lib/academico/official-trimester-pauta';

const action = 'inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default async function OfficialTrimesterPauta({ escolaParam, search, portalBase }: {
  escolaParam: string;
  search: OfficialPautaSearch;
  portalBase: 'admin' | 'operacoes';
}) {
  const db = await supabaseServer();
  const guard = await createSchoolRoleGuard(db);
  if (!guard.user) notFound();
  const escola = await resolveEscolaIdForUser(db, guard.user.id, escolaParam);
  if (!escola) notFound();
  const { error: roleError } = await guard.requireRoleInSchool({
    escolaId: escola, roles: [...K12_ADMIN_GESTAO_ROLE_GROUP, 'diretor'], productContext: 'k12',
  });
  if (roleError) notFound();

  const base = buildPortalHref(escolaParam, `/${portalBase}/notas`);
  function render(message: string, context?: { name: string; turma: string; term?: number | null; year: number | null; pdf?: string }) {
    const params = context ? new URLSearchParams({ turma: context.turma }) : null;
    if (params && context?.term) params.set('periodo', String(context.term));
    const back = params ? `${base}?${params}` : base;
    return (
      <section className={`${PORTAL_PAGE_INSET} space-y-4`}>
        {/* Full navigation discards the official view's request state. */}
        <a href={back} className={action}>Voltar à Gestão de Notas</a>
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Pauta oficial do trimestre</h1>
          {context && <p className="mt-1 text-sm text-muted-foreground">{[
            context.name,
            context.term ? `${context.term}.º trimestre` : null,
            context.year ? `${context.year}/${context.year + 1}` : null,
          ].filter(Boolean).join(' · ')}</p>}
        </header>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
          <p role="status" className="text-sm text-muted-foreground">{message}</p>
          {context?.pdf && <a href={context.pdf} target="_blank" rel="noopener noreferrer" className={action}>Abrir PDF</a>}
        </div>
      </section>
    );
  }

  const scope = parseOfficialPautaScope(search);
  if (!scope) return render('Não foi possível identificar a turma e o trimestre desta actividade.');
  const { data: turma, error: turmaError } = await db.from('turmas').select('id,nome,turno,ano_letivo,session_id,turma_codigo,turma_code,curso:cursos!turmas_curso_id_fkey(nome),classe:classes!turmas_classe_id_fkey(nome)')
    .eq('escola_id', escola).eq('id', scope.turmaId).maybeSingle();
  if (turmaError) return render('Não foi possível consultar a turma agora.');
  if (!turma?.session_id) return render('Não foi possível identificar o ano lectivo da turma.');

  const context = { name: formatTurmaNomeHumano({
    ...turma, turma_codigo: turma.turma_codigo ?? turma.turma_code,
    curso_nome: turma.curso?.nome, classe_nome: turma.classe?.nome,
  }), turma: turma.id, year: turma.ano_letivo };
  let term = scope.trimestre;
  if (scope.avaliacaoId) {
    let query = db.from('avaliacoes').select('trimestre,turma_disciplinas!inner(turma_id,escola_id)')
      .eq('id', scope.avaliacaoId).eq('escola_id', escola)
      .eq('turma_disciplinas.escola_id', escola).eq('turma_disciplinas.turma_id', turma.id);
    if (turma.ano_letivo) query = query.eq('ano_letivo', turma.ano_letivo);
    const { data: assessment, error } = await query.maybeSingle();
    if (error) return render('Não foi possível consultar a avaliação agora.', context);
    if (!assessment || ![1, 2, 3].includes(assessment.trimestre) || (term && term !== assessment.trimestre)) {
      return render('A avaliação não corresponde à turma e ao trimestre seleccionados.', context);
    }
    term = assessment.trimestre;
  }

  // Read a previously published class-wide artifact. Do not run the issuing
  // endpoint: its GET may generate, upload or publish a new official document.
  let periods = db.from('periodos_letivos').select('id,numero')
    .eq('escola_id', escola).eq('ano_letivo_id', turma.session_id)
    .eq('tipo', 'TRIMESTRE').is('offering_id', null);
  if (scope.periodId) periods = periods.eq('id', scope.periodId);
  if (term) periods = periods.eq('numero', term);
  const { data: period, error: periodError } = await periods.maybeSingle();
  if (periodError) return render('Não foi possível confirmar o trimestre agora.', { ...context, term });
  if (!period?.numero || ![1, 2, 3].includes(period.numero)) {
    return render('O trimestre não foi encontrado no calendário da turma.', { ...context, term });
  }

  const selected = { ...context, term: period.numero };
  const { data: publication, error: publicationError } = await db.from('pautas_oficiais').select('status,pdf_path')
    .eq('escola_id', escola).eq('turma_id', turma.id)
    .eq('periodo_letivo_id', period.id).eq('tipo', 'trimestral').maybeSingle();
  if (publicationError) return render('Não foi possível consultar a publicação agora.', selected);
  switch (officialPautaState(publication, escola)) {
    case 'unpublished': return render('A pauta oficial deste trimestre ainda não foi publicada.', selected);
    case 'processing': return render('A pauta oficial deste trimestre ainda está em processamento.', selected);
    case 'failed': return render('A publicação da pauta oficial não foi concluída.', selected);
    case 'unavailable': return render('O PDF publicado não está disponível agora.', selected);
  }
  if (!publication?.pdf_path) return render('A pauta oficial deste trimestre ainda não foi publicada.', selected);
  return render('Pauta publicada.', { ...selected, pdf: schoolDocumentUrl('pautas_oficiais_fechadas', publication.pdf_path) });
}
