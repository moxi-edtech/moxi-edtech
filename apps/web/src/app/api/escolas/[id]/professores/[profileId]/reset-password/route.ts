import 'server-only'
import { randomInt, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { hasPermission, normalizePapel } from '@/lib/permissions'
import { recordAuditServer } from '@/lib/audit'
import { sendMail } from '@/lib/mailer'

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
  try {
    if (req.headers.get('origin') !== new URL(req.url).origin) return reply(403, { ok: false, error: 'Pedido não autorizado.' })
    const parsed = ids.safeParse(await context.params)
    if (!parsed.success) return reply(400, { ok: false, error: 'Dados inválidos.' })
    const { id: escolaId, profileId } = parsed.data
    const s = await createRouteClient()
    const { data: auth, error: authError } = await s.auth.getUser()
    const actor = auth.user
    if (authError || !actor) return reply(401, { ok: false, error: 'Não autenticado.' })
    if (actor.id === profileId) return reply(403, { ok: false, error: 'Altere a senha no menu da sua conta.' })
    const authorize = async () => {
      const [live, rotation, membership] = await Promise.all([
        s.rpc('klasse_auth_session_live'),
        s.rpc('klasse_password_rotation_status'),
        s.from('escola_users').select('papel,role').eq('escola_id', escolaId).eq('user_id', actor.id).eq('tenant_type','k12').maybeSingle(),
      ])
      const raw = String(membership.data?.papel ?? membership.data?.role ?? '').trim().toLowerCase()
      return !live.error && live.data === true && !rotation.error && rotation.data?.required === false &&
        rotation.data?.session_stale === false && !membership.error && allowed.has(raw) && hasPermission(normalizePapel(raw), 'editar_usuario')
    }
    if (!await authorize()) return reply(403, { ok: false, error: 'Sem permissão para redefinir a senha.' })
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return reply(503, { ok: false, error: 'Serviço de identidade indisponível.' })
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
    if (target.error || teacher.error || memberships.error || school.error || account.error || actorProfile.error ||
      !actorProfile.data || actorProfile.data.deleted_at || !teacher.data || !school.data ||
      !profile || profile.deleted_at || profile.role !== 'professor' || profile.escola_id !== escolaId ||
      !['','guest'].includes(profile.global_role ?? 'guest') || memberships.data?.length !== 1 ||
      memberships.data[0].escola_id !== escolaId || memberships.data[0].papel !== 'professor' || memberships.data[0].tenant_type !== 'k12' ||
      user?.id !== profileId || !email || email !== (profile.email_auth || profile.email || '').trim().toLowerCase() ||
      !user.email_confirmed_at || (user.banned_until && Date.parse(user.banned_until) > Date.now())) {
      return reply(409, { ok: false, error: 'Não foi possível confirmar uma conta docente exclusiva desta escola. Solicite a verificação ao Super Admin.' })
    }
    const ready = await admin.rpc('klasse_admin_password_assignment_status_v1', { p_user_id: profileId, p_generation: null })
    if (ready.error || ready.data !== true) return reply(503, { ok: false, error: 'Configuração de segurança indisponível.' })
    if (!await authorize()) return reply(403, { ok: false, error: 'Sessão ou permissão inválida.' })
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
    if (updated.error) return reply(409, { ok: false, error: 'Não foi possível redefinir a senha.' })
    const confirmed = await admin.rpc('klasse_admin_password_assignment_status_v1', { p_user_id: profileId, p_generation: generation })
    if (confirmed.error || confirmed.data !== true) return reply(503, { ok: false, error: 'Redefinição não confirmada. Solicite a verificação antes de repetir.' })
    await recordAuditServer({ escolaId, portal: 'admin_escola', acao: 'PROFESSOR_SENHA_REDEFINIDA', entity: 'teachers',
      entityId: teacher.data.id, details: { actor_id: actor.id, generation, must_change_password: true } }).catch(() => null)
    // Never send the credential by email. The authorized operator receives it once.
    let emailStatus = { attempted: false, ok: false }
    if ((profile.email_real || profile.email || '').trim().toLowerCase() === email) {
      try {
        const notice = 'A sua senha temporária foi redefinida pela escola. Solicite a nova credencial à administração e altere-a no primeiro acesso.'
        const sent = await sendMail({ to: email, subject: 'Senha redefinida | KLASSE', text: notice, html: '<p>'+notice+'</p>' })
        emailStatus = { attempted: true, ok: sent.ok }
      } catch { emailStatus = { attempted: true, ok: false } }
    }
    return reply(200, { ok: true, email, senha_temp: tempPassword, mustChange: true, emailStatus })
  } catch {
    return reply(503, { ok: false, error: 'Não foi possível confirmar a redefinição. Verifique o acesso antes de repetir.' })
  }
}
