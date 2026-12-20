import { hasPedagogicalCapability, readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { authorizeTeacherManage } from '@/lib/escola/disciplinas'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { formatTurmaNomeHumano } from "@/utils/formatters"
import { jointRepairPlan } from "@/lib/professores/joint-assignment"
import { dispatchProfessorNotificacao } from '@/lib/notificacoes/dispatchProfessorNotificacao'
import { isTeacherAssignmentBusy, retryContendedTeacherAssignment } from './teacher-assignment-concurrency'

const JointItem = z.object({
  item_id: z.string().uuid(), slot_id: z.string().uuid(), peer_item_id: z.string().uuid(), peer_turma_id: z.string().uuid(),
  turma: z.string().max(300), dia: z.number().int(), inicio: z.string().max(20), fim: z.string().max(20),
  versao: z.enum(['draft', 'publicada']), sala_id: z.string().uuid().nullable(),
  publish_revision: z.string().regex(/^[a-f0-9]{32}$/).optional(),
})
const Body = z.object({
  // compat: disciplina_id (legado) agora mapeia para curso_matriz_id
  disciplina_id: z.string().uuid().optional(),
  curso_matriz_id: z.string().uuid().optional(),
  // aceita professor_id (tabela professores.id) ou professor_user_id (profiles.user_id)
  professor_id: z.string().uuid().optional(),
  professor_user_id: z.string().uuid().optional(),
  aula_conjunta: z.array(JointItem).min(1).max(30).optional(),
  confirmacao_ajuste_conjunto: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  apenas_verificar_conflito: z.boolean().optional(),
  replace_existing: z.boolean().optional(),
  proposal_year_id: z.string().uuid().optional(),
  horarios: z.any().optional(),
  planejamento: z.any().optional(),
}).refine(d=>!(d.aula_conjunta||d.apenas_verificar_conflito)||(!d.replace_existing&&d.horarios==null&&d.planejamento==null&&!(d.aula_conjunta&&d.apenas_verificar_conflito)),{message:"Aula conjunta só é compatível com a primeira atribuição."}).refine(d=>!d.confirmacao_ajuste_conjunto||(!d.aula_conjunta&&!d.apenas_verificar_conflito&&!d.replace_existing&&d.horarios==null&&d.planejamento==null&&!d.proposal_year_id),{message:"Confirme apenas a proposta de ajuste."}).refine(d=>!d.proposal_year_id||(!d.replace_existing&&d.horarios==null&&d.planejamento==null),{message:'A proposta não permite substituição ou alteração de horários.'}).refine((d) => !!(d.professor_id || d.professor_user_id), {
  message: 'Informe professor_id ou professor_user_id',
}).refine((d) => !!(d.curso_matriz_id || d.disciplina_id), {
  message: 'Informe curso_matriz_id',
})

/**
 * Single implementation of teacher assignment for one turma subject.
 * The canonical route (/api/escolas/:id/turmas/:turmaId/atribuir-professor)
 * and the legacy secretaria route both call this handler directly, in one
 * pass: one authentication, one authorization and at most one committed write
 * per request. Only a certified pre-write lock miss permits a bounded retry.
 * The legacy route never forwards to the canonical one over HTTP.
 */
export async function handleAtribuirProfessor(
  req: Request,
  ctx: { params: Promise<{ id: string }>; escolaId?: string; legacy?: boolean }
) {
  const startedAt = Date.now()
  const requestId = crypto.randomUUID()
  const headers = new Headers({ 'X-Correlation-ID': requestId, 'Cache-Control': 'private, no-store' })
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: turmaId } = await ctx.params
    const json = await req.json().catch(() => ({}))
    const parsed = Body.safeParse(json)
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    const body = parsed.data as z.infer<typeof Body>
    const cursoMatrizId = body.curso_matriz_id ?? body.disciplina_id ?? null

    const requestedEscolaId = ctx.escolaId ?? new URL(req.url).searchParams.get('escola_id')
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Sem acesso à escola.' }, { status: 403, headers })

    // Operational diagnostics belong in the runtime log, not the business
    // event enum. Avoid raw SQL errors, personal names and other sensitive data.
    const emitObs = (status: 'success' | 'error', httpStatus: number, details: Record<string, unknown> = {}) => {
      const log = { event: 'academico.atribuir_professor_turma', request_id: requestId,
        escola_id: escolaId, turma_id: turmaId, curso_matriz_id: cursoMatrizId,
        status, http_status: httpStatus, duration_ms: Date.now() - startedAt, ...details }
      if (status === 'error') console.error(log)
      else console.info(log)
    }

    const authz = await authorizeTeacherManage(supabase as any, escolaId, user.id)
    // Both explicit manual assignment and proposal confirmation use the scoped writer.
    // Replacement and timetable changes remain separate operations.
    // The pedagogical probe only runs when the main authorization denies, as
    // in the swap and proposals routes; an already-authorized actor pays no
    // extra capability read.
    const pedagogicalEligible = ctx.escolaId === escolaId &&
      !body.replace_existing && body.horarios == null && body.planejamento == null
    let pedagogicalPromise: Promise<boolean> | null = null
    const probePedagogical = () => {
      if (!pedagogicalPromise) {
        pedagogicalPromise = hasPedagogicalCapability(supabase as any, escolaId, "teachers.assign", user.id)
      }
      return pedagogicalPromise
    }
    const pedagogicalAssignment = Boolean(
      !authz.allowed && pedagogicalEligible && await probePedagogical())
    if (!authz.allowed && !pedagogicalAssignment) {
      emitObs('error', 403, { error_code: 'FORBIDDEN' })
      return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403, headers })
    }

    if (ctx.legacy) {
      headers.set('Deprecation', 'true')
      headers.set('Link', `</api/escolas/${escolaId}/turmas/${turmaId}/atribuir-professor>; rel="successor-version"`)
    }

    // Independent reads run in one parallel batch; the 404 checks below keep
    // the original precedence (professor, turma, disciplina).
    const [actorProfileResult, profResolved, turmaResult, matrizResult] = await Promise.all([
      supabase
        .from('profiles')
        .select('role')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      body.professor_id
        ? supabase
            .from('professores')
            .select('id')
            .eq('id', body.professor_id)
            .eq('escola_id', escolaId)
            .maybeSingle()
        : body.professor_user_id
          ? supabase
              .from('professores')
              .select('id')
              .eq('profile_id', body.professor_user_id)
              .eq('escola_id', escolaId)
              .maybeSingle()
          : Promise.resolve({ data: null } as any),
      supabase
        .from('turmas')
        .select('id, nome')
        .eq('id', turmaId)
        .eq('escola_id', escolaId)
        .maybeSingle(),
      supabase
        .from('curso_matriz')
        .select('disciplina_id')
        .eq('id', cursoMatrizId)
        .eq('escola_id', escolaId)
        .maybeSingle(),
    ])
    const actorProfile = actorProfileResult.data
    const actorRole = (actorProfile as { role?: string | null } | null)?.role ?? null

    const professorId = (profResolved as { data?: { id?: string | null } | null })?.data?.id ?? null
    if (!professorId) {
      emitObs('error', 404, { error_code: 'PROFESSOR_NOT_FOUND' })
      return NextResponse.json({ ok: false, error: 'Professor não encontrado' }, { status: 404, headers })
    }

    const turmaQ = turmaResult.data
    if (!turmaQ?.id) {
      emitObs('error', 404, { error_code: 'TURMA_NOT_FOUND', professor_id: professorId })
      return NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404, headers })
    }

    const matrizRow = matrizResult.data
    const disciplinaCatalogoId = (matrizRow as { disciplina_id?: string | null } | null)?.disciplina_id ?? null
    if (!disciplinaCatalogoId) {
      emitObs('error', 404, { error_code: 'MATRIZ_NOT_FOUND', professor_id: professorId })
      return NextResponse.json({ ok: false, error: 'Disciplina da turma não encontrada' }, { status: 404, headers })
    }

    const [existingTdpResult, existingTurmaDisciplinaResult] = await Promise.all([
      supabase
        .from('turma_disciplinas_professores')
        .select('professor_id')
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaId)
        .eq('disciplina_id', disciplinaCatalogoId)
        .maybeSingle(),
      supabase
        .from('turma_disciplinas')
        .select('professor_id')
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaId)
        .eq('curso_matriz_id', cursoMatrizId)
        .maybeSingle(),
    ])
    if (existingTdpResult.error || existingTurmaDisciplinaResult.error) {
      emitObs('error', 503, { error_code: 'ASSIGNMENT_READ_FAILED' })
      return NextResponse.json({ ok: false, code: 'ASSIGNMENT_READ_FAILED', error: 'Não foi possível confirmar a atribuição actual. Actualize a turma.', requestId }, { status: 503, headers })
    }
    const canonicalOwner = existingTurmaDisciplinaResult.data?.professor_id ?? null
    const legacyOwner = existingTdpResult.data?.professor_id ?? null
    if (canonicalOwner && legacyOwner && canonicalOwner !== legacyOwner) {
      emitObs('error', 409, { error_code: 'ASSIGNMENT_CONFLICTING_LINKS' })
      return NextResponse.json({ ok: false, code: 'ASSIGNMENT_CONFLICTING_LINKS', error: 'Os vínculos da disciplina estão divergentes. Actualize a turma.', requestId }, { status: 409, headers })
    }
    const existingProfessorId = canonicalOwner ?? legacyOwner
    // Same owner is safe: the existing RPC validates year, school and offering
    // under its lock and reconciles missing compatible links.
    if (existingProfessorId && existingProfessorId !== professorId && !body.replace_existing) {
      const hideExistingProfessor = pedagogicalAssignment ||
        (pedagogicalEligible && await probePedagogical())
      const { data: existingProfessor } = hideExistingProfessor ? {data:null} : await supabase
        .from('professores')
        .select('profiles!professores_profile_id_fkey ( nome, email )')
        .eq('id', existingProfessorId)
        .eq('escola_id', escolaId)
        .maybeSingle()
      const profile = Array.isArray((existingProfessor as any)?.profiles)
        ? (existingProfessor as any)?.profiles?.[0]
        : (existingProfessor as any)?.profiles
      const assignedTo = profile?.nome || (!hideExistingProfessor ? profile?.email : null) || 'outro professor'
      const message = `Esta disciplina já foi atribuída a ${assignedTo}. Utilize Trocar professor.`
      emitObs('error', 409, {
        error_code: 'DISCIPLINA_ALREADY_ASSIGNED',
        professor_id: professorId,
        existing_professor_id: existingProfessorId,
      })
      return NextResponse.json({ ok: false, code: 'DISCIPLINA_ALREADY_ASSIGNED', error: message, requestId }, { status: 409, headers })
    }

    // This is an operation-specific bridge, not a wider role alias. SQL
    // rechecks the current tenant, session, role and every affected class.
    let jointAuthority: Promise<boolean> | undefined
    const canUseJointAssignment = () => jointAuthority ??= readInstitutionalAuthority(supabase as any, escolaId, user.id)
      .then(authority => authority?.membershipRole === 'diretor' || (
        authority?.membershipRole === 'diretor_pedagogico' &&
        process.env.KLASSE_INSTITUTIONAL_PORTAL === 'true' &&
        authority.capabilities.includes('teachers.assign') &&
        authority.capabilities.includes('schedules.sync_assignments')
      ))
    const jointArgs = { p_escola_id: escolaId, p_turma_id: turmaId, p_matrix: cursoMatrizId, p_professor: professorId }
    const readJoint = async (reportUnavailable = false) => {
      if (existingProfessorId || !pedagogicalEligible || !await canUseJointAssignment()) return null
      const { data, error } = await supabase.rpc('pedagogical_joint_first_assignment_v1', jointArgs)
      if (error && reportUnavailable) {
        emitObs('error', 503, { error_code: 'JOINT_PREVIEW_UNAVAILABLE', rpc_code: error.code })
        throw error
      }
      const options = z.array(JointItem).min(1).max(30).safeParse(data)
      return !error && options.success ? options.data : null
    }
    // Labels are presentation metadata, not part of the exact plan revalidated by SQL.
    const presentJoint = async (joint: z.infer<typeof JointItem>[] | null) => {
      if (!joint) return {}
      const peerIds = [...new Set(joint.map(item=>item.peer_turma_id))]
      const {data} = await supabase.from('turmas')
        .select('id,nome,turma_codigo,turno,cursos(nome),classes(nome)')
        .eq('escola_id',escolaId).in('id',peerIds)
      const relationName = (value: {nome:string|null} | {nome:string|null}[] | null) =>
        (Array.isArray(value) ? value[0]?.nome : value?.nome) ?? null
      const labels = Object.fromEntries((data ?? []).map(row=>[row.id,formatTurmaNomeHumano({
        nome:row.nome,turma_codigo:row.turma_codigo,turno:row.turno,curso_nome:relationName(row.cursos),classe_nome:relationName(row.classes),
      })]))
      return {aula_conjunta:joint, aula_conjunta_rotulos:labels}
    }
    const repairArgs = {p_school:escolaId,p_turma:turmaId,p_matrix:cursoMatrizId,p_professor:professorId}
    const observeJointRpc = (phase: 'preview' | 'apply', started: number, code?: string) => {
      // Do not log tokens, plans, raw errors or actor/resource identifiers.
      const sqlstate = code && /^[A-Z0-9]{5}$/.test(code) ? code : undefined
      console.info({ event: 'academico.aula_conjunta.rpc', phase, request_id: requestId,
        outcome: code === undefined ? 'ok' : 'error', rpc_code: sqlstate,
        duration_ms: Math.round(performance.now() - started) })
    }
    const previewJoint = async () => {
      const start = performance.now()
      try {
        const result = await supabase.rpc('pedagogical_joint_coordinated_v1', repairArgs)
        observeJointRpc('preview', start, result.error ? (result.error.code || 'unknown') : undefined)
        return result
      } catch (error) {
        observeJointRpc('preview', start, 'unknown')
        throw error
      }
    }
    const presentOptions = async (joint: z.infer<typeof JointItem>[] | null) => {
      if (!joint?.some(item=>item.publish_revision)) return presentJoint(joint)
      // Fetch display labels concurrently with the coordinated plan RPC; both
      // depend only on the joint option already returned above.
      const presenting = presentJoint(joint)
      presenting.catch(() => {}) // unused when there is no repair plan
      const {data,error} = await previewJoint()
      const repair=error?null:jointRepairPlan(data)
      // Never re-offer "publish entire draft" for this path. An uninstalled
      // incremental RPC leaves ordinary assignments unchanged.
      return repair ? {...await presenting, ajuste_conjunto:repair} : {}
    }
    if ((body.confirmacao_ajuste_conjunto || body.aula_conjunta) &&
      (!pedagogicalEligible || existingProfessorId || !await canUseJointAssignment())) {
      return NextResponse.json({ ok: false, error: 'A atribuição deixou de estar disponível. Actualize a turma.', requestId }, { status: 409, headers })
    }
    if (body.aula_conjunta?.some(item=>item.publish_revision)) {
      return NextResponse.json({ok:false,code:'TIMETABLE_CONFLICT',
        error:'Actualize a proposta para ajustar a aula conjunta sem publicar o resto do rascunho.',requestId},{status:409,headers})
    }
    if (body.apenas_verificar_conflito) {
      let joint
      try { joint = await readJoint(true) } catch {
        return NextResponse.json({ ok: false, error: 'Não foi possível consultar a aula conjunta.', requestId }, { status: 503, headers })
      }
      return NextResponse.json({ ok: false, code: 'TIMETABLE_CONFLICT',
        error: 'Professor ocupado neste horário.', ...await presentOptions(joint), requestId },
        { status: 409, headers })
    }

    const canRetryManualAssignment = pedagogicalEligible && !existingProfessorId &&
      !body.confirmacao_ajuste_conjunto && !body.aula_conjunta && !body.proposal_year_id
    const confirmationStarted = body.confirmacao_ajuste_conjunto ? performance.now() : null
    const { data: rpcRows, error: rpcErr } = await retryContendedTeacherAssignment(
      () => (supabase as any).rpc(
        body.confirmacao_ajuste_conjunto ? 'pedagogical_joint_coordinated_v1' : body.aula_conjunta ? 'pedagogical_joint_first_assignment_v1' : body.proposal_year_id ? 'school_teacher_confirm_proposal_v1' : 'assign_professor_turma_disciplina_atomic',
        body.confirmacao_ajuste_conjunto ? {...repairArgs,p_confirmation:body.confirmacao_ajuste_conjunto} : body.aula_conjunta ? {...jointArgs,p_confirm:body.aula_conjunta} : body.proposal_year_id ? {p_escola_id:escolaId,p_year:body.proposal_year_id,p_turma:turmaId,p_matrix:cursoMatrizId,p_professor:professorId} : {
          p_escola_id: escolaId,
          p_turma_id: turmaId,
          p_curso_matriz_id: cursoMatrizId,
          p_professor_id: professorId,
          p_horarios: body.horarios ?? null,
          p_planejamento: body.planejamento ?? null,
        }
      ),
      { enabled: canRetryManualAssignment, signal: req.signal },
    )

    if (confirmationStarted !== null) {
      observeJointRpc('apply', confirmationStarted, rpcErr ? (rpcErr.code || 'unknown') : undefined)
    }

    if (rpcErr) {
      const msg = rpcErr.message || 'Falha ao atribuir professor'
      if (body.confirmacao_ajuste_conjunto) {
        emitObs('error',409,{error_code:'JOINT_REPAIR_NOT_APPLIED',rpc_code:rpcErr.code})
        return NextResponse.json({ok:false,code:'TIMETABLE_CONFLICT',
          error:'O ajuste já não pode ser aplicado. Actualize o quadro e tente novamente.',requestId},{status:rpcErr.code==='42501'?403:409,headers})
      }
      if (isTeacherAssignmentBusy(rpcErr)) {
        emitObs('error', 409, { error_code: 'TEACHER_ASSIGNMENT_BUSY', rpc_code: rpcErr.code })
        return NextResponse.json({ ok: false, code: 'TEACHER_ASSIGNMENT_BUSY',
          error: 'Há outra alteração em curso no horário. Tente novamente em instantes.', requestId }, { status: 409, headers })
      }
      const status =
        (rpcErr.code==='40001' || rpcErr.code==='PT409') ? 409 : rpcErr.code==='42501' ? 403 :
        msg.includes('NOT_FOUND')
          ? 404
          : msg.includes('SKILL_MISMATCH') || msg.includes('TURNO_MISMATCH') || msg.includes('QUADRO_CONFLICT') || msg.includes('ALREADY_ASSIGNED') || msg.includes('ANO_INCOMPATIVEL') || msg.includes('ANO_INATIVO')
            ? 409
            : msg.includes('INVALID_INPUT')
            ? 400
            : 400
      emitObs('error', status, {
        error_code: 'ASSIGN_RPC_ERROR',
        rpc_code: rpcErr.code,
        professor_id: professorId,
      })
      const errorMessage = msg.includes('PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED')
        ? 'Esta disciplina já está no horário. Atribua pelo quadro de horários para manter os dados sincronizados.'
        : msg.includes("professor ocupado no horário do rascunho") ? "Professor ocupado neste horário. Escolha outro professor ou ajuste o horário da turma. Nenhuma atribuição foi alterada." : /HORARIO_SYNC_CONFLICT|HORARIO_SYNC_STALE|HORARIO_RETRY/.test(msg) ? 'O horário oficial não pode ser sincronizado. Nenhuma atribuição foi alterada.' : msg.includes('TEACHER_PROPOSAL_CHANGED') ? 'A proposta mudou. Actualize as propostas antes de confirmar.' : msg.includes('QUADRO_CONFLICT')
        ? 'O professor já está ocupado nesse horário noutra disciplina ou turma.'
        : msg.includes('ALREADY_ASSIGNED')
          ? 'O professor actual mudou. Actualize a turma antes de continuar.'
          : msg.includes('ANO_INCOMPATIVEL') || msg.includes('ANO_INATIVO')
            ? 'A disciplina não pertence ao ano lectivo activo.'
            : 'Não foi possível atribuir o professor.'
      const isTimetableConflict = /HORARIO_SYNC_CONFLICT|QUADRO_CONFLICT|^HORARIO_CONFLICT/.test(msg)
      const joint = isTimetableConflict && !body.aula_conjunta ? await readJoint() : null
      return NextResponse.json({ ok: false, error: msg.includes('JOINT_ASSIGNMENT_CHANGED')
        ? 'O horário mudou. Volte a escolher o professor.' : errorMessage,
        ...(isTimetableConflict || msg.includes('JOINT_ASSIGNMENT_CHANGED') ? { code: 'TIMETABLE_CONFLICT' } : {}),
        ...await presentOptions(joint), requestId }, { status, headers })
    }

    const rpcRow = (body.confirmacao_ajuste_conjunto ? rpcRows?.assignment : Array.isArray(rpcRows) ? rpcRows[0] : rpcRows) as
      | { mode?: string; professor_profile_id?: string | null; carga_atual?: number | null; carga_maxima?: number | null }
      | null
    const professorProfileId = rpcRow?.professor_profile_id ?? null
    if (professorProfileId && rpcRow?.mode === 'created') {
      await dispatchProfessorNotificacao({
        escolaId,
        key: 'TURMA_ATRIBUIDA',
        params: {
          turmaNome: (turmaQ as { nome?: string | null } | null)?.nome ?? null,
          actionUrl: `/professor/turmas/${turmaId}`,
        },
        recipientIds: [professorProfileId],
        actorId: user.id,
        actorRole: actorRole ?? 'secretaria',
        agrupamentoTTLHoras: 12,
      }).catch(() => console.warn({ event: 'academico.atribuir_professor_turma', request_id: requestId, error_code: 'NOTIFICATION_FAILED' }))
    }
    emitObs('success', 200, {
      mode: rpcRow?.mode ?? 'updated',
      professor_id: professorId,
    })
    return NextResponse.json({
      ok: true,
      mode: rpcRow?.mode ?? 'updated',
      carga_atual: rpcRow?.carga_atual ?? null,
      carga_maxima: rpcRow?.carga_maxima ?? null,
    }, { headers })
  } catch (e) {
    console.error({ event: 'academico.atribuir_professor_turma', request_id: requestId, error_code: 'UNEXPECTED_ERROR', duration_ms: Date.now() - startedAt })
    return NextResponse.json({ ok: false, error: 'Não foi possível atribuir o professor.', requestId }, { status: 500, headers })
  }
}
