import { authorizeBalcaoAcademicWrite, authorizeBalcaoPendingAcademicWrite } from "@/lib/academico/authorize-balcao-academic-write";
import { NextResponse } from 'next/server'
import { hasPedagogicalCapability } from '@/lib/institutional-access/authority.server'
import { z } from 'zod'
import { gradePeriodState } from '@/lib/academico/grade-period-context'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTurmasManage } from '@/lib/escola/disciplinas'
import { lerDocumentoMiniPauta } from '@/lib/academico/mini-pauta-documento.server'
import type { Database } from '~types/supabase'
import {
  AcademicYearContextError,
  assertAcademicYearEntity,
  resolveAcademicYearContext,
} from '@/lib/academic-year/context'

const GradeRevision = z.object({id:z.string().uuid(),updated_at:z.string().datetime({offset:true}).nullable(),valor:z.number().finite().nullable(),is_isento:z.boolean().nullable()}).strict()
const Body = z.object({
  pedagogical_school_id: z.string().uuid().optional(),
  turma_id: z.string().uuid(),
  disciplina_id: z.string().uuid().optional(),
  turma_disciplina_id: z.string().uuid().optional(),
  ano_letivo_id: z.string().uuid().optional().nullable(),
  trimestre: z.number().int().min(1).max(3),
  tipo_avaliacao: z.string().trim().min(2).max(40).optional(),
  is_isento: z.boolean().optional().default(false),
  // Extraordinary correction for the selected previous-year enrollment only.
  // The reason is written atomically with the real grade in PostgreSQL.
  historical_matricula_id: z.string().uuid().optional(),
  historical_motivo: z.string().trim().min(12).max(500).optional(),
  notas: z.array(z.object({
    aluno_id: z.string().uuid(),
    matricula_id:z.string().uuid().optional(),
    expected:GradeRevision.nullable().optional(),
    // Não aceitar notas em branco: public.notas.valor é NOT NULL.
    valor: z.number().finite().min(0).max(100),
  })).min(1).max(50),
})

const EntryRead = z.object({
  mode:z.enum(['classes','subjects','roster']),school_id:z.string().uuid(),ano_letivo_id:z.string().uuid(),
  turma_id:z.string().uuid().optional(),disciplina_id:z.string().uuid().optional(),turma_disciplina_id:z.string().uuid().optional(),
  trimestre:z.coerce.number().int().min(1).max(3).optional(),offset:z.coerce.number().int().min(0).max(10000).default(0),
  matricula_id:z.string().uuid().optional(),
}).strict().refine(q=>!q.matricula_id||(q.mode==="roster"&&q.offset===0))
const privateHeaders={'Cache-Control':'private, no-store'};

export async function GET(req:Request) {
  try {
    const db=await supabaseServerTyped<Database>();
    const {data:{user}}=await db.auth.getUser();
    if(!user)return NextResponse.json({ok:false,error:'Não autenticado'},{status:401,headers:privateHeaders});
    const parsed=EntryRead.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if(!parsed.success)return NextResponse.json({ok:false,error:'Selecção académica inválida.'},{status:400,headers:privateHeaders});
    const q=parsed.data, school=await resolveEscolaIdForUser(db,user.id);
    if(!school||school!==q.school_id||!await hasPedagogicalCapability(db,school,'grades.write',user.id))
      return NextResponse.json({ok:false,error:'Sem permissão para lançar notas.'},{status:403,headers:privateHeaders});
    if((q.mode!=='classes'&&!q.turma_id)||(q.mode==='roster'&&(!q.disciplina_id||!q.turma_disciplina_id||q.trimestre===undefined)))
      return NextResponse.json({ok:false,error:'Seleccione a turma, disciplina e trimestre.'},{status:400,headers:privateHeaders});
    const context=await resolveAcademicYearContext(db,{userId:user.id,requestedAcademicYearId:q.ano_letivo_id,operation:'READ'});
    if(context.escolaId!==school||context.anoLetivoId!==q.ano_letivo_id||context.mode!=='CURRENT')
      return NextResponse.json({ok:false,error:'Seleccione o ano lectivo activo.'},{status:409,headers:privateHeaders});
    const filters={year:context.anoLetivoId,offset:q.offset,...(q.turma_id?{turma:q.turma_id}:{}),...(q.disciplina_id?{subject:q.disciplina_id}:{}),...(q.turma_disciplina_id?{offering:q.turma_disciplina_id}:{}),...(q.trimestre?{term:q.trimestre}:{}),...(q.matricula_id?{matricula:q.matricula_id}:{})};
    const {data,error}=await db.rpc('klasse_pedagogical_grade_read_v1' as any,{p_school:school,p_mode:'entry_'+q.mode,p_filters:filters} as any);
    if(error){
      const status=error.code==='42501'?403:['23514','22023','40001','P0002','P0003'].includes(error.code??'')?409:503;
      const message=error.message?.includes('MODEL_NOT_SUPPORTED')?'Esta disciplina requer o seu modelo de avaliação específico.':status===403?'Sem acesso a esta pauta.':status===409?'Confirme a configuração curricular e o calendário desta pauta.':'Não foi possível carregar a pauta.';
      return NextResponse.json({ok:false,error:message,code:error.code},{status,headers:privateHeaders});
    }
    if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray((data as any).items))
      return NextResponse.json({ok:false,error:'Contrato da pauta indisponível.'},{status:503,headers:privateHeaders});
    const documento=q.mode==='roster'?await lerDocumentoMiniPauta(db,school,{turmaDisciplinaId:q.turma_disciplina_id,anoLectivo:context.anoLetivoLabel}):undefined;
    const payload=data as any;
    return NextResponse.json({ok:true,...payload,...(documento?{meta:{...(payload.meta??{}),documento}}:{})},{headers:privateHeaders});
  }catch(e){
    if(e instanceof AcademicYearContextError)return NextResponse.json({ok:false,error:e.message,code:e.code},{status:e.status,headers:privateHeaders});
    return NextResponse.json({ok:false,error:'Não foi possível carregar a pauta.'},{status:503,headers:privateHeaders});
  }
}

