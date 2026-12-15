import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { authorizeCurriculumOperation } from '@/lib/escola/disciplinas';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { readInstitutionalAuthority } from '@/lib/institutional-access/authority.server';
import { emitirEvento } from '@/lib/eventos/emitirEvento';
import { afterCurriculumPublication } from '@/lib/curriculo/afterPublication';
import { buildSyncTurmasSummary, requiresNoRebuildConfirmation } from '@/lib/academico/curriculo-operacao';
import { buildBaseHorarioAssignments } from '@/lib/horarios/buildBaseHorarioAssignments';
import type { Database } from '~types/supabase';
import { AcademicYearContextError, resolveAcademicYearContext } from '@/lib/academic-year/context';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  cursoId: z.string().uuid(),
  anoLetivoId: z.string().uuid(),
  version: z.number().int().min(1),
  rebuildTurmas: z.boolean().optional().default(true),
  confirmNoRebuildWithExistingTurmas: z.boolean().optional().default(false),
  autoGenerateTurmas: z.boolean().optional().default(false),
  capacidadeMaxima: z.number().int().min(1).max(80).optional(),
  syncMode: z.enum(['additive', 'reconcile']).optional().default('additive'),
  confirmReconcileSync: z.boolean().optional().default(false),
  classeId: z.string().uuid().optional().nullable(),
  bulk: z.boolean().optional().default(false),
  previewOnly: z.boolean().optional().default(false),
});

const pendenciaMessages: Record<string, string> = {
  carga_horaria_semanal: "A carga horária semanal está faltando na disciplina",
  classificacao: "A classificação (core/complementar) está faltando na disciplina",
  periodos_ativos: "Os períodos ativos (1º/2º/3º) estão faltando na disciplina",
  entra_no_horario: "O campo 'entra no horário' está faltando na disciplina",
  avaliacao_mode: "O modo de avaliação está faltando na disciplina",
  avaliacao_modelo_id: "Selecione um modelo de avaliação personalizado para a disciplina",
  avaliacao_disciplina_id: "Selecione a disciplina base para herdar avaliação",
  avaliacao_pesos: "Os pesos do modelo de avaliação não somam 100%",
};

const buildPendenciasMessage = (args: {
  pendencias: Array<{
    disciplina_id?: string | null;
    classe_id?: string | null;
    curso_matriz_id?: string | null;
    disciplina_nome?: string | null;
    classe_nome?: string | null;
    pendencias?: string[];
  }>;
  disciplinaById: Map<string, string>;
  classeById: Map<string, string>;
  matrizById: Map<string, { disciplinaId?: string | null; classeId?: string | null; disciplinaNome?: string | null; classeNome?: string | null }>;
}) => {
  const { pendencias, disciplinaById, classeById, matrizById } = args;
  const first = pendencias.find((p) => p?.pendencias && p.pendencias.length > 0);
  if (!first) return null;
  const pendenciaKey = first.pendencias?.[0];
  if (!pendenciaKey) return null;
  const base = pendenciaMessages[pendenciaKey] ?? "Metadados obrigatórios estão faltando na disciplina";
  const matriz = first.curso_matriz_id ? matrizById.get(first.curso_matriz_id) : null;
  const disciplinaId = first.disciplina_id ?? matriz?.disciplinaId ?? null;
  const classeId = first.classe_id ?? matriz?.classeId ?? null;
  const disciplina =
    first.disciplina_nome ??
    (disciplinaId
      ? disciplinaById.get(disciplinaId) ?? matriz?.disciplinaNome ?? null
      : matriz?.disciplinaNome ?? null);
  const classe =
    first.classe_nome ??
    (classeId
      ? classeById.get(classeId) ?? matriz?.classeNome ?? null
      : matriz?.classeNome ?? null);
  if (disciplina && classe) {
    return `${base} (${disciplina} · ${classe}). Por favor, adicione para continuar.`;
  }
  if (disciplina) {
    return `${base} (${disciplina}). Por favor, adicione para continuar.`;
  }
  if (classe) {
    return `${base} (na classe ${classe}). Por favor, adicione para continuar.`;
  }
  return `${base}. Por favor, adicione para continuar.`;
};

