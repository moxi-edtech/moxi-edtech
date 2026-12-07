import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { papelEscolaSchema } from '@/lib/roles'
import { hasPermission, mapPapelToGlobalRole } from '@/lib/permissions'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { recordAuditServer } from '@/lib/audit'
import { sanitizeEmail } from '@/lib/sanitize'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'

const BodySchema = z.object({
  email: z.string().email(),
  papel: papelEscolaSchema.optional(),
  roleEnum: z.enum(['super_admin','admin','professor','aluno','secretaria','financeiro','secretaria_financeiro','admin_financeiro','global_admin','guest']).optional(),
})


export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await context.params
  try {
    const json = await req.json()
    const parse = BodySchema.safeParse(json)
    if (!parse.success) return NextResponse.json({ ok: false, error: parse.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })

    const { email, papel, roleEnum } = parse.data
    if (!papel || (roleEnum && roleEnum !== mapPapelToGlobalRole(papel))) return NextResponse.json({ ok: false, error: 'Seleccione um perfil válido.' }, { status: 400 })

    // permission check via papel -> permission mapping
    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const requesterId = userRes?.user?.id
    if (!requesterId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, requesterId, escolaId)
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    const { data: vinc, error: membershipError } = await supabase.from('escola_users').select('papel').eq('user_id', requesterId).eq('escola_id', userEscolaId).maybeSingle()
    const { data: profile, error: profileError } = await supabase.from('profiles').select('role,deleted_at').eq('user_id',requesterId).maybeSingle()
    const globalActor = profile && !profile.deleted_at && ['super_admin','global_admin'].includes(profile.role)
    const papelReq = vinc?.papel
    if (membershipError || profileError || !profile || profile.deleted_at || (!globalActor && (!hasPermission(papelReq, 'editar_usuario') || papelReq === 'admin_financeiro')))
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    // Bloqueia atualizações quando escola suspensa/excluída
    const { data: esc } = await supabase.from('escolas').select('status').eq('id', userEscolaId).limit(1)
    const status = (esc?.[0] as any)?.status as string | undefined
    if (!status) return NextResponse.json({ok:false,error:'Escola indisponível.'},{status:403})
    if (status === 'excluida') return NextResponse.json({ ok: false, error: 'Escola excluída não permite alterações.' }, { status: 400 })
    if (status === 'suspensa') return NextResponse.json({ ok: false, error: 'Escola suspensa por pagamento. Regularize para alterar usuários.' }, { status: 400 })
    const result = await callAuthAdminJob(req, 'schoolStaffLifecycle', {
      actorId: requesterId, escolaId: userEscolaId, email: sanitizeEmail(email),
      action: 'update', papel: papel ?? null,
    }).catch(() => null)
    if (!result?.userId) return NextResponse.json({ok:false,error:'Não foi possível alterar o acesso.'},{status:403})
    recordAuditServer({escolaId:userEscolaId,portal:'admin_escola',acao:'USUARIO_ATUALIZADO',entity:'usuario',entityId:result.userId,details:{papel:result.papel,ativo:result.active}}).catch(()=>null)
    return NextResponse.json({ok:true})
  } catch {
    return NextResponse.json({ ok: false, error: 'Não foi possível concluir a alteração.' }, { status: 500 })
  }
}