export async function POST(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const idempotencyKey = req.headers.get('idempotency-key')
    if (!idempotencyKey) {
      return NextResponse.json({ ok: false, error: 'Idempotency-Key header is required' }, { status: 400 })
    }

    const parsed = Body.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }
    const body = parsed.data
    const historical = Boolean(body.historical_matricula_id)
    if (historical && (!body.historical_motivo || body.notas.length !== 1 || body.is_isento)) {
      return NextResponse.json({ ok: false, code: 'HISTORIC_GRADE_REASON_REQUIRED',
        error: 'A correção do ano anterior exige um aluno e um motivo auditável.' }, { status: 400 })
    }
    if (!body.disciplina_id || !body.turma_disciplina_id) {
      return NextResponse.json({ ok: false, error: 'Disciplina inválida para lançamento.' }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 400 })

    // Exact pedagogical authority; never inherit the unrelated class-management
    // permission or impersonate a professor. The RPC also checks the live role.
    if(body.pedagogical_school_id||body.notas.some(n=>n.expected!==undefined||n.matricula_id)){
      const pedagogical=await hasPedagogicalCapability(supabase,escolaId,'grades.write',user.id);
      if(pedagogical||body.pedagogical_school_id){
        if(!pedagogical||body.pedagogical_school_id!==escolaId)return NextResponse.json({ok:false,error:'Sem permissão para lançar notas.'},{status:403,headers:privateHeaders});
        if(historical||body.is_isento||!body.ano_letivo_id||idempotencyKey.length>256||body.notas.some(n=>!n.matricula_id||n.expected===undefined))
          return NextResponse.json({ok:false,error:'GRADE_REVISION_REQUIRED: confirme a pauta do ano activo.'},{status:409,headers:privateHeaders});
        const context=await resolveAcademicYearContext(supabase,{userId:user.id,requestedAcademicYearId:body.ano_letivo_id,operation:'WRITE'});
        if(context.escolaId!==escolaId||context.anoLetivoId!==body.ano_letivo_id)
          return NextResponse.json({ok:false,error:'Contexto académico inválido.'},{status:403,headers:privateHeaders});
        const {data,error}=await supabase.rpc('klasse_professor_grade_save_v1',{
          p_escola_id:escolaId,p_ano_letivo_id:context.anoLetivoId,p_turma_id:body.turma_id,
          p_disciplina_id:body.disciplina_id,p_turma_disciplina_id:body.turma_disciplina_id,p_trimestre:body.trimestre,
          p_tipo_avaliacao:body.tipo_avaliacao||'MAC',p_notas:body.notas,p_request_key:idempotencyKey,
        });
        if(error){
          const status=error.code==='42501'?403:['PT409','40001','23514','55P03','P0002','P0003'].includes(error.code??'')||/fechad|travado|bloqueado/i.test(error.message)?409:/^DATA:/.test(error.message)?400:503;
          return NextResponse.json({ok:false,error:error.message?.includes('MODEL_NOT_SUPPORTED')?'Esta disciplina requer o seu modelo de avaliação específico.':status===503?'Não foi possível confirmar a gravação.':error.message,code:error.code},{status,headers:privateHeaders});
        }
        if((data as any)?.ok!==true)return NextResponse.json({ok:false,error:'Gravação não confirmada.'},{status:503,headers:privateHeaders});
        return NextResponse.json({ok:true,data},{headers:privateHeaders});
      }
    }
    const [canWriteAcademic, canWritePendingGrades] = await Promise.all([
      authorizeBalcaoAcademicWrite(supabase, escolaId, user.id),
      authorizeBalcaoPendingAcademicWrite(supabase, escolaId, user.id),
    ])
    const authz = canWriteAcademic
      ? { allowed: true } : await authorizeTurmasManage(supabase, escolaId, user.id)
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })
    if (historical && !canWritePendingGrades) {
      return NextResponse.json({ ok: false, code: 'HISTORIC_GRADE_FORBIDDEN',
        error: 'Apenas a secretaria académica ou a direção pode regularizar notas de anos anteriores.' }, { status: 403 })
    }

    // The normal academic writer keeps the canonical WRITE gate.
    // Historical edits resolve source entities READ-only and are authorized
    // separately by the exact one-student audited PostgreSQL RPC.
    const academicContext = historical
      ? await resolveAcademicYearContext(supabase, {
          userId: user.id,
          requestedAcademicYearId: body.ano_letivo_id,
          operation: 'READ',
        })
      : await resolveAcademicYearContext(supabase, {
          userId: user.id,
          requestedAcademicYearId: body.ano_letivo_id,
          operation: 'WRITE',
        })
    await assertAcademicYearEntity(supabase, {
      table: 'turmas',
      entityId: body.turma_id,
      escolaId: academicContext.escolaId,
      anoLetivoId: academicContext.anoLetivoId,
    })

    const { data: turmaDisciplina, error: turmaDisciplinaError } = await supabase
      .from('turma_disciplinas')
      .select('id,periodos_ativos')
      .eq('id', body.turma_disciplina_id)
      .eq('escola_id', escolaId)
      .eq('turma_id', body.turma_id)
      .maybeSingle()
    if (turmaDisciplinaError) throw turmaDisciplinaError
    if (!turmaDisciplina) {
      return NextResponse.json({
        ok: false, code: 'GRADE_DISCIPLINE_MISMATCH',
        error: 'Esta disciplina não pertence à turma selecionada.',
      }, { status: 409 })
    }
    if (Array.isArray(turmaDisciplina.periodos_ativos) &&
        turmaDisciplina.periodos_ativos.length > 0 &&
        !turmaDisciplina.periodos_ativos.includes(body.trimestre)) {
      return NextResponse.json({
        ok: false, code: 'GRADE_DISCIPLINE_INACTIVE_TRIMESTER',
        error: 'A disciplina não está prevista neste trimestre.',
      }, { status: 409 })
    }

    const { data: candidatePeriods, error: periodsError } = await supabase
      .from('periodos_letivos')
      .select('id,numero,data_inicio,data_fim,trava_notas_em,offering_id,source_template_id,source_item_id')
      .eq('escola_id', escolaId)
      .eq('ano_letivo_id', academicContext.anoLetivoId)
      .eq('tipo', 'TRIMESTRE')
      .eq('numero', body.trimestre)
      .limit(2)
    if (periodsError) throw periodsError
    if (!candidatePeriods || candidatePeriods.length !== 1 || candidatePeriods[0].offering_id !== null) {
      return NextResponse.json({
        ok: false, code: 'GRADE_PERIOD_UNRESOLVED',
        error: 'O trimestre desta turma não está configurado de forma inequívoca.',
      }, { status: 409 })
    }
    if (academicContext.anoLetivoLabel.startsWith('2026/') &&
        (!candidatePeriods[0].source_template_id || !candidatePeriods[0].source_item_id)) {
      return NextResponse.json({
        ok: false, code: 'OFFICIAL_CALENDAR_NOT_RECONCILED',
        error: 'O calendário oficial de 2026/2027 ainda não está sincronizado nesta escola.',
      }, { status: 409 })
    }
    const periodStatus = gradePeriodState(candidatePeriods[0])
    if (periodStatus === 'future' || periodStatus === 'unconfigured') {
      return NextResponse.json({
        ok: false, code: 'GRADE_PERIOD_NOT_AVAILABLE',
        error: periodStatus === 'future'
          ? 'Este trimestre ainda não começou.'
          : 'As datas do trimestre precisam de ser confirmadas.',
      }, { status: 409 })
    }
    // Closed-year writes are never delegated to the normal batch RPC.
    // The special RPC checks the exact enrollment, year, school, actor, status,
    // real grade and audited reason in one database transaction.
    if (historical) {
      const { data: original, error: originalError } = await supabase
        .from('matriculas')
        .select('id,aluno_id,session_id,turma_id')
        .eq('escola_id', escolaId)
        .eq('id', body.historical_matricula_id!)
        .eq('turma_id', body.turma_id)
        .eq('session_id', academicContext.anoLetivoId)
        .eq('aluno_id', body.notas[0].aluno_id)
        .maybeSingle()
      if (originalError) throw originalError
      if (!original) return NextResponse.json({ ok: false, error: 'Matrícula histórica não encontrada nesta escola e turma.' }, { status: 404 })
      const { data, error } = await supabase.rpc('lancar_nota_historica_individual' as any, {
        p_escola_id: escolaId,
        p_matricula_id: original.id,
        p_turma_disciplina_id: body.turma_disciplina_id,
        p_trimestre: body.trimestre,
        p_tipo_avaliacao: body.tipo_avaliacao || 'MAC',
        p_valor: body.notas[0].valor,
        p_motivo: body.historical_motivo!,
      } as any)
      if (error || (data as any)?.ok !== true) {
        return NextResponse.json({ ok: false, code: error?.code ?? 'HISTORIC_GRADE_WRITE_FAILED',
          error: error?.message ?? 'Não foi possível registar a nota histórica.' }, { status: error?.code === '42501' ? 403 : 409 })
      }
      return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } })
    }

    // Past/locked writes are adjudicated by the database trigger and its
    // formally authorized pauta-reopening exception; never bypass it here.

    const alunoIds = Array.from(new Set(body.notas.map((nota) => nota.aluno_id)))
    const { data: activeMatriculas, error: matriculasError } = await supabase
      .from('matriculas')
      .select('aluno_id,ativo,status,status_fecho_origem')
      .eq('escola_id', escolaId)
      .eq('turma_id', body.turma_id)
      .eq('session_id', academicContext.anoLetivoId)
      .in('aluno_id', alunoIds)

    if (matriculasError) {
      return NextResponse.json({ ok: false, error: matriculasError.message }, { status: 400 })
    }

    // A origem pendente pode receber notas pela secretaria quando ainda não
    // foi encerrada; professores continuam limitados às matrículas ativas.
    const eligibleAlunoIds = new Set((activeMatriculas ?? [])
      .filter((row) => row.ativo === true ||
        (canWritePendingGrades && row.ativo === false &&
          row.status === 'pendente' && row.status_fecho_origem == null))
      .map((row) => String(row.aluno_id)))
    const invalidAlunoId = alunoIds.find((alunoId) => !eligibleAlunoIds.has(alunoId))
    if (invalidAlunoId) {
      return NextResponse.json({
        ok: false,
        error: 'Um ou mais alunos não possuem matrícula ativa ou pendente elegível nesta turma e ano letivo.',
        code: 'ACTIVE_ENROLLMENT_REQUIRED',
      }, { status: 409 })
    }

    const { data, error } = await supabase.rpc('lancar_notas_batch', {
      p_escola_id: escolaId,
      p_turma_id: body.turma_id,
      p_disciplina_id: body.disciplina_id,
      p_turma_disciplina_id: body.turma_disciplina_id,
      p_trimestre: body.trimestre,
      p_tipo_avaliacao: body.tipo_avaliacao || 'MAC',
      p_notas: body.notas,
      p_is_isento: body.is_isento,
    })

    if (error) {
      const message = error.message || 'Não foi possível guardar as notas.'
      const status =
        /^AUTH:/i.test(message)
          ? 403
          : /^DATA:/i.test(message)
            ? 400
            : /ACADEMIC_YEAR_READ_ONLY|fechad|trav|reabert|bloquead/i.test(message)
              ? 409
              : 500
      return NextResponse.json({ ok: false, error: message, code: error.code ?? null }, { status })
    }

    return NextResponse.json({ ok: true, data })
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status })
    }
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
