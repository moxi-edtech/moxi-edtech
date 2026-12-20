import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isTeacherBiValid, normalizeTeacherBi } from '@/lib/escola/teacher-bi'
import { createRouteClient } from '@/lib/supabase/route-client'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { hasPermission, normalizePapel } from '@/lib/permissions'
import { sanitizeEmail } from '@/lib/sanitize'
import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '~types/supabase'
import { markTemporaryPassword } from '@/lib/auth/temporary-password'
import { isNewTeacherIdentity, isDuplicateTeacherEmail } from '@/lib/professores/provisioning-identity'
import { randomInt, randomUUID } from 'node:crypto'
import { recordAuditServer } from '@/lib/audit'
import { readInstitutionalAuthority } from '@/lib/institutional-access/authority.server'
import { pedagogicalTeacherRegistrationPreflight } from '@/lib/institutional-access/teacher-registration-release.server'
import { buildCredentialsEmail, sendMail } from '@/lib/mailer'

const TurnosSchema = z.enum(['Manhã', 'Tarde', 'Noite'])

const BodySchema = z.object({
  nome_completo: z.string().trim().min(1),
  genero: z.enum(['M', 'F']),
  data_nascimento: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
    const d = new Date(v + 'T00:00:00Z')
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v && v <= new Date().toISOString().slice(0, 10)
  }, 'Informe uma data de nascimento válida'),
  numero_bi: z.string().nullish().refine(isTeacherBiValid, 'Informe um BI válido de 14 caracteres ou deixe em branco').transform(normalizeTeacherBi),
  email: z.string().email(),
  telefone_principal: z.string().trim().nullable().optional(),
  habilitacoes: z.enum(['Ensino Médio', 'Bacharelato', 'Licenciatura', 'Mestrado', 'Doutoramento']),
  area_formacao: z.string().trim().nullable().optional(),
  vinculo_contratual: z.enum(['Efetivo', 'Colaborador', 'Eventual']),
  carga_horaria_maxima: z.number().int().positive().max(100),
  carga_lectiva_unidade: z.enum(['tempos', 'minutos']).optional(),
  carga_lectiva_limite: z.number().int().positive().max(10080).optional(),
  carga_contratual_minutos: z.number().int().positive().max(10080).nullable().optional(),
  turnos_disponiveis: z.array(TurnosSchema).default([]),
  disciplinas_habilitadas: z.array(z.string().uuid()).max(200).default([]),
  is_diretor_turma: z.boolean().default(false),
}).superRefine((body, ctx) => {
  const unit = body.carga_lectiva_unidade
  const limit = body.carga_lectiva_limite
  const contract = body.carga_contratual_minutos
  if ((unit === undefined) !== (limit === undefined) || (unit === undefined && contract != null)) {
    ctx.addIssue({ code: 'custom', path: ['carga_lectiva_limite'], message: 'Informe a unidade e o limite lectivo.' })
  }
  if (unit === 'tempos' && limit !== undefined && limit > 100) {
    ctx.addIssue({ code: 'custom', path: ['carga_lectiva_limite'], message: 'Limite máximo de 100 tempos.' })
  }
  if (unit === 'minutos' && limit !== undefined && contract != null && limit > contract) {
    ctx.addIssue({ code: 'custom', path: ['carga_lectiva_limite'], message: 'O limite lectivo não pode exceder a carga contratual.' })
  }
})

