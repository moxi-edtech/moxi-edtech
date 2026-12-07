import { canManageSchoolSecretaries } from "@/lib/auth/school-secretaries";
// apps/web/src/app/api/escolas/[id]/usuarios/invite/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { randomInt } from 'node:crypto'
import type { Database, TablesInsert } from '~types/supabase'
import { createRouteClient } from '@/lib/supabase/route-client'
import { recordAuditServer } from '@/lib/audit'
import { hasPermission, mapPapelToGlobalRole, normalizePapel } from '@/lib/permissions'
import { sanitizeEmail } from '@/lib/sanitize'
import { papelEscolaSchema } from '@/lib/roles'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { buildCredentialsEmail, buildInviteEmail, sendMail } from '@/lib/mailer'

// ❌ REMOVIDO: generateNumeroLogin

const BodySchema = z.object({
  email: z.string().email(),
  nome: z.string().trim().min(1),
  telefone: z.string().trim().nullable().optional(),
  papel: papelEscolaSchema.default('secretaria'),
  scope: z.literal('secretaria').optional(),
})

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaParam } = await context.params

  try {
    // -------------------------------
    // 1) Parse Body
    // -------------------------------
    const json = await req.json()
    const parse = BodySchema.safeParse(json)
    if (!parse.success)
      return NextResponse.json({ ok: false, error: parse.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })

    const body = parse.data
    const email = sanitizeEmail(body.email)
    if (!z.string().email().safeParse(email).success)
      return NextResponse.json({ ok: false, error: 'E-mail inválido.' }, { status: 400 })
    const nome = body.nome.trim()
    const papel = body.papel
    const roleEnum = mapPapelToGlobalRole(papel) as Database["public"]["Enums"]["user_role"]

    // -------------------------------
    // 2) Permission (secretaria/admin/etc)
    // -------------------------------
    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const requesterId = userRes?.user?.id
    if (!requesterId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, requesterId, escolaParam)
    if (!userEscolaId)
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })

    const escolaId = userEscolaId
    const { data: vinc, error: membershipError } = await supabase
      .from('escola_users')
      .select('papel, role')
      .eq('user_id', requesterId)
      .eq('escola_id', userEscolaId)
      .limit(1)

    const papelReq = normalizePapel(vinc?.[0]?.papel ?? (vinc?.[0] as any)?.role)

    const profCheckRes = await supabase
      .from('profiles' as any)
      .select('escola_id, role')
      .eq('user_id', requesterId)
      .maybeSingle()

    const profCheck = profCheckRes.data as { escola_id?: string | null; role?: string | null } | null
    const profilePapel = profCheck?.escola_id === escolaId ? normalizePapel(profCheck?.role) : null

    const secretaryOnly = canManageSchoolSecretaries(papelReq)
    if (body.scope === 'secretaria' && !secretaryOnly)
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    // Never authorize this role from a stale global profile or administrator fallback.
    if (membershipError || (profilePapel === 'admin_financeiro' && !secretaryOnly && !hasPermission(papelReq, 'criar_usuario')))
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    if (secretaryOnly && papel !== 'secretaria')
      return NextResponse.json({ ok: false, error: 'Seleccione o perfil Secretaria.' }, { status: 403 })

    let allowed = hasPermission(papelReq, 'criar_usuario') || hasPermission(profilePapel, 'criar_usuario')
    let adminLink: { user_id: string | null }[] | null = null

    if (!allowed) {
      const { data } = await supabase
        .from('escola_administradores')
        .select('user_id')
        .eq('escola_id', userEscolaId)
        .eq('user_id', requesterId)
        .limit(1)

      adminLink = data
      allowed = Boolean(adminLink && adminLink.length > 0)
    }

    if (!allowed)
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })

    const hasVinculo = Boolean(vinc && vinc.length > 0) || Boolean(adminLink && adminLink.length > 0) || profCheck?.escola_id === escolaId
    if (!hasVinculo)
      return NextResponse.json({ ok: false, error: 'Perfil não vinculado à escola' }, { status: 403 })

    // -------------------------------
    // 3) Admin client
    // -------------------------------
    // -------------------------------
    // 4) Check school status
    // -------------------------------
    const { data: esc } = await supabase
      .from('escolas')
      .select('status')
      .eq('id', escolaId)
      .limit(1)

    const status = esc?.[0]?.status
    if (secretaryOnly && !status)
      return NextResponse.json({ ok: false, error: 'Escola indisponível.' }, { status: 403 })
    if (status === 'excluida')
      return NextResponse.json({ ok: false, error: 'Escola excluída não permite convites.' }, { status: 400 })
    if (status === 'suspensa')
      return NextResponse.json({ ok: false, error: 'Escola suspensa por pagamento.' }, { status: 400 })

    // -------------------------------
    // 5) Check if user exists
    // -------------------------------
    const { data: prof, error: profileLookupError } = await supabase
      .from('profiles')
      .select('user_id, numero_processo_login')
      .eq('email', email)
      .limit(1)

    if (secretaryOnly && profileLookupError)
      return NextResponse.json({ ok: false, error: 'Não foi possível verificar o e-mail.' }, { status: 500 })
    let userId = prof?.[0]?.user_id as string | undefined
    if (secretaryOnly && userId)
      return NextResponse.json({ ok: false, error: 'Não foi possível utilizar este e-mail.' }, { status: 409 })
    let existingNumeroLogin = prof?.[0]?.numero_processo_login ?? null

    // -------------------------------
    // 6) Invite user if new
    // -------------------------------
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
        ;[chars[i], chars[j]] = [chars[j]!, chars[i]!]
      }
      return chars.join('')
    }

    let tempPassword: string | null = null
    let userCreated = false

    const resolveExistingUserId = async () => {
      try {
        const found = await callAuthAdminJob(req, 'findUserByEmail', { email })
        return (found as any)?.user?.id ?? null
      } catch {
        return null
      }
    }

    if (!secretaryOnly && !userId) {
      const { data: adminProfile } = await supabase
        .from('profiles')
        .select('user_id, numero_processo_login')
        .eq('email', email)
        .limit(1)

      if (adminProfile?.[0]?.user_id) {
        userId = adminProfile[0].user_id as string
        existingNumeroLogin = adminProfile[0].numero_processo_login ?? existingNumeroLogin
      }
    }

    if (!secretaryOnly && !userId) {
      userId = await resolveExistingUserId()
      userCreated = false
    }

    if (!userId) {
      tempPassword = generateStrongPassword(12)

      let createError: string | null = null
      try {
        const created = await callAuthAdminJob(req, 'createUser', {
          email,
          password: tempPassword,
          email_confirm: true,
          user_metadata: {
            nome,
            full_name: nome,
            role: roleEnum,
            escola_id: escolaId,
            must_change_password: true,
          },
          app_metadata: { role: roleEnum, escola_id: escolaId },
        })
        userId = (created as any)?.user?.id
        userCreated = Boolean(userId)
      } catch (error) {
        createError = error instanceof Error ? error.message : 'Auth admin job failed'
      }

      if (!userId && secretaryOnly)
        return NextResponse.json({ ok: false, error: 'Não foi possível criar a conta com este e-mail.' }, { status: 409 })
      if (!userId)
        return NextResponse.json({
          ok: false,
          error: createError || 'Falha ao criar usuário',
          hint: 'Verifique se o e-mail já existe no Auth ou se há regras de senha/rolagem bloqueando a criação.',
        }, { status: 400 })

      const profilePayload: TablesInsert<'profiles'> = {
        user_id: userId,
        email,
        nome,
        telefone: body.telefone ?? null,
        role: roleEnum,
        escola_id: escolaId,
        current_escola_id: escolaId,
      }

      const { error: profileError } = await supabase
        .from('profiles')
        .upsert(profilePayload, { onConflict: 'user_id' })

      if (profileError) {
        if (secretaryOnly) {
          await callAuthAdminJob(req, 'deleteUser', { userId }).catch(() => {
            console.error('SECRETARY_PROVISIONING_RECONCILIATION_REQUIRED', { escolaId, userId })
          })
          return NextResponse.json({ ok: false, error: 'Não foi possível concluir o cadastro.' }, { status: 500 })
        }
        return NextResponse.json({ ok: false, error: profileError.message }, { status: 400 })
      }
    }

    // New Auth identities already carry the requested metadata.
    // Do not mutate an existing identity through the restricted workflow.
    if (!secretaryOnly) await callAuthAdminJob(req, 'updateUserById', {
      userId: userId!,
      attributes: { app_metadata: { role: roleEnum, escola_id: escolaId } },
    })

    // -------------------------------
    // 7) Link to escola_users
    // -------------------------------
    const { error: escolaUsersError } = await supabase
      .from('escola_users')
      .upsert({
        escola_id: escolaId,
        user_id: userId!,
        papel,
      }, { onConflict: 'escola_id,user_id' })

    if (escolaUsersError) {
      if (secretaryOnly && userCreated) {
        await callAuthAdminJob(req, 'deleteUser', { userId }).catch(() => {
          console.error('SECRETARY_PROVISIONING_RECONCILIATION_REQUIRED', { escolaId, userId })
        })
        return NextResponse.json({ ok: false, error: 'Não foi possível concluir o cadastro.' }, { status: 500 })
      }
      return NextResponse.json({ ok: false, error: escolaUsersError.message }, { status: 400 })
    }

    // -------------------------------
    // 8) Audit
    // -------------------------------
    recordAuditServer({
      escolaId,
      portal: 'admin_escola',
      acao: 'USUARIO_CONVIDADO',
      entity: 'usuario',
      entityId: userId!,
      details: {
        email,
        papel,
        role: roleEnum,
        numero_processo_login: existingNumeroLogin,
      }
    }).catch(() => null)

    const origin = new URL(req.url).origin
    const loginUrl = (process.env.KLASSE_AUTH_URL?.trim() || `${origin}/login`).replace(/\/$/, "")
    let emailStatus: {
      attempted: boolean
      ok: boolean
      kind?: 'credentials' | 'invite'
      error?: string | null
    } = { attempted: false, ok: false }

    const { data: escolaInfo } = await supabase.from('escolas').select('nome').eq('id', escolaId).maybeSingle()
    const escolaNome = String((escolaInfo as { nome?: string | null } | null)?.nome ?? 'sua escola')

    if (userCreated && tempPassword) {
      const mail = buildCredentialsEmail({
        nome,
        email,
        senha_temp: tempPassword,
        escolaNome,
        numero_processo_login: existingNumeroLogin ?? undefined,
        loginUrl,
      })
      const sent = await sendMail({
        to: email,
        subject: mail.subject,
        html: String(mail.html),
        text: String(mail.text),
      })
      emailStatus = {
        attempted: true,
        ok: sent.ok,
        kind: 'credentials',
        error: sent.ok ? null : sent.error,
      }
    } else {
      const invite = buildInviteEmail({
        escolaNome,
        onboardingUrl: loginUrl,
        convidadoEmail: email,
        convidadoNome: nome,
        papel,
      })
      const sent = await sendMail({
        to: email,
        subject: invite.subject,
        html: String(invite.html),
        text: String(invite.text),
      })
      emailStatus = {
        attempted: true,
        ok: sent.ok,
        kind: 'invite',
        error: sent.ok ? null : sent.error,
      }
    }

    return NextResponse.json({
      ok: true,
      userId,
      numero_processo_login: existingNumeroLogin,
      senha_temp: tempPassword,
      emailStatus,
    })
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }, { status: 500 })
  }
}
