import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isTeacherBiValid, normalizeTeacherBi } from '@/lib/escola/teacher-bi'
import { createRouteClient } from '@/lib/supabase/route-client'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTeacherManage } from '@/lib/escola/disciplinas'
import { readInstitutionalAuthority } from '@/lib/institutional-access/authority.server'
import { readPedagogicalTeacherProfile } from '@/lib/professores/pedagogical-profile.server'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { POST as dispatchAuthAdminJob } from '@/app/api/jobs/auth-admin/route'
import { recordAuditServer } from '@/lib/audit'

const UUID = z.string().uuid()
const BodySchema = z.object({
  email: z.string().trim().email().max(254).optional(),
  email_atual: z.string().trim().email().max(254).optional(),
  profile_revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  nome_completo: z.string().trim().min(3, 'Informe o nome completo').max(160),
  genero: z.enum(['M', 'F']),
  data_nascimento: z.string().trim().nullable().optional(),
  numero_bi: z.string().nullish().refine(isTeacherBiValid, 'Informe um BI válido de 14 caracteres ou deixe em branco').transform(normalizeTeacherBi),
  telefone_principal: z.string().trim().max(40).nullable().optional(),
  habilitacoes: z.enum(['Ensino Médio', 'Bacharelato', 'Licenciatura', 'Mestrado', 'Doutoramento']),
  area_formacao: z.string().trim().max(200).nullable().optional(),
  vinculo_contratual: z.enum(['Efetivo', 'Colaborador', 'Eventual']),
  carga_horaria_maxima: z.number().int().positive().max(100),
  carga_lectiva_unidade: z.enum(['tempos','minutos']).optional(),
  carga_lectiva_limite: z.number().int().positive().max(10080).optional(),
  carga_contratual_minutos: z.number().int().positive().max(10080).nullable().optional(),
  turnos_disponiveis: z.array(z.enum(['Manhã', 'Tarde', 'Noite'])).max(3).default([]),
  disciplinas_habilitadas: z.array(UUID).max(200).default([]),
  is_diretor_turma: z.boolean().default(false),
}).strict().superRefine((v, ctx) => {
  if (v.carga_lectiva_unidade === undefined && (v.carga_lectiva_limite !== undefined || v.carga_contratual_minutos !== undefined)
    || v.carga_lectiva_unidade !== undefined && (v.carga_lectiva_limite === undefined
      || (v.carga_lectiva_unidade === 'tempos' && v.carga_lectiva_limite > 100)
      || (v.carga_lectiva_unidade === 'minutos' && v.carga_contratual_minutos != null && v.carga_lectiva_limite > v.carga_contratual_minutos))) {
    ctx.addIssue({ code: 'custom', path: ['carga_lectiva_limite'], message: 'Informe uma carga lectiva válida e compatível com o contrato.' })
  }
})

