import { NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabaseServer'
import { recordAuditServer } from '@/lib/audit'
import { isSuperAdminRole } from '@/lib/auth/requireSuperAdminAccess'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { PayloadLimitError, readJsonWithLimit } from '@/lib/http/readJsonWithLimit'
import { identityUuid } from '@/lib/institutional-access/identity-admin'

const SUPER_ADMIN_USERS_RESET_PASSWORD_MAX_JSON_BYTES = 64 * 1024 // 64KB

export async function POST(request: Request) {
  try {
    const body = await readJsonWithLimit(request, {
      maxBytes: SUPER_ADMIN_USERS_RESET_PASSWORD_MAX_JSON_BYTES,
    }) as Record<string, unknown>
    const userId = String(body?.userId || '')
    const providedPassword = String(body?.tempPassword || body?.password || '').trim()
    const identityRecovery=body.mode==='identity_recovery'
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

    if(identityRecovery){
      if(process.env.KLASSE_IDENTITY_ADMIN_READ!=="true"||!identityUuid(userId)||providedPassword)
        return NextResponse.json({ok:false,error:"Pedido de recuperação inválido"},{status:400})
      const rpc=s as unknown as {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:{code?:string}|null}>}
      const result=await rpc.rpc("klasse_identity_admin_profile_context",{p_user:userId})
      const target=result.data as {user_id?:unknown;formation_link?:unknown;email?:unknown;security?:{auth_present?:unknown}}|null
      if(result.error||target?.user_id!==userId||target.formation_link!==false||target.security?.auth_present!==true)
        return NextResponse.json({ok:false,error:"Recuperação indisponível para esta identidade."},{status:result.error?.code==="42501"?403:409})
      if(process.env.KLASSE_IDENTITY_CREDENTIALS==="true"){
        const result=await callAuthAdminJob(request,"recoverIdentity",{actorId:current.id,userId}) as {accepted?:boolean};
        if(result.accepted!==true)return NextResponse.json({ok:false,error:"Não foi possível confirmar o pedido de recuperação."},{status:503});
        return NextResponse.json({ok:true},{headers:{"Cache-Control":"private, no-store"}});
      }
      const auth=await callAuthAdminJob(request,"getUserById",{userId}) as {user?:{id?:string;email?:string}}
      const email=auth.user?.email?.trim().toLowerCase()
      if(auth.user?.id!==userId||!email||typeof target.email!=="string"||target.email.trim().toLowerCase()!==email)
        return NextResponse.json({ok:false,error:"O e-mail do perfil e a identidade de autenticação precisam de reconciliação."},{status:409})
      const {error}=await s.auth.resetPasswordForEmail(email,{redirectTo:`${new URL(request.url).origin}/reset-password`})
      if(error)return NextResponse.json({ok:false,error:"Não foi possível solicitar a recuperação."},{status:400})
      return NextResponse.json({ok:true},{headers:{"Cache-Control":"private, no-store"}})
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
    // One issuer for recovery e-mails: Supabase Auth with the configured institutional SMTP.
    // Do not generate a second recovery token or bypass the hosted recovery template.
    const { error } = await s.auth.resetPasswordForEmail(email, { redirectTo })
    if (error) {
      return NextResponse.json({ ok: false, error: 'Não foi possível solicitar o link de recuperação.' }, { status: 400 })
    }

    recordAuditServer({
      escolaId: null,
      portal: 'super_admin',
      acao: 'RESET_PASSWORD_SOLICITADO',
      entity: 'usuario',
      entityId: userId,
      details: { email },
    }).catch(() => null)

    return NextResponse.json({ ok: true, sentViaResend: false, tempPassword: null })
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
