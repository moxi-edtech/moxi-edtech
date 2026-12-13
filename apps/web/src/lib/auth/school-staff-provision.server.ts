import "server-only";
import { POST as registerStudent } from "@/app/api/escolas/[id]/alunos/novo/route";
import { hasLiveDirectorGeneralStaffSession } from "@/lib/auth/director-general-staff.server";
// apps/web/src/app/api/escolas/[id]/usuarios/invite/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { randomInt } from 'node:crypto'
import type { Database } from '~types/supabase'
import { createRouteClient } from '@/lib/supabase/route-client'
import { recordAuditServer } from '@/lib/audit'
import { hasPermission, mapPapelToGlobalRole } from '@/lib/permissions'
import { sanitizeEmail } from '@/lib/sanitize'
import { schoolStaffPapelSchema, isInstitutionalStaffRole, institutionalStaffEnabled, canAssignInstitutionalStaff, canDirectorGeneralManageRole, isSuperAdminCanonicalStaffRole } from '@/lib/auth/institutional-staff'
import { resolveSchoolStaffAccess } from '@/lib/auth/resolve-school-staff-access'
import { callSchoolStaffAdminJob } from "@/lib/auth/school-staff-admin.server";
import { normalizeAngolanPhone } from "@/lib/phone/angola";
import { buildCredentialsEmail, buildInviteEmail, sendMail } from '@/lib/mailer'

// ❌ REMOVIDO: generateNumeroLogin

const BodySchema = z.object({
  email: z.string().email(),
  nome: z.string().trim().min(1),
  telefone: z.string().trim().nullable().optional(),
  papel: schoolStaffPapelSchema.default('secretaria'),
  scope: z.literal('secretaria').optional(),
  tempPassword: z.string().max(72).nullable().optional(),
  mustChange: z.boolean().optional(),
})

// Shared availability for both staff forms. Never trust a client role or tenant hint.
export async function getSchoolStaffAvailability(id: string, requireGlobal = false) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const client = await createRouteClient();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return NextResponse.json({ ok: false }, { status: 401, headers });
    const access = await resolveSchoolStaffAccess(client, auth.user.id, id, requireGlobal);
    if (!access || (requireGlobal && access.tenantType !== "k12")) return NextResponse.json({ ok: false }, { status: 403, headers });
    const enabled = institutionalStaffEnabled() && process.env.KLASSE_INSTITUTIONAL_PORTAL === "true" && canAssignInstitutionalStaff(access.papel, access.globalActor, "diretor_pedagogico");
    if (!enabled) return NextResponse.json({ ok: true, institutionalStaff: false }, { headers });
    const result = await client.rpc("institutional_staff_provision_available_v1", { p_school: access.escolaId });
    if (result.error) {
      console.warn("INSTITUTIONAL_STAFF_AVAILABILITY_RPC_FAILED", { code: result.error.code });
      return NextResponse.json({ ok: false }, { status: 503, headers });
    }
    return NextResponse.json({ ok: true, institutionalStaff: result.data === true }, { headers });
  } catch {
    console.warn("INSTITUTIONAL_STAFF_AVAILABILITY_FAILED");
    return NextResponse.json({ ok: false }, { status: 503, headers });
  }
}