export async function GET(_req: NextRequest, context: {params:Promise<{id:string;profileId:string}>}) {
  const {id,profileId}=await context.params
  const reply=(body:Record<string,unknown>,status:number)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
  if(!UUID.safeParse(id).success || !UUID.safeParse(profileId).success) return reply({ok:false,error:'Identificador inválido'},400)
  try {
    const s=await createRouteClient()
    const {data:auth,error}=await s.auth.getUser()
    if(error || !auth.user) return reply({ok:false,error:'Não autenticado'},401)
    if(await resolveEscolaIdForUser(s as any,auth.user.id,id)!==id) return reply({ok:false,error:'Sem acesso a esta escola'},403)
    const result=await readPedagogicalTeacherProfile(s as any,id,profileId)
    if(result.status!=='OK' || result.teacher?.user_id!==profileId) return reply({ok:false,error:'Não foi possível consultar o cadastro.'},result.status==='NOT_FOUND'?404:result.status==='FORBIDDEN'?403:503)
    return reply({ok:true,teacher:result.teacher,credentials_allowed:result.credentials_allowed===true},200)
  } catch {return reply({ok:false,error:'Não foi possível consultar o cadastro.'},503)}
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string; profileId: string }> }) {
  const { id: escolaId, profileId } = await context.params
  const requestId = randomUUID()
  const conflict = (code: string, error: string, status = 409) => {
    console.warn({ event: 'academico.professor_update', request_id: requestId, error_code: code, http_status: status })
    return NextResponse.json({ ok: false, error, code, requestId }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  }
  if (!UUID.safeParse(escolaId).success || !UUID.safeParse(profileId).success) {
    return NextResponse.json({ ok: false, error: 'Identificador inválido' }, { status: 400 })
  }

  const parse = BodySchema.safeParse(await req.json().catch(() => null))
  if (!parse.success) {
    return NextResponse.json({ ok: false, error: parse.error.issues[0]?.message || 'Dados inválidos' }, { status: 400 })
  }
  const body = parse.data
  const uniqueSkills = [...new Set(body.disciplinas_habilitadas)]
  let emailUpdated = false
  try {
    const supabase = await createRouteClient()
    const { data: auth } = await supabase.auth.getUser()
    const actorId = auth?.user?.id
    if (!actorId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const resolved = await resolveEscolaIdForUser(supabase as any, actorId, escolaId)
    if (resolved !== escolaId) {
      return NextResponse.json({ ok: false, error: 'Sem acesso a esta escola' }, { status: 403 })
    }
    const authority = await readInstitutionalAuthority(supabase as any, escolaId, actorId)
    const pedagogical = authority?.membershipRole === 'diretor_pedagogico'
    if (pedagogical) {
      const result = await readPedagogicalTeacherProfile(supabase as any, escolaId, profileId, body.numero_bi ?? null, uniqueSkills)
      if (result.status !== 'OK' || result.teacher?.user_id !== profileId) {
        const errors:Record<string,[number,string]> = {
          FORBIDDEN:[403,'Sem permissão para editar professores'],NOT_FOUND:[404,'Professor não encontrado nesta escola'],
          INVALID_SKILLS:[409,'Uma das disciplinas selecionadas não pertence à escola.'],
          BI_ALREADY_REGISTERED:[409,'Já existe um professor com este BI nesta escola.'],
          INVALID_BI:[400,'Informe um BI válido.'],
        }
        const [status,message]=errors[result.status] ?? [503,'Não foi possível validar o cadastro.']
        return conflict(result.status,message,status)
      }
      if(!body.profile_revision || !result.teacher.profile_revision || body.profile_revision!==result.teacher.profile_revision) return conflict('TEACHER_STALE','O cadastro foi alterado. Reabra o professor antes de guardar.')
      if(body.email && body.email.toLowerCase()!==result.teacher.email.toLowerCase() && !result.credentials_allowed)
        return conflict('EMAIL_SHARED_IDENTITY','Esta conta possui outro vínculo ou uma identidade por reconciliar. O e-mail de acesso está protegido.')
    } else {
      const permission = await authorizeTeacherManage(supabase as any, escolaId, actorId)
      if (!permission.allowed) return NextResponse.json({ ok: false, error: 'Sem permissão para editar professores' }, { status: 403 })
    }

    // Reject missing targets and invalid school skills before the non-transactional
    // Auth email step. The final RPC revalidates all relations under its DB lock.
    if (!pedagogical) {
      const { data: target, error: targetError } = await supabase.from('teachers')
        .select('id').eq('escola_id', escolaId).eq('profile_id', profileId).maybeSingle()
      if (targetError) return NextResponse.json({ ok: false, error: 'Não foi possível validar o professor' }, { status: 500 })
      if (!target) return NextResponse.json({ ok: false, error: 'Professor não encontrado nesta escola' }, { status: 404 })
      if (uniqueSkills.length) {
        const { data: validSkills, error: skillsError } = await supabase.from('disciplinas_catalogo')
          .select('id').eq('escola_id', escolaId).in('id', uniqueSkills)
        if (skillsError) return NextResponse.json({ ok: false, error: 'Não foi possível validar as disciplinas' }, { status: 500 })
        if (validSkills?.length !== uniqueSkills.length) {
          return conflict('INVALID_SKILLS', 'Uma das disciplinas selecionadas não pertence à escola.')
        }
      }

      if (body.numero_bi) {
        const { data: duplicate, error: biError } = await supabase.from('teachers')
          .select('id').eq('escola_id', escolaId).eq('numero_bi', body.numero_bi)
          .neq('profile_id', profileId).limit(1)
        if (biError) return NextResponse.json({ ok: false, error: 'Não foi possível validar o BI.' }, { status: 503 })
        if (duplicate?.length) return conflict('BI_ALREADY_REGISTERED', 'Já existe um professor com este BI nesta escola.')
      }

    }

    // E-mail de acesso pertence ao Auth, não à tabela operacional.
    // Auth + espelho do perfil são atómicos. Nunca compensar uma alteração de
    // identidade com uma segunda escrita que pode desfazer outra operação.
    const newEmail = body.email?.toLowerCase()
    const previousEmail = body.email_atual?.toLowerCase()
    const needsEmailChange = Boolean(newEmail && newEmail !== previousEmail)
    if (needsEmailChange && !previousEmail) {
      return conflict('EMAIL_BASELINE_MISSING', 'Recarregue o professor antes de alterar o e-mail.')
    }
    if (needsEmailChange) {
      try {
        await callAuthAdminJob(req, 'updateTeacherEmail', {
          actorId, escolaId, userId: profileId, email: newEmail, expectedEmail: previousEmail,
        }, dispatchAuthAdminJob)
        emailUpdated = true
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Falha ao alterar e-mail'
        if (message.includes('EMAIL_SHARED_IDENTITY')) return conflict('EMAIL_SHARED_IDENTITY', 'Esta conta possui outro vínculo ou uma identidade por reconciliar. O e-mail de acesso está protegido.')
        if (message.includes('EMAIL_STALE')) return conflict('EMAIL_STALE', 'O e-mail foi alterado. Actualize a lista e tente novamente.')
        if (message.includes('EMAIL_IN_USE')) return conflict('EMAIL_IN_USE', 'Este e-mail já pertence a outro utilizador.')
        if (message.includes('EMAIL_RECONCILIATION_REQUIRED')) return conflict('EMAIL_RECONCILIATION_REQUIRED', 'É necessária reconciliação administrativa do e-mail.', 500)
        return conflict('EMAIL_UPDATE_UNCONFIRMED', 'Não foi possível confirmar a alteração do e-mail. Actualize a lista antes de repetir.', 503)
      }
    }

    // A RPC atualiza dados pessoais e competências numa única transação.
    const { error } = await (supabase as any).rpc('update_teacher_details_atomic', {
      p_escola_id: escolaId,
      p_profile_id: profileId,
      p_details: {
        ...body,
        email: undefined,
        email_atual: undefined,
        data_nascimento: body.data_nascimento || null,
        numero_bi: body.numero_bi || null,
        disciplinas_habilitadas: undefined,
      },
      p_skill_ids: uniqueSkills,
    })

    if (error) {
      if (emailUpdated) {
        return conflict('EMAIL_UPDATED_DETAILS_FAILED', 'O e-mail de acesso foi actualizado, mas os restantes dados não foram guardados. Reabra o cadastro para continuar.')
      }
      const msg = String(error.message || '')
      const status = msg.includes('FORBIDDEN') ? 403
        : msg.includes('NOT_FOUND') ? 404
        : error.code === '23505' || msg.includes('INVALID_SKILLS') ? 409 : 400
      if (msg.includes('UPDATE_TEACHER_STALE')) return conflict('TEACHER_STALE','O cadastro foi alterado. Reabra o professor antes de guardar.')
      if (msg.includes('INVALID_SKILLS')) return conflict('INVALID_SKILLS', 'Uma das disciplinas selecionadas já não pertence à escola.')
      if (error.code === '23505' && msg.includes('teachers_escola_numero_bi_uidx')) return conflict('BI_ALREADY_REGISTERED', 'Já existe um professor com este BI nesta escola.')
      if (status === 409) return conflict('TEACHER_UPDATE_CONFLICT', 'Os dados do professor conflituam com outro registo. Actualize a lista.')
      return conflict(status === 403 ? 'FORBIDDEN' : status === 404 ? 'TEACHER_NOT_FOUND' : 'TEACHER_UPDATE_REJECTED', 'Não foi possível guardar os dados do professor.', status)
    }

    await recordAuditServer({
      escolaId, portal: 'admin_escola', acao: 'PROFESSOR_ATUALIZADO',
      entity: 'teachers', entityId: profileId,
      details: { email_alterado: needsEmailChange, actor_id: actorId },
    })
    return NextResponse.json({ ok: true }, {headers:{"Cache-Control":"private, no-store"}})
  } catch (error) {
    if (emailUpdated) return conflict('EMAIL_UPDATED_DETAILS_FAILED', 'O e-mail de acesso foi actualizado. Confirme os restantes dados antes de repetir.')
    return conflict('TEACHER_UPDATE_UNCONFIRMED', 'Não foi possível confirmar a actualização. Actualize a lista antes de repetir.', 500)
  }
}