const generateStrongPassword = (len = 12) => {
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const lower = 'abcdefghijklmnopqrstuvwxyz'
  const nums = '0123456789'
  const special = '!@#$%^&*()-_=+[]{};:,.?'
  const all = upper + lower + nums + special
  const pick = (s: string) => s[randomInt(s.length)]
  let pwd = pick(upper) + pick(lower) + pick(nums) + pick(special)
  for (let i = pwd.length; i < len; i++) pwd += pick(all)
  const chars = pwd.split('')
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await context.params
  const startedAt = Date.now()
  const requestId = randomUUID()
  let obsEscolaId: string | null = null
  let pendingUserId: string | null = null

  try {
    const json = await req.json()
    const parse = BodySchema.safeParse(json)
    if (!parse.success) {
      return NextResponse.json({ ok: false, error: parse.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }

    const body = parse.data
    const email = sanitizeEmail(body.email)
    const nome = body.nome_completo.trim()

    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const requesterId = userRes?.user?.id
    if (!requesterId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const userEscolaId = await resolveEscolaIdForUser(supabase, requesterId, escolaId)
    obsEscolaId = userEscolaId ?? null
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    const emitObs = (status: 'success' | 'error', httpStatus: number, details: Record<string, unknown> = {}) => {
      const log = { event: 'academico.professor_create', request_id: requestId, escola_id: userEscolaId,
        status, http_status: httpStatus, duration_ms: Date.now() - startedAt, ...details }
      if (status === 'error') console.error(log)
      else console.info(log)
    }

    const { data: live, error: sessionError } = await (supabase as any).rpc('klasse_auth_session_live')
    if (sessionError || live !== true) {
      emitObs('error', 403, { error_code: 'SESSION_NOT_LIVE' })
      return NextResponse.json({ ok: false, error: 'Sessão inválida. Entre novamente.' }, { status: 403 })
    }
    let pedagogicalRegistration = false
    const canCreateTeacher = async () => {
      const { data: vinc, error: membershipError } = await supabase
        .from('escola_users')
        .select('papel, role')
        .eq('user_id', requesterId)
        .eq('escola_id', userEscolaId)
        .eq('tenant_type', 'k12')
        .limit(1)

      const papelReq = normalizePapel(vinc?.[0]?.papel ?? (vinc?.[0] as { role?: string | null } | undefined)?.role)

      // Preserve the existing permission and the installed writer's role boundary.
      const writerRoles = new Set(['admin','admin_escola','staff_admin','staff','administrador','diretor','gestor','admin_financeiro','admin_secretaria','admin_secretario'])
      const rawRole = String(vinc?.[0]?.papel ?? (vinc?.[0] as { role?: string | null } | undefined)?.role ?? '').trim().toLowerCase()
      const authority=await readInstitutionalAuthority(supabase as any,userEscolaId,requesterId)
      if(rawRole==='diretor_pedagogico'||authority?.membershipRole==='diretor_pedagogico'){
        pedagogicalRegistration=true
        return userEscolaId===escolaId && authority?.membershipRole==='diretor_pedagogico' &&
          body.carga_contratual_minutos == null &&
          await pedagogicalTeacherRegistrationPreflight(supabase as any,userEscolaId)==='OK'
      }
      if(pedagogicalRegistration) return false
      let allowed = !membershipError && writerRoles.has(rawRole) && hasPermission(papelReq, 'criar_usuario') && !String(papelReq).startsWith('formacao_')

      if (!allowed) {
        const { data, error } = await supabase
          .from('escola_administradores')
          .select('user_id')
          .eq('escola_id', userEscolaId)
          .eq('user_id', requesterId)
          .limit(1)

        allowed = !error && Boolean(data && data.length > 0)
      }

      return allowed
    }

    if (!await canCreateTeacher()) {
      emitObs('error', 403, { error_code: 'FORBIDDEN' })
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    const disciplinaIds = Array.from(new Set(body.disciplinas_habilitadas || []))
    if(pedagogicalRegistration){
      const result=await pedagogicalTeacherRegistrationPreflight(supabase as any,userEscolaId,body.numero_bi??null,disciplinaIds)
      if(result!=='OK'){
        const status=result==='FORBIDDEN'?403:result==='UNAVAILABLE'?503:result==='INVALID_BI'?400:409
        const error=result==='BI_ALREADY_REGISTERED'?'Já existe um professor com este BI nesta escola.':result==='INVALID_SKILLS'?'Uma disciplina seleccionada não pertence à escola.':result==='INVALID_BI'?'Informe um BI válido.':result==='FORBIDDEN'?'Sem permissão':'Não foi possível validar o cadastro.'
        emitObs('error',status,{error_code:result})
        return NextResponse.json({ok:false,code:result,error},{status})
      }
    } else if (disciplinaIds.length) {
      const { data: skills, error: skillError } = await supabase.from('disciplinas_catalogo')
        .select('id').eq('escola_id', userEscolaId).in('id', disciplinaIds)
      if (skillError) {
        emitObs('error', 503, { error_code: 'SKILLS_CHECK_FAILED' })
        return NextResponse.json({ ok: false, error: 'Não foi possível validar as disciplinas.' }, { status: 503 })
      }
      if (skills?.length !== disciplinaIds.length) {
        emitObs('error', 409, { error_code: 'INVALID_SKILLS' })
        return NextResponse.json({ ok: false, error: 'Uma disciplina selecionada não pertence à escola.' }, { status: 409 })
      }
    }

    // Check the tenant-scoped BI before any Auth side effect. The unique index remains
    // the final authority for concurrent requests.
    if (!pedagogicalRegistration && body.numero_bi) {
      const { data: duplicate, error: biError } = await supabase.from('teachers')
        .select('id').eq('escola_id', userEscolaId).eq('numero_bi', body.numero_bi).limit(1)
      if (biError) {
        emitObs('error', 503, { error_code: 'BI_CHECK_FAILED' })
        return NextResponse.json({ ok: false, code: 'BI_CHECK_FAILED', error: 'Não foi possível validar o BI. Tente novamente.' }, { status: 503 })
      }
      if (duplicate?.length) {
        emitObs('error', 409, { error_code: 'BI_ALREADY_REGISTERED' })
        return NextResponse.json({ ok: false, code: 'BI_ALREADY_REGISTERED', error: 'Já existe um professor com este BI nesta escola.' }, { status: 409 })
      }
    }

    const { data: prof, error: profileError } = pedagogicalRegistration
      ? {data:[],error:null}
      : await supabase.from('profiles').select('user_id').eq('email', email).limit(1)
    if (profileError) {
      emitObs('error', 503, { error_code: 'PROFILE_CHECK_FAILED' })
      return NextResponse.json({ ok: false, code: 'PROFILE_CHECK_FAILED', error: 'Não foi possível validar o e-mail. Tente novamente.' }, { status: 503 })
    }
    const emailConflict = () => {
      emitObs('error', 409, { error_code: 'EMAIL_ALREADY_REGISTERED' })
      return NextResponse.json({ ok: false, code: 'EMAIL_ALREADY_REGISTERED',
        error: 'Já existe uma conta com este e-mail. Verifique o cadastro existente ou solicite a recuperação.' }, { status: 409 })
    }
    if (prof?.length) return emailConflict()

    // The service credential remains server-only. The academic writer below
    // still executes with the authenticated operator's session.
    const { data: liveBeforeCreate, error: liveBeforeCreateError } = await (supabase as any).rpc('klasse_auth_session_live')
    if (liveBeforeCreateError || liveBeforeCreate !== true) {
      emitObs('error', 403, { error_code: 'SESSION_NOT_LIVE' })
      return NextResponse.json({ ok: false, error: 'Sessão inválida. Entre novamente.' }, { status: 403 })
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) {
      emitObs('error', 503, { error_code: 'AUTH_CONFIG_UNAVAILABLE' })
      return NextResponse.json({ ok: false, error: 'Serviço de identidade indisponível.' }, { status: 503 })
    }
    const admin = createClient<Database>(url, key, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
    const { data: actorProfile, error: actorError } = await admin.from('profiles')
      .select('deleted_at').eq('user_id', requesterId).maybeSingle()
    if (actorError || !actorProfile || actorProfile.deleted_at) {
      emitObs('error', 403, { error_code: 'ACTOR_INACTIVE' })
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    if (!await canCreateTeacher()) {
      emitObs('error', 403, { error_code: 'FORBIDDEN' })
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }
    // Auth enforces global uniqueness atomically; never enumerate users.
    const tempPassword = generateStrongPassword(12)
    let userId: string | undefined
    try {
      const { data: created, error: createError } = await admin.auth.admin.createUser(markTemporaryPassword({
        email, password: tempPassword, email_confirm: true,
        user_metadata: { nome, full_name: nome, role: 'encarregado', escola_id: userEscolaId, must_change_password: true },
        app_metadata: { role: 'encarregado', escola_id: userEscolaId, teacher_provisioning_id: requestId },
      }))
      if (createError) {
        if (isDuplicateTeacherEmail(createError)) return emailConflict()
        throw createError
      }
      if (created.user && isNewTeacherIdentity(created.user, { requestId, escolaId: userEscolaId, email })) {
        userId = created.user.id
      }
    } catch (error) {
      if (isDuplicateTeacherEmail(error)) return emailConflict()
      emitObs('error', 503, { error_code: 'AUTH_USER_CREATE_UNCONFIRMED' })
      return NextResponse.json({ ok: false, code: 'AUTH_USER_CREATE_UNCONFIRMED', requestId,
        error: 'Não foi possível confirmar a criação da conta. Solicite a verificação antes de repetir.' }, { status: 503 })
    }
    if (!userId) {
      emitObs('error', 503, { error_code: 'AUTH_USER_CREATE_UNCONFIRMED' })
      return NextResponse.json({ ok: false, code: 'AUTH_USER_CREATE_UNCONFIRMED', requestId,
        error: 'Não foi possível confirmar a criação da conta.' }, { status: 503 })
    }
    pendingUserId = userId

    // Do not perform destructive compensation across an Auth/SQL boundary.
    // Retain the request marker for explicit reconciliation if the writer fails.
    const { data: liveBeforeCommit, error: liveBeforeCommitError } = await (supabase as any).rpc('klasse_auth_session_live')
    if (liveBeforeCommitError || liveBeforeCommit !== true) {
      emitObs('error', 503, { error_code: 'PROF_CREATE_RECONCILIATION_REQUIRED', user_id: userId })
      return NextResponse.json({ ok: false, code: 'PROF_CREATE_RECONCILIATION_REQUIRED', requestId,
        error: 'Sessão terminou durante o cadastro. Solicite a verificação antes de repetir.' }, { status: 503 })
    }

    const { data: rpcData, error: rpcError } = await (supabase as any).rpc(
      'create_or_update_professor_academico',
      {
        p_escola_id: userEscolaId,
        p_user_id: userId,
        p_profile: {
          email,
          nome,
          telefone: body.telefone_principal ?? null,
          role: 'professor',
          provisioning_id: requestId,
        },
        p_teacher: {
          nome_completo: nome,
          genero: body.genero,
          data_nascimento: body.data_nascimento || null,
          numero_bi: body.numero_bi || null,
          telefone_principal: body.telefone_principal || null,
          habilitacoes: body.habilitacoes,
          area_formacao: body.area_formacao || null,
          vinculo_contratual: body.vinculo_contratual,
          carga_horaria_maxima: body.carga_horaria_maxima,
          ...(body.carga_lectiva_unidade !== undefined ? {
            carga_lectiva_unidade: body.carga_lectiva_unidade,
            carga_lectiva_limite: body.carga_lectiva_limite,
            carga_contratual_minutos: body.carga_contratual_minutos ?? null,
          } : {}),
          turnos_disponiveis: body.turnos_disponiveis,
          is_diretor_turma: body.is_diretor_turma,
        },
        p_disciplina_ids: disciplinaIds,
      }
    )

    if (rpcError) {
      const dbCode = String(rpcError.code ?? '')
      emitObs('error', 503, { error_code: 'PROF_CREATE_RECONCILIATION_REQUIRED', db_code: dbCode, user_id: userId })
      return NextResponse.json({ ok: false, code: 'PROF_CREATE_RECONCILIATION_REQUIRED', requestId,
        error: 'Cadastro não confirmado. É necessária uma verificação antes de repetir.' }, { status: 503 })
    }

    const result = rpcData as { ok?: boolean; teacher_id?: string | null } | null
    const teacherId = result?.ok === true ? result.teacher_id ?? null : null
    if (!teacherId) {
      emitObs('error', 503, { error_code: 'PROF_CREATE_RECONCILIATION_REQUIRED', user_id: userId })
      return NextResponse.json({ ok: false, code: 'PROF_CREATE_RECONCILIATION_REQUIRED', requestId, error: 'Cadastro não confirmado. Solicite a verificação.' }, { status: 503 })
    }
    pendingUserId = null

    const origin = new URL(req.url).origin
    const loginUrl = (process.env.KLASSE_AUTH_URL?.trim() || `${origin}/login`).replace(/\/$/, '')
    const { data: escolaInfo } = await supabase
      .from('escolas')
      .select('nome')
      .eq('id', userEscolaId)
      .maybeSingle()
    const escolaNome = String((escolaInfo as { nome?: string | null } | null)?.nome ?? 'sua escola')

    let emailStatus: {
      attempted: boolean
      ok: boolean
      kind?: 'credentials' | 'invite'
      error?: string | null
    } = { attempted: false, ok: false }

    try {
      const mail = buildCredentialsEmail({
        nome, email, senha_temp: tempPassword, escolaNome, loginUrl,
      })
      const sent = await sendMail({
        to: email, subject: mail.subject, html: String(mail.html), text: String(mail.text),
      })
      emailStatus = { attempted: true, ok: sent.ok, kind: 'credentials', error: sent.ok ? null : 'Falha no envio de credenciais' }
      if (!sent.ok) emitObs('error', 200, { error_code: 'CREDENTIALS_DELIVERY_FAILED', teacher_id: teacherId })
    } catch {
      emailStatus = { attempted: true, ok: false, kind: 'credentials', error: 'Falha no envio de credenciais' }
      emitObs('error', 200, { error_code: 'CREDENTIALS_DELIVERY_FAILED', teacher_id: teacherId })
    }

    try {
      await recordAuditServer({
        escolaId: userEscolaId, portal: 'admin_escola', acao: 'PROFESSOR_CRIADO',
        entity: 'teachers', entityId: teacherId, details: { actor_id: requesterId, request_id: requestId },
      })
    } catch {
      emitObs('error', 200, { error_code: 'PROF_CREATE_AUDIT_DELIVERY_FAILED', teacher_id: teacherId })
    }

    emitObs('success', 200, { teacher_id: teacherId, user_created: true })

    return NextResponse.json({
      ok: true,
      userId,
      teacherId,
      senha_temp: tempPassword,
      email,
      registrationStatus: 'completed',
      deliveryStatus: emailStatus.ok ? 'accepted' : 'unconfirmed',
      emailStatus,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    console.error({ event: 'academico.professor_create', request_id: requestId, escola_id: obsEscolaId,
      error_code: pendingUserId ? 'PROF_CREATE_RECONCILIATION_REQUIRED' : 'UNHANDLED_EXCEPTION',
      user_id: pendingUserId, duration_ms: Date.now() - startedAt })
    return NextResponse.json({ ok: false, requestId, code: pendingUserId ? 'PROF_CREATE_RECONCILIATION_REQUIRED' : 'UNHANDLED_EXCEPTION',
      error: pendingUserId ? 'Cadastro não confirmado. Solicite a verificação.' : 'Não foi possível concluir a operação.' }, { status: pendingUserId ? 503 : 500 })
  }
}