type SyncMode = 'additive' | 'reconcile';

function normalizeText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isPracticalDiscipline(name: string) {
  const value = normalizeText(name);
  return (
    value.includes('laborat') ||
    value.includes('oficina') ||
    value.includes('pratica') ||
    value.includes('atelier') ||
    value.includes('ateli')
  );
}

function getTurnoIdFromTurma(turno?: string | null) {
  const rawTurno = String(turno || '').toUpperCase();
  if (rawTurno === 'T') return 'tarde';
  if (rawTurno === 'N') return 'noite';
  return 'matinal';
}

function buildDefaultSlots(escolaId: string, turnoId: string) {
  const timeConfigs = turnoId === 'tarde'
    ? [
        { ordem: 1, inicio: '13:00:00', fim: '13:50:00', is_intervalo: false },
        { ordem: 2, inicio: '13:50:00', fim: '14:40:00', is_intervalo: false },
        { ordem: 3, inicio: '14:40:00', fim: '15:30:00', is_intervalo: false },
        { ordem: 4, inicio: '15:30:00', fim: '15:50:00', is_intervalo: true },
        { ordem: 5, inicio: '15:50:00', fim: '16:40:00', is_intervalo: false },
        { ordem: 6, inicio: '16:40:00', fim: '17:30:00', is_intervalo: false },
      ]
    : turnoId === 'noite'
      ? [
          { ordem: 1, inicio: '18:00:00', fim: '18:50:00', is_intervalo: false },
          { ordem: 2, inicio: '18:50:00', fim: '19:40:00', is_intervalo: false },
          { ordem: 3, inicio: '19:40:00', fim: '20:30:00', is_intervalo: false },
          { ordem: 4, inicio: '20:30:00', fim: '20:45:00', is_intervalo: true },
          { ordem: 5, inicio: '20:45:00', fim: '21:35:00', is_intervalo: false },
          { ordem: 6, inicio: '21:35:00', fim: '22:25:00', is_intervalo: false },
        ]
      : [
          { ordem: 1, inicio: '07:30:00', fim: '08:20:00', is_intervalo: false },
          { ordem: 2, inicio: '08:20:00', fim: '09:10:00', is_intervalo: false },
          { ordem: 3, inicio: '09:10:00', fim: '10:00:00', is_intervalo: false },
          { ordem: 4, inicio: '10:00:00', fim: '10:20:00', is_intervalo: true },
          { ordem: 5, inicio: '10:20:00', fim: '11:10:00', is_intervalo: false },
          { ordem: 6, inicio: '11:10:00', fim: '12:00:00', is_intervalo: false },
        ];

  const slots: Array<Record<string, unknown>> = [];
  for (let dia = 1; dia <= 5; dia += 1) {
    for (const cfg of timeConfigs) {
      slots.push({
        escola_id: escolaId,
        turno_id: turnoId,
        dia_semana: dia,
        ordem: cfg.ordem,
        inicio: cfg.inicio,
        fim: cfg.fim,
        is_intervalo: cfg.is_intervalo,
      });
    }
  }
  return slots;
}

