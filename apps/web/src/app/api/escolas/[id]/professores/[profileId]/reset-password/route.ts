import 'server-only'
import { randomInt, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { hasPermission, normalizePapel } from '@/lib/permissions'
import { recordAuditServer } from '@/lib/audit'
import { readPedagogicalTeacherProfile } from '@/lib/professores/pedagogical-profile.server'

const ids = z.object({ id: z.string().uuid(), profileId: z.string().uuid() })
const allowed = new Set(['admin','admin_escola','staff_admin','staff','administrador','gestor','admin_financeiro','admin_secretaria','admin_secretario'])
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
})

function generateStrongPassword() {
  const groups = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz','0123456789','!@#$%^&*()-_=+']
  const all = groups.join('')
  const pick = (s: string) => s[randomInt(s.length)]
  const chars = groups.map(pick)
  while (chars.length < 16) chars.push(pick(all))
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string; profileId: string }> }) {
  const requestId = randomUUID()
  const fail = (status: number, code: string, error: string) => {
    console.warn('TEACHER_PASSWORD_RESET_FAILED', { requestId, code, status })
    return NextResponse.json({ ok: false, error, code, requestId }, {
      status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Correlation-ID': requestId },
    })
  }
  try {
    if (req.headers.get('origin') !== new URL(req.url).origin) return fail(403, 'RESET_ORIGIN_FORBIDDEN', 'Pedido não autorizado.')
    const parsed = ids.safeParse(await context.params)
    if (!parsed.success) return fail(400, 'RESET_INVALID_INPUT', 'Dados inválidos.')
    const { id: escolaId, profileId } = parsed.data
    const s = await createRouteClient()
    const { data: auth, error: authError } = await s.auth.getUser()
    const actor = auth.user
    if (authError || !actor) return fail(401, 'RESET_NOT_AUTHENTICATED', 'Não autenticado.')
    if (actor.id === profileId) return fail(403, 'RESET_SELF_FORBIDDEN', 'Altere a senha no menu da sua conta.')
    const authorize = async () => {
      const [live, rotation, membership] = await Promise.all([
        s.rpc('klasse_auth_session_live'),
        s.rpc('klasse_password_rotation_status'),
        s.from('escola_users').select('papel,role').eq('escola_id', escolaId).eq('user_id', actor.id).eq('tenant_type','k12').maybeSingle(),
      ])
      const raw = String(membership.data?.papel ?? membership.data?.role ?? '').trim().toLowerCase()
      if(raw==='diretor_pedagogico' && !membership.error){
        const dp=await readPedagogicalTeacherProfile(s as any,escolaId,profileId)
        return dp.status==='OK' && dp.teacher?.user_id===profileId && dp.credentials_allowed===true
      }
      return !live.error && live.data === true && !rotation.error && rotation.data?.required === false &&
        rotation.data?.session_stale === false && !membership.error && allowed.has(raw) && hasPermission(normalizePapel(raw), 'editar_usuario')
    }
    if (!await authorize()) return fail(403, 'RESET_ACTOR_FORBIDDEN', 'Sem permissão para redefinir a senha.')
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return fail(503, 'RESET_IDENTITY_UNAVAILABLE', 'Serviço de identidade indisponível.')
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    const [target, teacher, memberships, school, account, actorProfile] = await Promise.all([
      admin.from('profiles').select('nome,email,email_auth,email_real,role,global_role,escola_id,deleted_at').eq('user_id',profileId).maybeSingle(),
      admin.from('teachers').select('id').eq('escola_id',escolaId).eq('profile_id',profileId).maybeSingle(),
      admin.from('escola_users').select('escola_id,papel,tenant_type').eq('user_id',profileId).limit(2),
      admin.from('escolas').select('id').eq('id',escolaId).eq('tenant_type','k12').maybeSingle(),
      admin.auth.admin.getUserById(profileId),
      admin.from('profiles').select('deleted_at').eq('user_id',actor.id).maybeSingle(),
    ])
    const profile = target.data
    const user = account.data?.user
    const email = user?.email?.trim().toLowerCase()
    if (target.error || teacher.error || memberships.error || school.error || account.error || actorProfile.error) {
      return fail(503, 'RESET_IDENTITY_LOOKUP_FAILED', 'Não foi possível verificar a identidade. Solicite a verificação antes de repetir.')
    }
    if (!actorProfile.data || actorProfile.data.deleted_at || !teacher.data || !school.data ||
      !profile || profile.deleted_at || !['professor','encarregado'].includes(profile.role ?? '') || profile.escola_id !== escolaId ||
      !['','guest'].includes(profile.global_role ?? 'guest') || memberships.data?.length !== 1 ||
      memberships.data[0].escola_id !== escolaId || memberships.data[0].papel !== 'professor' || memberships.data[0].tenant_type !== 'k12' ||
      user?.id !== profileId || !email || email !== (profile.email_auth || profile.email || '').trim().toLowerCase() ||
      !user.email_confirmed_at || (user.banned_until && Date.parse(user.banned_until) > Date.now())) {
      return fail(409, 'RESET_TEACHER_IDENTITY_UNCONFIRMED', 'Não foi possível confirmar uma conta docente exclusiva desta escola. Solicite a verificação ao Super Admin.')
    }
    if (!['professor','encarregado'].includes(String(user.app_metadata?.role ?? 'professor')) ||
        !['','guest'].includes(String(user.app_metadata?.global_role ?? 'guest'))) {
      return fail(409, 'RESET_TEACHER_AUTH_ROLE_CONFLICT', 'A conta possui outro papel de acesso. Solicite a verificação ao Super Admin.')
    }
    const eligibility = await admin.rpc('klasse_teacher_credentials_target_v1', { p_school: escolaId, p_user: profileId })
    if (eligibility.error) return fail(503, 'RESET_IDENTITY_AUTHORITY_UNAVAILABLE', 'Não foi possível confirmar a identidade exclusiva.')
    if (eligibility.data !== true) return fail(409, 'RESET_TEACHER_SHARED_IDENTITY', 'A conta possui outro vínculo ou uma identidade por reconciliar. Solicite a verificação ao Super Admin.')
    const ready = await admin.rpc('klasse_admin_password_assignment_status_v1', { p_user_id: profileId, p_generation: null })
    if (ready.error || ready.data !== true) return fail(503, 'RESET_AUTHORITY_UNAVAILABLE', 'Configuração de segurança indisponível.')
    if (!await authorize()) return fail(403, 'RESET_ACTOR_REVALIDATION_FAILED', 'Sessão ou permissão inválida.')
    const generation = randomUUID()
    const tempPassword = generateStrongPassword()
    const updated = await admin.auth.admin.updateUserById(profileId, {
      password: tempPassword,
      app_metadata: {
        password_admin_assignment_id: generation,
        password_admin_assignment_scope: 'teacher',
        password_admin_assignment_required: true,
        password_admin_assignment_actor: actor.id,
        password_admin_assignment_school: escolaId,
      },
      user_metadata: { must_change_password: true },
    })
    if (updated.error) return fail(409, 'RESET_AUTH_WRITE_FAILED', 'Não foi possível redefinir a senha.')
    const confirmed = await admin.rpc('klasse_admin_password_assignment_status_v1', { p_user_id: profileId, p_generation: generation })
    if (confirmed.error || confirmed.data !== true) return fail(503, 'RESET_GENERATION_UNCONFIRMED', 'Redefinição não confirmada. Solicite a verificação antes de repetir.')
    await recordAuditServer({ escolaId, portal: 'admin_escola', acao: 'PROFESSOR_SENHA_REDEFINIDA', entity: 'teachers',
      entityId: teacher.data.id, details: { actor_id: actor.id, generation, request_id: requestId, must_change_password: true } }).catch(() => null)
    // Mail is not a prerequisite for returning the confirmed credential.
    return reply(200, { ok: true, requestId, email, senha_temp: tempPassword, mustChange: true,
      deliveryStatus: 'manual', emailStatus: { attempted: false, ok: false } })
  } catch {
    return fail(503, 'RESET_UNEXPECTED_FAILURE', 'Não foi possível confirmar a redefinição. Verifique o acesso antes de repetir.')
  }
}
