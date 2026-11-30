import { identityConflictResponse, isIdentityConflict } from "@/lib/student-integrity/conflict-response";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServer } from '@/lib/supabaseServer'
import { hasPermission } from '@/lib/permissions'
import { recordAuditServer } from '@/lib/audit'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { buildPlanLimitError, checkAlunoPlanLimit } from '@/lib/plan/limits'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'

const BodySchema = z.object({
  nome: z.string().trim().min(1, 'Informe o nome'),
  email: z.string().email().optional().nullable(),
  // Campos extras
  data_nascimento: z.string().optional().nullable(),
  sexo: z.enum(['M', 'F', 'O', 'N']).optional().nullable(),
  bi_numero: z.string().optional().nullable(),
  naturalidade: z.string().optional().nullable(),
  provincia: z.string().optional().nullable(),
  responsavel_nome: z.string().optional().nullable(),
  responsavel_contato: z.string().optional().nullable(),
  encarregado_relacao: z.string().optional().nullable(),
})

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: escolaId } = await context.params

  try {
    const bodyRaw = await req.json()
    const parse = BodySchema.safeParse(bodyRaw)

    if (!parse.success) {
      return NextResponse.json(
        { ok: false, error: parse.error.issues[0]?.message || 'Dados inválidos' },
        { status: 400 },
      )
    }

    const body = parse.data
    const s = await supabaseServer()
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(s as any, user.id, escolaId)
    if (!resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    // 1. Verificação de Permissões
    const { data: vinc } = await s
      .from('escola_users')
      .select('papel')
      .eq('user_id', user.id)
      .eq('escola_id', resolvedEscolaId)
      .limit(1)
    const papel = (vinc?.[0] as any)?.papel || null

    if (!hasPermission(papel as any, 'criar_matricula')) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    const { data: profCheck } = await s
      .from('profiles' as any)
      .select('escola_id')
      .eq('user_id', user.id)
      .maybeSingle()

    if (!profCheck || (profCheck as any).escola_id !== resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Perfil não vinculado à escola' }, { status: 403 })
    }

    // Reject conflicts before provisioning an Auth account. The final alunos write
    // is protected independently by the transactional identity trigger.
    const identityCheck = await (s as any).rpc('student_identity_check_new', {
      p_escola_id: resolvedEscolaId,
      p_nome: body.nome,
      p_birth: body.data_nascimento || null,
      p_bi: body.bi_numero || null,
    })
    if (identityCheck.error || identityCheck.data?.ok !== true) {
      const identityConflict = isIdentityConflict(identityCheck.error?.message)
      if (identityConflict) return identityConflictResponse(s as any, resolvedEscolaId, 'registration')
      return NextResponse.json({ ok: false, code: identityConflict ? 'IDENTITY_REVIEW_REQUIRED' : 'IDENTITY_CHECK_UNAVAILABLE',
        error: 'Não foi possível validar a identidade.' },
        { status: identityConflict ? 409 : identityCheck.error?.code === '42501' ? 403 : identityCheck.error?.code === '22007' ? 400 : 503 })
    }

    if (identityCheck.data?.reused === true && typeof identityCheck.data.aluno_id === 'string') {
      return NextResponse.json({ ok:true, id:identityCheck.data.aluno_id, reused:true, numero_processo_login:null })
    }
    const limitCheck = await checkAlunoPlanLimit(s as any, resolvedEscolaId, 1)
    if (!limitCheck.ok) {
      await s.from('notifications').insert({
        escola_id: resolvedEscolaId,
        target_role: 'super_admin',
        tipo: 'plan_limit_alunos',
        titulo: 'Limite de alunos atingido',
        mensagem: `A escola atingiu o limite de alunos (${limitCheck.current}/${limitCheck.max}).`,
        link_acao: `/super-admin/escolas/${resolvedEscolaId}`,
      })

      recordAuditServer({
        escolaId: resolvedEscolaId,
        portal: 'secretaria',
        acao: 'PLAN_LIMIT_ALUNOS',
        entity: 'alunos',
        details: limitCheck,
      }).catch(() => null)

      return NextResponse.json(buildPlanLimitError(resolvedEscolaId, limitCheck), { status: 403 })
    }

    const admin = await supabaseServer()

    // 2. Preparação do Payload
    const insertPayload: any = {
      escola_id: resolvedEscolaId,
      nome: body.nome,
      deleted_at: null, // Existing identities must use the explicit review/restore flow.
    }

    // 3. Lógica de Auth Idempotente
    let targetUserId: string | undefined

    if (body.email) {
      insertPayload.email = body.email

      // Tenta criar usuário
      let createdUser: any = null
      try {
        createdUser = await callAuthAdminJob(req, 'createUser', {
          email: body.email,
          email_confirm: true,
          user_metadata: { nome: body.nome },
          app_metadata: { role: 'aluno', escola_id: resolvedEscolaId },
        })
      } catch {
        createdUser = null
      }

      if (!(createdUser as any)?.user?.id) {
        // A shared/reused email is not proof that the existing Auth identity is this student.
        // Never relink another profile or reactivate an archived student implicitly.
        return NextResponse.json({ ok: false, code: 'STUDENT_ACCOUNT_REVIEW_REQUIRED',
          error: 'Não foi possível criar a conta. Verifique se o e-mail já está associado a outro utilizador.' }, { status: 409 })
      }
      targetUserId = (createdUser as any).user.id

      // Se temos um User ID (novo ou existente), vinculamos
      if (targetUserId) {
        insertPayload.profile_id = targetUserId

        // Upsert Profile (Garante que dados estão atuais)
        const profilePayload: any = {
          user_id: targetUserId,
          email: body.email,
          nome: body.nome,
          role: 'aluno',
          escola_id: resolvedEscolaId,
          current_escola_id: resolvedEscolaId,
        }
        await admin.from('profiles' as any).upsert(profilePayload, { onConflict: 'user_id' })

        // Upsert Vínculo Escola
        await admin
          .from('escola_users' as any)
          .upsert(
            { escola_id: resolvedEscolaId, user_id: targetUserId, papel: 'aluno' } as any,
            { onConflict: 'escola_id,user_id' }
          )
      }
    } else {
      return NextResponse.json({ ok: false, error: 'E-mail obrigatório.' }, { status: 400 })
    }

    // Preencher campos opcionais
    for (const key of ['data_nascimento','sexo','bi_numero','naturalidade','provincia','responsavel_nome','responsavel_contato','encarregado_relacao'] as const) {
      if (body[key] != null) insertPayload[key] = body[key]
    }

    // Creation is distinct from editing/reactivating an existing identity.
    const { data: alunoData, error: alunoErr } = await (admin as any)
      .from('alunos')
      .insert(insertPayload)
      .select('id')
      .single()

    if (alunoErr) {
      if (isIdentityConflict(alunoErr.message)) return identityConflictResponse(s as any, resolvedEscolaId, 'registration')
      return NextResponse.json(
        { ok: false, error: alunoErr.message || 'Falha ao criar/atualizar aluno' },
        { status: 400 },
      )
    }

    const created = alunoData

    // 5. Auditoria
    recordAuditServer({
      escolaId: resolvedEscolaId,
      portal: 'secretaria',
      acao: 'ALUNO_CRIADO_OU_ATUALIZADO',
      entity: 'aluno',
      entityId: String(created.id),
      details: { nome: body.nome, email: body.email },
    }).catch(() => null)

    return NextResponse.json({
      ok: true,
      id: created.id,
      numero_processo_login: null, // Será gerado na matrícula
    })

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