export async function provisionSchoolStaff(req: NextRequest, escolaParam: string, requireGlobal = false) {

  try {
    // -------------------------------
    // 1) Parse Body
    // -------------------------------
    const json = await req.json()
    // The school invite retains its legacy default; a global selection must be explicit.
    if (requireGlobal && !isSuperAdminCanonicalStaffRole(json?.papel))
      return NextResponse.json({ ok: false, error: "Seleccione um cargo válido." }, { status: 400 });
    const parse = BodySchema.safeParse(json)
    if (!parse.success)
      return NextResponse.json({ ok: false, error: parse.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })

    const body = parse.data
    const email = sanitizeEmail(body.email)
    if (!z.string().email().safeParse(email).success)
      return NextResponse.json({ ok: false, error: 'E-mail inválido.' }, { status: 400 })
    const telefone = normalizeAngolanPhone(body.telefone);
    if (telefone === undefined) return NextResponse.json({ ok: false, error: "Introduza um telefone de Angola com 9 dígitos." }, { status: 400 });
    const nome = body.nome.trim()
    const papel = body.papel
    if (requireGlobal && !isSuperAdminCanonicalStaffRole(papel))
      return NextResponse.json({ ok: false, error: "Seleccione um cargo válido." }, { status: 400 });
    const roleEnum = (isInstitutionalStaffRole(papel) ? papel : mapPapelToGlobalRole(papel)) as Database["public"]["Enums"]["user_role"]

    // -------------------------------
    // 2) Permission (secretaria/admin/etc)
    // -------------------------------
    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const requesterId = userRes?.user?.id
    if (!requesterId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const access = await resolveSchoolStaffAccess(supabase, requesterId, escolaParam, requireGlobal)
    if (!access) return NextResponse.json({ ok:false,error:'Sem permissão' },{status:403})
    if (requireGlobal && (!access.globalActor || access.tenantType !== "k12" || !await hasLiveDirectorGeneralStaffSession(supabase)))
      return NextResponse.json({ ok: false, error: "Sessão inválida. Entre novamente." }, { status: 403 });
    // Only the authenticated global route may select a manual credential policy.
    if (!requireGlobal && (body.tempPassword != null || body.mustChange !== undefined))
      return NextResponse.json({ ok: false, error: 'Sem permissão para definir a política de senha.' }, { status: 403 });
    const assignedPassword = requireGlobal ? body.tempPassword ?? null : null;
    const mustChange = !requireGlobal || body.mustChange !== false;
    if (assignedPassword !== null && (new TextEncoder().encode(assignedPassword).length > 72 || assignedPassword.length < 8 || !/[A-Z]/.test(assignedPassword) || !/[a-z]/.test(assignedPassword) || !/\d/.test(assignedPassword) || !/[^A-Za-z0-9]/.test(assignedPassword)))
      return NextResponse.json({ ok: false, error: 'Senha inválida. Utilize pelo menos 8 caracteres, incluindo maiúscula, minúscula, número e símbolo (máximo 72 bytes).' }, { status: 400 });
    const escolaId = access.escolaId
    const papelReq = access.papel
    const secretaryOnly = body.scope === "secretaria"
    if (!access.globalActor && papelReq === "admin_financeiro" &&
        (!access.directorGeneral || !canDirectorGeneralManageRole(papel) || !await hasLiveDirectorGeneralStaffSession(supabase)))
      return NextResponse.json({ ok:false,error:'Sem permissão' },{status:403})
    if (isInstitutionalStaffRole(papel) && (!institutionalStaffEnabled() || (papel === "diretor_pedagogico" && process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") || !canAssignInstitutionalStaff(papelReq, access.globalActor, papel)))
      return NextResponse.json({ ok:false,error:'Perfil indisponível para criação.' }, {status:403})
    if (!access.globalActor && isInstitutionalStaffRole(papelReq)) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    if ((secretaryOnly && !access.directorGeneral) || (!access.globalActor && !hasPermission(papelReq,'criar_usuario')) || (secretaryOnly && papel !== 'secretaria'))
      return NextResponse.json({ ok:false,error:'Sem permissão' },{status:403})

    // Fail before creating an Auth identity if the institutional rollout is closed.
    // The canonical completion RPC still enforces its own gate in the transaction.
    if (isInstitutionalStaffRole(papel)) {
      const gate = await supabase.rpc("institutional_staff_provision_available_v1", { p_school: escolaId });
      if (gate.error || gate.data !== true)
        return NextResponse.json({ ok: false, error: "Perfil institucional indisponível nesta escola." }, { status: 403 });
    }

    // Student registration owns the academic dossier and the durable Auth event.
    if (papel === 'aluno') {
      return registerStudent(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({nome,email})}),{params:Promise.resolve({id:escolaId})})
    }

    // -------------------------------
    // 5) Check if user exists
    // -------------------------------
    const { data: prof, error: profileLookupError } = await supabase
      .from('profiles')
      .select('user_id, numero_processo_login')
      .eq('email', email)
      .limit(1)

    if (profileLookupError)
      return NextResponse.json({ ok: false, error: 'Não foi possível verificar o e-mail.' }, { status: 500 })
    let userId = prof?.[0]?.user_id as string | undefined
    if (userId)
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

    if (!userId) {
      tempPassword = assignedPassword ?? generateStrongPassword(16)

      let createError: string | null = null
      try {
        const created = await callSchoolStaffAdminJob('createUser', {
          email,
          password: tempPassword,
          email_confirm: true,
          user_metadata: {
            nome,
            full_name: nome,
            must_change_password: mustChange,
          },
          app_metadata: { role: 'encarregado', school_staff_pending_actor_id: requesterId,
            school_staff_pending_school_id: escolaId, school_staff_pending_papel: papel },
        }, mustChange)
        userId = (created as any)?.user?.id
        userCreated = Boolean(userId)
      } catch (error) {
        console.warn('STAFF_CREATE_REQUEST_FAILED');
        createError = 'Não foi possível criar a conta. Verifique o e-mail ou tente novamente.'
      }

      if (!userId && secretaryOnly)
        return NextResponse.json({ ok: false, error: 'Não foi possível criar a conta com este e-mail.' }, { status: 409 })
      if (!userId)
        return NextResponse.json({
          ok: false,
          error: createError || 'Falha ao criar usuário',
        }, { status: 400 })

      try {
        await callSchoolStaffAdminJob('completeSchoolStaffProvision', {
          actorId: requesterId, escolaId, userId, papel, nome, email, telefone,
        })
      } catch {
        // A lost response can mean the DB committed. Never delete an identity
        // on ambiguous outcome; an incomplete identity has no school context.
        console.error('SCHOOL_STAFF_PROVISIONING_RECONCILIATION_REQUIRED', { escolaId, userId })
        return NextResponse.json({ ok: false, error: 'Não foi possível concluir o cadastro.' }, { status: 500 })
      }
    }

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
        require_password_change: mustChange,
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

    if (userCreated && tempPassword && !requireGlobal) {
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
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: "Não foi possível concluir o cadastro. Tente novamente.",
    }, { status: 500 })
  }
}
