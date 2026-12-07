import { NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabaseServer'
import { recordAuditServer } from '@/lib/audit'
import { isSuperAdminRole } from '@/lib/auth/requireSuperAdminAccess'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { buildResetPasswordEmail, sendMail } from '@/lib/mailer'
import { PayloadLimitError, readJsonWithLimit } from '@/lib/http/readJsonWithLimit'

const SUPER_ADMIN_USERS_RESET_PASSWORD_MAX_JSON_BYTES = 64 * 1024 // 64KB

export async function POST(request: Request) {
  try {
    const body = await readJsonWithLimit(request, {
      maxBytes: SUPER_ADMIN_USERS_RESET_PASSWORD_MAX_JSON_BYTES,
    }) as Record<string, unknown>
    const userId = String(body?.userId || '')
    const providedPassword = String(body?.tempPassword || body?.password || '').trim()
    if (!userId) return NextResponse.json({ ok: false, error: 'userId ausente' }, { status: 400 })

    const s = await supabaseServer()
    const { data: sess } = await s.auth.getUser()
    const current = sess?.user
    if (!current) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { data: rows } = await s
      .from('profiles')
      .select('role')
      .eq('user_id', current.id)
      .order('created_at', { ascending: false })
      .limit(1)
    const role = rows?.[0]?.role as string | undefined
    if (!isSuperAdminRole(role)) {
      return NextResponse.json({ ok: false, error: 'Somente Super Admin' }, { status: 403 })
    }

    const { data: target } = await s
      .from('profiles')
      .select('email, email_real')
      .eq('user_id', userId)
      .maybeSingle()

    const email = target?.email_real || target?.email || undefined
    if (!email) {
      return NextResponse.json({ ok: false, error: 'Email do usuário não encontrado' }, { status: 404 })
    }

    const isStrongPassword = (pwd: string) => {
      return (
        typeof pwd === 'string' &&
        pwd.length >= 8 &&
        /[A-Z]/.test(pwd) &&
        /[a-z]/.test(pwd) &&
        /\d/.test(pwd) &&
        /[^A-Za-z0-9]/.test(pwd)
      )
    }

    const generateStrongPassword = (len = 12) => {
      const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
      const lower = 'abcdefghijklmnopqrstuvwxyz'
      const nums = '0123456789'
      const special = '!@#$%^&*()-_=+[]{};:,.?'
      const all = upper + lower + nums + special
      const pick = (set: string) => set[Math.floor(Math.random() * set.length)]
      let pwd = pick(upper) + pick(lower) + pick(nums) + pick(special)
      for (let i = pwd.length; i < len; i++) pwd += pick(all)
      return pwd
        .split('')
        .sort(() => Math.random() - 0.5)
        .join('')
    }

    if (providedPassword) {
      if (!isStrongPassword(providedPassword)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Senha temporária não atende aos requisitos: mínimo 8 caracteres, com maiúscula, minúscula, número e caractere especial.',
          },
          { status: 400 },
        )
      }

      await callAuthAdminJob(request, 'updateUserById', {
        userId,
        attributes: { password: providedPassword, email_confirm: true },
      })

      recordAuditServer({
        escolaId: null,
        portal: 'super_admin',
        acao: 'RESET_PASSWORD_FORCADO',
        entity: 'usuario',
        entityId: userId,
        details: { email },
      }).catch(() => null)

      return NextResponse.json({ ok: true, tempPassword: providedPassword, sentViaResend: false })
    }

    const origin = new URL(request.url).origin
    const redirectTo = `${origin}/reset-password`
    let sentViaResend = false
    try {
      const linkDataRaw = await callAuthAdminJob(request, 'generateLink', {
        type: 'recovery',
        email,
        options: { redirectTo },
      })
      const linkData = linkDataRaw as { properties?: { hashed_token?: string | null } } | null
      const tokenHash = linkData?.properties?.hashed_token
      if (typeof tokenHash === 'string' && /^[a-zA-Z0-9_-]{32,256}$/.test(tokenHash)) {
        const resetUrl = new URL(origin === 'https://app.klasse.ao' ? 'https://auth.klasse.ao/reset-password' : redirectTo)
        resetUrl.hash = new URLSearchParams({ token_hash: tokenHash }).toString()
        const mail = buildResetPasswordEmail({ resetUrl: resetUrl.toString(), expiresEm: '1 hora' })
        const sent = await sendMail({ to: email, subject: mail.subject, html: mail.html, text: mail.text })
        sentViaResend = sent.ok
      }
    } catch {
      sentViaResend = false
    }

    if (!sentViaResend) {
      const { error } = await s.auth.resetPasswordForEmail(email, {
        redirectTo,
      })
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
      }
    }

    recordAuditServer({
      escolaId: null,
      portal: 'super_admin',
      acao: 'RESET_PASSWORD_SOLICITADO',
      entity: 'usuario',
      entityId: userId,
      details: { email },
    }).catch(() => null)

    return NextResponse.json({ ok: true, sentViaResend, tempPassword: null })
  } catch (error) {
    if (error instanceof PayloadLimitError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status }
      )
    }
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Erro ao redefinir senha' },
      { status: 500 }
    )
  }
}
