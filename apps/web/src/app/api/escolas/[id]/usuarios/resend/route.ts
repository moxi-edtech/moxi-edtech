import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { requestPasswordRecovery } from "@/lib/auth/recovery-issuer";
import { isRecoveryRateLimited, RECOVERY_RETRY_SECONDS } from "@/lib/auth/recovery-fragment";
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { readPedagogicalTeacherProfile } from '@/lib/professores/pedagogical-profile.server'
import { recordAuditServer } from '@/lib/audit'
import { hasPermission } from '@/lib/permissions'
import { canDirectorGeneralManageRole } from '@/lib/auth/institutional-staff'
import { resolveSchoolStaffAccess } from '@/lib/auth/resolve-school-staff-access'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { POST as dispatchAuthAdminJob } from '@/app/api/jobs/auth-admin/route'

const BodySchema = z.object({ userId: z.string().uuid(), email: z.string().email().optional() })
const normalEmail = (value: unknown) => String(value ?? '').trim().toLowerCase()

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID()
  const respond = (body: Record<string, unknown>, status: number) => NextResponse.json(
    { ...body, requestId }, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Correlation-ID': requestId } })
  const fail = (status: number, code: string, error: string) => {
    console.warn('SCHOOL_ACCESS_RESEND_FAILED', { requestId, code, status })
    return respond({ ok: false, code, error }, status)
  }

  try {
    if (req.headers.get('origin') !== new URL(req.url).origin)
      return fail(403, 'ORIGIN_DENIED', 'Pedido não autorizado.')
    const { id: schoolParam } = await context.params
    const parsed = BodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail(400, 'INVALID_INPUT', 'Seleccione novamente o utilizador.')
    const { userId } = parsed.data
    const s = await createRouteClient()
    const { data: auth, error: authError } = await s.auth.getUser()
    const actor = auth?.user
    if (authError || !actor) return fail(401, 'AUTH_REQUIRED', 'Entre novamente.')
    if (actor.id === userId) return fail(403, 'SELF_DENIED', 'Altere a senha no menu da sua conta.')

    const authorize = async () => {
      const dp = await readPedagogicalTeacherProfile(s as any, schoolParam, userId)
      if(dp.status==='OK' && dp.teacher?.user_id===userId && dp.credentials_allowed===true && dp.teacher.email)
        return {escolaId:schoolParam,teacherEmail:dp.teacher.email}
      const [access, live, rotation] = await Promise.all([
        resolveSchoolStaffAccess(s, actor.id, schoolParam),
        s.rpc('klasse_auth_session_live'),
        s.rpc('klasse_password_rotation_status'),
      ])
      if (!access || live.error || live.data !== true || rotation.error ||
          rotation.data?.required !== false || rotation.data?.session_stale !== false ||
          (!access.globalActor && !hasPermission(access.papel, 'criar_usuario'))) return null
      const { data: target, error } = await s.from('escola_users').select('papel')
        .eq('escola_id', access.escolaId).eq('user_id', userId).maybeSingle()
      if (error || !target || (access.papel === 'admin_financeiro' &&
          (!access.directorGeneral || (target.papel !== 'professor' && !canDirectorGeneralManageRole(target.papel))))) return null
      return {escolaId:access.escolaId,teacherEmail:null}
    }
    const access = await authorize()
    if (!access) return fail(403, 'MEMBERSHIP_DENIED', 'Sem permissão para este utilizador.')
    const { data: profile, error: profileError } = access.teacherEmail
      ? { data:{email:access.teacherEmail,email_auth:access.teacherEmail,email_real:access.teacherEmail,deleted_at:null,role:'professor',global_role:'guest'},error:null }
      : await s.from('profiles').select('email,email_auth,email_real,deleted_at,role,global_role').eq('user_id', userId).maybeSingle()
    if (profileError || !profile || profile.deleted_at)
      return fail(409, 'PROFILE_UNCONFIRMED', 'Não foi possível confirmar a conta.')
    if (['super_admin','global_admin'].some(role => role === profile.role || role === profile.global_role))
      return fail(403, 'TARGET_DENIED', 'Sem permissão para este utilizador.')

    // Exact identity, no first-page listUsers or HTTP self-fetch.
    const result = await callAuthAdminJob(req, 'getUserById', { userId }, dispatchAuthAdminJob) as
      { user?: { id?: string; email?: string; banned_until?: string; app_metadata?: Record<string, unknown> } } | null
    const account = result?.user
    const email = normalEmail(account?.email)
    if (account?.id !== userId || !email || email !== normalEmail(profile.email_auth || profile.email) ||
        email !== normalEmail(profile.email_real || profile.email) ||
        (parsed.data.email && email !== normalEmail(parsed.data.email)))
      return fail(409, 'EMAIL_UNCONFIRMED', 'Confirme o endereço de acesso antes de reenviar.')
    if ((access.teacherEmail && (!['professor','encarregado'].includes(String(account.app_metadata?.role ?? 'professor')) || !['','guest'].includes(String(account.app_metadata?.global_role ?? 'guest')))) ||
        ['super_admin','global_admin'].includes(String(account.app_metadata?.role ?? '')) ||
        (account.banned_until && Date.parse(account.banned_until) > Date.now()))
      return fail(403, 'ACCOUNT_DENIED', 'Não é possível reenviar o acesso desta conta.')

    const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim()
    const key = (process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim()
    if (!url || !key) return fail(503, 'RECOVERY_UNAVAILABLE', 'Serviço de recuperação indisponível.')
    const revalidated = await authorize()
    if (!revalidated || revalidated.escolaId !== access.escolaId || revalidated.teacherEmail !== access.teacherEmail)
      return fail(403, 'ACTOR_REVALIDATION_FAILED', 'Sessão ou permissão inválida.')
    // Same recovery issuer as the Super Admin; no password mutation and no
    // inviteUserByEmail fallback for an account that already exists.
    const sent = await requestPasswordRecovery(email, new URL(req.url).origin, { url, key })
      .catch(() => null)
    const accepted = !!sent && !sent.error
    const rateLimited = isRecoveryRateLimited(sent?.error)
    await recordAuditServer({ escolaId: access.escolaId, portal: 'admin_escola',
      acao: 'USUARIO_REINVITE', entity: 'usuario', entityId: userId,
      details: { request_id: requestId, request_accepted: accepted, outcome: accepted ? 'accepted' : rateLimited ? 'rate_limited' : 'unconfirmed', via: 'supabase_auth', mode: 'recovery' } }).catch(() => null)
    if (!accepted) return rateLimited
      ? fail(429, 'RECOVERY_RATE_LIMITED', 'Já foi solicitado um link recentemente. Aguarde cinco minutos e utilize apenas o link mais recente.')
      : fail(502, 'RECOVERY_NOT_CONFIRMED', 'Não foi possível confirmar o envio. A senha não foi alterada.')
    return respond({ ok: true, emailStatus: { attempted: true, ok: true, kind: 'recovery', via: 'supabase_auth' }, retryAfterSeconds: RECOVERY_RETRY_SECONDS }, 200)
  } catch {
    return fail(503, 'RECOVERY_UNEXPECTED_FAILURE', 'Não foi possível confirmar o reenvio.')
  }
}
