import { isRecoveryRateLimited } from "@/lib/auth/recovery-fragment";
import { requestPasswordRecovery } from "@/lib/auth/recovery-issuer";
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { recordAuditServer } from '@/lib/audit'
import { isSuperAdminRole } from '@/lib/auth/requireSuperAdminAccess'
import { PayloadLimitError, readJsonWithLimit } from '@/lib/http/readJsonWithLimit'

const SUPER_ADMIN_USERS_RESET_PASSWORD_MAX_JSON_BYTES = 64 * 1024
const schema = z.object({
  userId: z.string().uuid(),
  mode: z.literal("identity_recovery").optional(),
  escolaId: z.string().uuid().nullable().optional(),
  password: z.string().max(72).optional(),
  tempPassword: z.string().max(72).optional(),
  mustChange: z.boolean().default(true),
})
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
})
const strong = (pwd: string) => pwd.length >= 8 && new TextEncoder().encode(pwd).length <= 72 &&
  /[A-Z]/.test(pwd) && /[a-z]/.test(pwd) && /\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)

export async function POST(request: Request) {
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) return reply(403, { ok: false, error: 'Pedido não autorizado.' })
    const parsed = schema.safeParse(await readJsonWithLimit(request, { maxBytes: SUPER_ADMIN_USERS_RESET_PASSWORD_MAX_JSON_BYTES }))
    if (!parsed.success) return reply(400, { ok: false, error: 'Dados inválidos.' })
    const { userId, escolaId, mustChange } = parsed.data
    const password = parsed.data.password ?? parsed.data.tempPassword
    if (parsed.data.mode && (process.env.KLASSE_IDENTITY_ADMIN_READ !== "true" || password !== undefined)) return reply(400, { ok: false, error: "Pedido de recuperação inválido." })
    if (password !== undefined && !strong(password)) return reply(400, { ok: false, error: 'A senha deve ter pelo menos 8 caracteres, maiúscula, minúscula, número e símbolo (máximo 72 bytes).' })

    const s = await createRouteClient()
    const { data: sess, error: authError } = await s.auth.getUser()
    const current = sess?.user
    if (authError || !current) return reply(401, { ok: false, error: 'Não autenticado.' })
    const [actor, live, rotation] = await Promise.all([
      s.from('profiles').select('role,deleted_at').eq('user_id', current.id).maybeSingle(),
      s.rpc('klasse_auth_session_live'),
      s.rpc('klasse_password_rotation_status'),
    ])
    if (actor.error || actor.data?.deleted_at || !['super_admin','global_admin'].includes(actor.data?.role ?? '') ||
      live.error || live.data !== true || rotation.error || rotation.data?.required !== false || rotation.data?.session_stale !== false) {
      return reply(403, { ok: false, error: 'Somente Super Admin com sessão válida.' })
    }
    if (parsed.data.mode === "identity_recovery") {
      const rpc = s as unknown as { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }> }
      const result = await rpc.rpc("klasse_identity_admin_profile_context", { p_user: userId })
      const profile = result.data as { user_id?: unknown; formation_link?: unknown; email?: unknown; security?: { auth_present?: unknown } } | null
      if (result.error || profile?.user_id !== userId || profile.formation_link !== false || profile.security?.auth_present !== true || typeof profile.email !== "string")
        return reply(result.error?.code === "42501" ? 403 : 409, { ok: false, error: "Recuperação indisponível para esta identidade." })
    }
    const { data: target, error: targetError } = await s.from('profiles')
      .select('user_id,email,email_auth,email_real,role,global_role,escola_id,current_escola_id,deleted_at')
      .eq('user_id', userId).maybeSingle()
    if (targetError || !target || target.deleted_at) return reply(404, { ok: false, error: 'Utilizador não encontrado.' })
    if (userId === current.id || isSuperAdminRole(target.role) || !['','guest'].includes(target.global_role ?? 'guest'))
      return reply(403, { ok: false, error: 'Esta identidade requer o fluxo de segurança da própria conta.' })
    const school = escolaId ?? target.current_escola_id ?? target.escola_id
    if (!school) return reply(409, { ok: false, error: 'Não foi possível confirmar o vínculo escolar.' })
    const membership = await s.from('escola_users').select('papel').eq('user_id', userId).eq('escola_id', school).maybeSingle()
    if (membership.error || !membership.data?.papel) return reply(409, { ok: false, error: 'Vínculo escolar inválido.' })

    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return reply(503, { ok: false, error: 'Serviço indisponível.' })
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
    const admin = createClient(url, key, options)
    const authTarget = await admin.auth.admin.getUserById(userId)
    const account = authTarget.data?.user
    const email = account?.email?.trim().toLowerCase()
    const expected = (target.email_auth || target.email || '').trim().toLowerCase()
    if (authTarget.error || account?.id !== userId || !email || email !== expected ||
      !account.email_confirmed_at || (account.banned_until && Date.parse(account.banned_until) > Date.now()))
      return reply(409, { ok: false, error: 'Confirme o e-mail e o estado de acesso da conta.' })

    if (password !== undefined) {
      // A new forward-only DB contract must exist BEFORE any password is written.
      const ready = await admin.rpc('klasse_admin_password_assignment_status_v1', { p_user_id: userId, p_generation: null })
      if (ready.error || ready.data !== true) return reply(503, { ok: false, error: 'A configuração de segurança ainda não está disponível.' })
      const generation = randomUUID()
      const updated = await admin.auth.admin.updateUserById(userId, {
        password,
        app_metadata: {
          password_admin_assignment_id: generation,
          password_admin_assignment_scope: 'global',
          password_admin_assignment_required: mustChange,
          password_admin_assignment_actor: current.id,
          password_admin_assignment_school: school,
        },
        user_metadata: { must_change_password: mustChange },
      })
      if (updated.error) return reply(409, { ok: false, error: 'Não foi possível definir a senha. Utilize uma senha diferente e tente novamente.' })
      const confirmed = await admin.rpc('klasse_admin_password_assignment_status_v1', { p_user_id: userId, p_generation: generation })
      if (confirmed.error || confirmed.data !== true) return reply(503, { ok: false, error: 'Não foi possível confirmar a redefinição. Verifique o acesso antes de tentar novamente.' })
      await recordAuditServer({ escolaId: school, portal: 'super_admin', acao: 'RESET_PASSWORD_FORCADO',
        entity: 'usuario', entityId: userId, details: { must_change_password: mustChange, generation } }).catch(() => null)
      return reply(200, { ok: true, mustChange, sentViaResend: false })
    }

    // Recovery is a separate operation; it never writes or reveals a password.
    const contact = (target.email_real || target.email || '').trim().toLowerCase()
    if (contact !== email) return reply(409, { ok: false, error: 'O e-mail de contacto não coincide com a identidade.' })
    const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!anon) return reply(503, { ok: false, error: 'Serviço de recuperação indisponível.' })
    const { error } = await requestPasswordRecovery(email, new URL(request.url).origin, { url, key: anon })
    if (error) return isRecoveryRateLimited(error) ? reply(429, { ok: false, error: 'Já foi solicitado um link. Aguarde cinco minutos e utilize o mais recente.' }) : reply(502, { ok: false, error: 'Não foi possível solicitar o link de recuperação.' })
    await recordAuditServer({ escolaId: school, portal: 'super_admin', acao: 'RESET_PASSWORD_SOLICITADO',
      entity: 'usuario', entityId: userId, details: { email } }).catch(() => null)
    return reply(200, { ok: true, sentViaResend: false, tempPassword: null })
  } catch (error) {
    if (error instanceof PayloadLimitError) return reply(error.status, { ok: false, error: error.message })
    return reply(500, { ok: false, error: 'Não foi possível redefinir a senha.' })
  }
}