async function silentlyPrepareSchedulesForCourse(args: {
  supabase: any;
  escolaId: string;
  cursoId: string;
  anoLetivoId: string;
}) {
  const { supabase, escolaId, cursoId, anoLetivoId } = args;
  const draftTurmas: string[] = [];

  const { data: turmas } = await supabase
    .from('turmas')
    .select('id, nome, turno')
    .eq('escola_id', escolaId)
    .eq('curso_id', cursoId)
    .eq('ano_letivo_id', anoLetivoId);

  for (const turma of turmas || []) {
    const { data: publishedVer } = await supabase
      .from('horario_versoes')
      .select('id')
      .eq('escola_id', escolaId)
      .eq('turma_id', turma.id)
      .eq('status', 'publicada')
      .limit(1)
      .maybeSingle();

    if (publishedVer?.id) continue;

    await supabase.rpc('horario_auto_configurar_cargas', {
      p_escola_id: escolaId,
      p_turma_id: turma.id,
      p_strategy: 'preset_then_default',
      p_overwrite: false,
    });

    const { data: versionId } = await supabase.rpc('ensure_horario_versao', {
      p_escola_id: escolaId,
      p_turma_id: turma.id,
      p_versao_id: undefined,
      p_status: 'draft',
    });
    if (!versionId) continue;

    const { data: subjects } = await supabase
      .from('turma_disciplinas')
      .select('id, curso_matriz_id, professor_id, entra_no_horario, carga_horaria_semanal, curso_matriz:curso_matriz_id(disciplina_id, carga_horaria_semanal, disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome))')
      .eq('escola_id', escolaId)
      .eq('turma_id', turma.id);

    const activeSubjects = (subjects || []).filter((s: any) => s.entra_no_horario !== false);
    if (activeSubjects.length === 0) continue;

    const turnoId = getTurnoIdFromTurma(turma.turno);
    let { data: slots } = await supabase
      .from('horario_slots')
      .select('id, dia_semana, ordem, turno_id, is_intervalo')
      .eq('escola_id', escolaId)
      .eq('turno_id', turnoId)
      .order('dia_semana', { ascending: true })
      .order('ordem', { ascending: true });

    if (!slots || slots.length === 0) {
      const { data: insertedSlots } = await supabase
        .from('horario_slots')
        .insert(buildDefaultSlots(escolaId, turnoId))
        .select('id, dia_semana, ordem, turno_id, is_intervalo');
      slots = insertedSlots || [];
    }

    const activeSlots = (slots || []).filter((slot: any) => slot.is_intervalo === false);
    if (activeSlots.length === 0) continue;

    const itemsToInsert = buildBaseHorarioAssignments(
      activeSubjects
        .map((subject: any) => ({
          disciplinaId: subject.curso_matriz?.disciplina_id ?? null,
          professorId: subject.professor_id ?? null,
          cargaSemanal: Number(subject.carga_horaria_semanal ?? subject.curso_matriz?.carga_horaria_semanal ?? 0),
          requiresDouble: Number(subject.carga_horaria_semanal ?? subject.curso_matriz?.carga_horaria_semanal ?? 0) >= 3,
          isPractical: isPracticalDiscipline(String(subject.curso_matriz?.disciplina?.nome ?? '')),
        }))
        .filter((subject) => Boolean(subject.disciplinaId)),
      activeSlots.map((slot: any) => ({
        id: slot.id,
        day: slot.dia_semana,
        ordem: slot.ordem,
        isIntervalo: Boolean(slot.is_intervalo),
      })),
    ).map((assignment) => ({
      escola_id: escolaId,
      turma_id: turma.id,
      disciplina_id: assignment.disciplinaId,
      professor_id: assignment.professorId,
      slot_id: assignment.slotId,
      versao_id: String(versionId),
    }));

    if (itemsToInsert.length === 0) continue;

    const { error: insertErr } = await supabase.rpc('upsert_quadro_horarios_versao_atomic', {
      p_escola_id: escolaId, p_turma_id: turma.id, p_versao_id: String(versionId),
      p_items: itemsToInsert, p_publish: false,
    });

    if (insertErr) continue;

    draftTurmas.push(String(turma.nome || turma.id));
  }

  return { draftTurmas };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);
    if (!resolvedEscolaId || !(await authorizeCurriculumOperation(supabase as any, resolvedEscolaId, user.id, "manage")).allowed) {
      return NextResponse.json({ ok: false, code: "CURRICULUM_FORBIDDEN", error: "Sem permissão para publicar este currículo." }, { status: 403 });
    }
    const actorAuthority = await readInstitutionalAuthority(supabase as any, resolvedEscolaId, user.id);

    const body = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
    }

    const {
      cursoId,
      anoLetivoId,
      version,
      rebuildTurmas,
      confirmNoRebuildWithExistingTurmas,
      autoGenerateTurmas,
      syncMode,
      confirmReconcileSync,
      classeId,
      bulk,
    } = parsed.data;
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: anoLetivoId,
      requestedEscolaId: resolvedEscolaId,
      operation: 'WRITE',
    });
    if (academicContext.escolaId !== resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'ACADEMIC_YEAR_NOT_FOUND' }, { status: 404 });
    }
    // Preview shares publication authorization and academic-year validation.
    if (parsed.data.previewOnly) {
      const scopeClass = bulk ? null : (classeId ?? null);
      let versionQuery = supabase.from('curso_curriculos')
        .select('id,classe_id,status', {count:'exact'})
        .eq('escola_id',resolvedEscolaId).eq('curso_id',cursoId)
        .eq('ano_letivo_id',anoLetivoId).eq('version',version);
      if(scopeClass) versionQuery=versionQuery.eq('classe_id',scopeClass);
      const {data:versions,error:versionError,count:versionCount}=await versionQuery.limit(200);
      if(versionError || !versions || versionCount===null || versions.length!==versionCount || !versions.length)
        return NextResponse.json({ok:false,error:'Não foi possível confirmar a versão do currículo. Actualize antes de publicar.'},{status:409});
      const classIds=[...new Set(versions.map(v=>v.classe_id).filter((id):id is string=>typeof id==='string'))];
      const exactClasses=scopeClass?[scopeClass]:classIds;
      const scopedVersions=exactClasses.length?versions.filter(v=>v.classe_id!==null):versions;
      if(!scopedVersions.length)return NextResponse.json({ok:false,error:'Não foi possível confirmar o âmbito da publicação.'},{status:409});
      let turmaQuery=supabase.from('turmas').select('id',{count:'exact',head:true})
        .eq('escola_id',resolvedEscolaId).eq('curso_id',cursoId).eq('ano_letivo_id',anoLetivoId);
      if(exactClasses.length)turmaQuery=turmaQuery.in('classe_id',exactClasses);
      const {count:turmaCount,error:turmaError}=await turmaQuery;
      const {count:matrixCount,error:matrixError}=await supabase.from('curso_matriz')
        .select('id',{count:'exact',head:true}).eq('escola_id',resolvedEscolaId)
        .eq('curso_id',cursoId).in('curso_curriculo_id',scopedVersions.map(v=>v.id)).eq('ativo',true);
      if(turmaError||matrixError||turmaCount===null||matrixCount===null)
        return NextResponse.json({ok:false,error:'Não foi possível verificar o impacto. Tente novamente.'},{status:503});
      return NextResponse.json({ok:true,preview:{cursoId,anoLetivoId,version,classeId:scopeClass,
        classes:exactClasses.length||null,turmas:turmaCount,disciplineRows:matrixCount,
        assessmentsMayBeCreated:turmaCount>0,exactAssessmentCount:null}},
        {headers:{'Cache-Control':'private, no-store'}});
    }
    const idempotencyKey = req.headers.get('Idempotency-Key') ?? randomUUID();

    const { count: turmasExistentesAntes, error: countError } = await supabase
      .from('turmas')
      .select('id', { count: 'exact', head: true })
      .eq('escola_id', resolvedEscolaId)
      .eq('curso_id', cursoId)
      .eq('ano_letivo_id', anoLetivoId);

    if (countError) return NextResponse.json({ ok: false, error: 'Não foi possível confirmar as turmas existentes.' }, { status: 503 });
    const existingTurmasCount = Number(turmasExistentesAntes ?? 0);
    if (requiresNoRebuildConfirmation({
      rebuildTurmas,
      existingTurmasCount,
      confirmNoRebuildWithExistingTurmas,
    })) {
      return NextResponse.json({
        ok: false,
        code: 'CURRICULO_REBUILD_CONFIRM_REQUIRED',
        error: 'Existem turmas já criadas. Confirme publicação sem reconstrução para continuar.',
        details: {
          existing_turmas: existingTurmasCount,
          requested_rebuild: rebuildTurmas,
          action_required: 'confirmNoRebuildWithExistingTurmas=true',
        },
      }, { status: 409 });
    }

    const { data, error } = await (supabase as any).rpc('curriculo_publish_atomic_v2', {
      p_escola_id: resolvedEscolaId,
      p_curso_id: cursoId,
      p_ano_letivo_id: anoLetivoId,
      p_version: version,
      p_rebuild_turmas: false,
      p_classe_id: bulk ? null : (classeId ?? null),
    });

    if (error) {
      const unavailable = ['42883', 'PGRST202'].includes(error.code ?? '');
      const retry = ['40001', '40P01', '55P03'].includes(error.code ?? '');
      return NextResponse.json({ ok: false, code: unavailable ? 'CURRICULUM_ATOMIC_RPC_UNAVAILABLE' : retry ? 'ACADEMIC_CONTEXT_RETRY' : error.message,
        error: unavailable ? 'Publicação temporariamente indisponível. Actualize o sistema.' : retry ? 'Outra operação académica está em curso. Tente novamente.' : error.message },
        { status: unavailable ? 503 : retry || error.code === '23514' ? 409 : error.code === '42501' ? 403 : 400 });
    }

    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.ok) {
      const pendencias = (result?.pendencias ?? []) as Array<{
        curso_matriz_id?: string | null;
        disciplina_id?: string | null;
        classe_id?: string | null;
        pendencias?: string[];
      }>;
      const disciplinaIds = Array.from(
        new Set(pendencias.map((p) => p.disciplina_id).filter(Boolean) as string[])
      );
      const classeIds = Array.from(
        new Set(pendencias.map((p) => p.classe_id).filter(Boolean) as string[])
      );
      const matrizIds = Array.from(
        new Set(pendencias.map((p) => p.curso_matriz_id).filter(Boolean) as string[])
      );

      const { data: matrizRows } = matrizIds.length
        ? await supabase
            .from('curso_matriz')
            .select('id, disciplina_id, classe_id, disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome), classes!curso_matriz_classe_id_fkey(nome)')
            .in('id', matrizIds)
        : { data: [] };

      const matrizDisciplinaIds = Array.from(
        new Set((matrizRows ?? []).map((row: any) => row?.disciplina_id).filter(Boolean))
      ) as string[];
      const matrizClasseIds = Array.from(
        new Set((matrizRows ?? []).map((row: any) => row?.classe_id).filter(Boolean))
      ) as string[];

      const disciplinaIdsResolved = disciplinaIds.length > 0
        ? disciplinaIds
        : matrizDisciplinaIds;
      const classeIdsResolved = classeIds.length > 0
        ? classeIds
        : matrizClasseIds;

      const { data: disciplinasRows } = disciplinaIdsResolved.length
        ? await supabase
            .from('disciplinas_catalogo')
            .select('id, nome')
            .in('id', disciplinaIdsResolved)
        : { data: [] };
      const { data: classesRows } = classeIdsResolved.length
        ? await supabase
            .from('classes')
            .select('id, nome')
            .in('id', classeIdsResolved)
        : { data: [] };

      const disciplinaById = new Map(
        (disciplinasRows ?? []).map((row: any) => [row.id, row.nome])
      );
      const classeById = new Map(
        (classesRows ?? []).map((row: any) => [row.id, row.nome])
      );
      const matrizById = new Map<
        string,
        {
          disciplinaId?: string | null;
          classeId?: string | null;
          disciplinaNome?: string | null;
          classeNome?: string | null;
        }
      >();

      (matrizRows ?? []).forEach((row: any) => {
        matrizById.set(row.id, {
          disciplinaId: row.disciplina_id ?? null,
          classeId: row.classe_id ?? null,
          disciplinaNome: row.disciplinas_catalogo?.nome ?? null,
          classeNome: row.classes?.nome ?? null,
        });

        if (row?.disciplina_id && row?.disciplinas_catalogo?.nome) {
          if (!disciplinaById.has(row.disciplina_id)) {
            disciplinaById.set(row.disciplina_id, row.disciplinas_catalogo.nome);
          }
        }
        if (row?.classe_id && row?.classes?.nome) {
          if (!classeById.has(row.classe_id)) {
            classeById.set(row.classe_id, row.classes.nome);
          }
        }
      });

      (matrizRows ?? []).forEach((row: any) => {
        if (row?.classe_id && row?.classe_id && row?.classe_id && row?.classe_id) {
          return;
        }
      });

      (matrizRows ?? []).forEach((row: any) => {
        if (!row?.classe_id || classeById.has(row.classe_id)) return;
        classeById.set(row.classe_id, row.classe_id);
      });
      const firstPendencia = pendencias.find((p) => p?.pendencias && p.pendencias.length > 0);
      if (firstPendencia?.curso_matriz_id) {
        const matrizInfo = matrizById.get(firstPendencia.curso_matriz_id);
        const disciplinaId = firstPendencia.disciplina_id ?? matrizInfo?.disciplinaId ?? null;
        const classeId = firstPendencia.classe_id ?? matrizInfo?.classeId ?? null;
        const missingDisciplina = disciplinaId && !disciplinaById.has(disciplinaId);
        const missingClasse = classeId && !classeById.has(classeId);

        if (missingDisciplina || missingClasse || !matrizInfo) {
          const { data: matrizSingle } = await supabase
            .from('curso_matriz')
            .select('id, disciplina_id, classe_id, disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome), classes!curso_matriz_classe_id_fkey(nome)')
            .eq('id', firstPendencia.curso_matriz_id)
            .maybeSingle();
          if (matrizSingle?.disciplina_id && matrizSingle?.disciplinas_catalogo?.nome) {
            disciplinaById.set(matrizSingle.disciplina_id, matrizSingle.disciplinas_catalogo.nome);
          }
          if (matrizSingle?.classe_id && matrizSingle?.classes?.nome) {
            classeById.set(matrizSingle.classe_id, matrizSingle.classes.nome);
          }
          matrizById.set(firstPendencia.curso_matriz_id, {
            disciplinaId: matrizSingle?.disciplina_id ?? null,
            classeId: matrizSingle?.classe_id ?? null,
            disciplinaNome: matrizSingle?.disciplinas_catalogo?.nome ?? null,
            classeNome: matrizSingle?.classes?.nome ?? null,
          });
        }

        if (disciplinaId && !disciplinaById.has(disciplinaId)) {
          const { data: disciplinaSingle } = await supabase
            .from('disciplinas_catalogo')
            .select('id, nome')
            .eq('id', disciplinaId)
            .maybeSingle();
          if (disciplinaSingle?.id && disciplinaSingle?.nome) {
            disciplinaById.set(disciplinaSingle.id, disciplinaSingle.nome);
          }
        }

        if (classeId && !classeById.has(classeId)) {
          const { data: classeSingle } = await supabase
            .from('classes')
            .select('id, nome')
            .eq('id', classeId)
            .maybeSingle();
          if (classeSingle?.id && classeSingle?.nome) {
            classeById.set(classeSingle.id, classeSingle.nome);
          }
        }
      }

      const pendenciasDetalhadas = pendencias.map((item) => {
        const matriz = item.curso_matriz_id ? matrizById.get(item.curso_matriz_id) : null;
        const disciplinaId = item.disciplina_id ?? matriz?.disciplinaId ?? null;
        const classeId = item.classe_id ?? matriz?.classeId ?? null;
        const disciplinaNome = disciplinaId
          ? disciplinaById.get(disciplinaId) ?? matriz?.disciplinaNome ?? null
          : matriz?.disciplinaNome ?? null;
        const classeNome = classeId
          ? classeById.get(classeId) ?? matriz?.classeNome ?? null
          : matriz?.classeNome ?? null;

        return {
          ...item,
          disciplina_nome: disciplinaNome,
          classe_nome: classeNome,
        };
      });

      const friendlyMessage = buildPendenciasMessage({
        pendencias: pendenciasDetalhadas,
        disciplinaById,
        classeById,
        matrizById,
      });

      emitirEvento(supabase, {
        escola_id: resolvedEscolaId,
        tipo: 'curriculo.publish_failed',
        payload: {
          curso_id: cursoId,
          ano_letivo_id: anoLetivoId,
          version,
          actor_membership_role: actorAuthority?.membershipRole ?? null,
          classe_id: bulk ? null : (classeId ?? null),
          message: friendlyMessage || result?.message || 'Falha ao publicar currículo.',
          pendencias: pendenciasDetalhadas,
          pendencias_count: result?.pendencias_count ?? 0,
        },
        actor_id: user.id,
        actor_role: null,
        entidade_tipo: 'curriculo',
        entidade_id: null,
      }).catch(() => null);
      return NextResponse.json({
        ok: false,
        error: friendlyMessage || result?.message || 'Falha ao publicar currículo.',
        pendencias: pendenciasDetalhadas,
        pendencias_count: result?.pendencias_count ?? 0,
      }, { status: 400 });
    }

    const followUp = await afterCurriculumPublication({
      supabase, escolaId: resolvedEscolaId, anoLetivoId, actorId: user.id,
      scopes: [{ cursoId, classeId: bulk ? null : (classeId ?? null), version, publishedId: result?.published_curriculo_id ?? null }],
      eventContext: { rebuild_turmas: rebuildTurmas, existing_turmas_before_publish: existingTurmasCount, pendencias_count: result?.pendencias_count ?? 0 },
    });

    const shouldGenerateTurmas = autoGenerateTurmas;
    const generationCapacity=parsed.data.capacidadeMaxima;
    let autoGenerateExecuted = false;
    let autoGenerateSkippedReason: string | null = null;
    let silentScheduleDraftTurmas: string[] = [];
    // The RPC returns the committed counts; never issue a second write or
    // remove an archived offering after publication. Reconciliation is a
    // separate review, even if an older client sent confirmReconcileSync.
    const atomicSync = result.sync_summary;
    const updated = Number(atomicSync?.updated ?? 0);
    const inserted = Number(atomicSync?.inserted ?? 0);
    const retained = Number(atomicSync?.archived_retained ?? 0);
    const syncExistingTurmas = {
      ok: true,
      executed: true,
      attempted: updated + inserted,
      inserted,
      updated,
      skipped_duplicates: 0,
      turmas_scanned: existingTurmasCount,
      matriz_rows: updated + inserted,
      sync_mode: syncMode,
      reconcile_confirmed: false,
      reconcile_requested: confirmReconcileSync,
      obsolete_count: retained,
      obsolete_sample: [],
      reconcile_removed: 0,
      reconcile_blocked: retained,
      reconcile_pending_confirmation: false,
      review_required: retained > 0,
      assessments_created: Number(atomicSync?.assessments_created ?? 0),
      skipped_reason: null,
    };

    if (shouldGenerateTurmas && generationCapacity===undefined) {
      autoGenerateSkippedReason='capacity_confirmation_required';
    } else if (shouldGenerateTurmas) {
      const { data: anoLetivoRow } = await supabase
        .from('anos_letivos')
        .select('ano')
        .eq('escola_id', resolvedEscolaId)
        .eq('id', anoLetivoId)
        .maybeSingle();

      if (anoLetivoRow?.ano) {
        const { data: publishedClassesRows, error: publishedClassesError } = await supabase
          .from('curso_curriculos')
          .select('classe_id')
          .eq('escola_id', resolvedEscolaId)
          .eq('curso_id', cursoId)
          .eq('ano_letivo_id', anoLetivoId)
          .eq('status', 'published');

        if (publishedClassesError) autoGenerateSkippedReason = 'published_classes_read_failed';
        const publishedClassIds = Array.from(
          new Set(
            (publishedClassesRows || [])
              .map((row: any) => row?.classe_id)
              .filter((value: any) => value && (bulk || !classeId || value === classeId))
              .map((value: any) => String(value))
          )
        );

        const { data: classes, error: classesError } = await supabase
          .from('classes')
          .select('id, nome, turno')
          .eq('escola_id', resolvedEscolaId)
          .eq('curso_id', cursoId)
          .in('id', publishedClassIds.length > 0 ? publishedClassIds : ['00000000-0000-0000-0000-000000000000']);

        const { data: existingTurmasRows, error: existingTurmasReadError } = await supabase
          .from('turmas')
          .select('classe_id')
          .eq('escola_id', resolvedEscolaId)
          .eq('curso_id', cursoId)
          .eq('ano_letivo_id', anoLetivoId);

        const existingClassIds = new Set(
          (existingTurmasRows || [])
            .map((row: any) => row?.classe_id)
            .filter(Boolean)
            .map((value: any) => String(value))
        );

        const missingClassRows = (classes || []).filter(
          (row: any) => row?.id && !existingClassIds.has(String(row.id))
        );

        if (publishedClassesError || classesError || existingTurmasReadError) {
          autoGenerateSkippedReason = 'auto_generate_read_failed';
        } else if (missingClassRows.length > 0) {
          const turmasPayload = missingClassRows.map((row: any) => ({
            classeId: String(row.id),
            nome: String(row.nome ?? 'Turma'),
            turno: ((row.turno || 'M').toString().trim().toUpperCase() || 'M') as 'M' | 'T' | 'N',
            quantidade: 1,
          }));

          const { error: genError } = await supabase.rpc('gerar_turmas_from_curriculo', {
            p_escola_id: resolvedEscolaId,
            p_curso_id: cursoId,
            p_ano_letivo: anoLetivoRow.ano,
            p_generation_params: {
              cursoId,
              anoLetivo: anoLetivoRow.ano,
              capacidadeMaxima:generationCapacity,
              turmas: turmasPayload,
            },
            p_idempotency_key: idempotencyKey,
          });

          if (genError) {
            // Publication already committed. Report the remaining task as
            // pending instead of telling the user publication rolled back.
            autoGenerateSkippedReason = 'auto_generate_failed';
            console.error('[curriculo.publish] geração complementar falhou', { escolaId: resolvedEscolaId, cursoId, code: genError.code });
          } else {
          autoGenerateExecuted = true;
          autoGenerateSkippedReason = null;
          try {
            await (supabase as any).rpc('refresh_mv_turmas_para_matricula');
          } catch (refreshErr) {
            console.warn('Falha ao atualizar mv_turmas_para_matricula:', refreshErr);
          }

          try {
            const schedulePrep = await silentlyPrepareSchedulesForCourse({
              supabase,
              escolaId: resolvedEscolaId,
              cursoId,
              anoLetivoId,
            });
            silentScheduleDraftTurmas = schedulePrep.draftTurmas;
          } catch (scheduleErr) {
            console.warn('Falha ao preparar horários silenciosamente após gerar turmas:', scheduleErr);
          }
          }
        } else {
          autoGenerateSkippedReason = 'all_published_classes_already_have_turmas';
        }
      } else {
        autoGenerateSkippedReason = 'ano_letivo_not_found';
      }
    } else {
      autoGenerateSkippedReason = 'not_requested'
    }

    const { count: turmasDepoisPublish } = await supabase
      .from('turmas')
      .select('id', { count: 'estimated', head: true })
      .eq('escola_id', resolvedEscolaId)
      .eq('curso_id', cursoId)
      .eq('ano_letivo_id', anoLetivoId);

    const turmasCountAfter = Number(turmasDepoisPublish ?? existingTurmasCount);
    const syncTurmas = buildSyncTurmasSummary({
      rebuildTurmas: false,
      existingTurmasCount,
      turmasCountAfter,
      shouldGenerateTurmas,
      autoGenerateExecuted,
      autoGenerateSkippedReason,
      confirmNoRebuildWithExistingTurmas,
    });

    return NextResponse.json({
      ok: true,
      context: academicContext,
      data: result,
      idempotency_key: idempotencyKey,
      sync_turmas: { ...syncTurmas, requested_rebuild: rebuildTurmas },
      publication_committed: true,
      followUp,
      pending: { archived_offerings: retained, auto_generate: ['auto_generate_failed', 'auto_generate_read_failed', 'ano_letivo_not_found'].includes(autoGenerateSkippedReason ?? '') },
      sync_existing_turmas: syncExistingTurmas,
      silent_schedule: {
        draft_turmas: silentScheduleDraftTurmas,
      },
    });
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
