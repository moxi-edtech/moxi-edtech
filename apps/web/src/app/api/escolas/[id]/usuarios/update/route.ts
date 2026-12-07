import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { papelEscolaSchema } from '@/lib/roles'
import { hasPermission, mapPapelToGlobalRole } from '@/lib/permissions'
import { callAuthAdminJob } from '@/lib/auth-admin-job'
import { recordAuditServer } from '@/lib/audit'
import { sanitizeEmail } from '@/lib/sanitize'
import { resolveSchoolStaffAccess } from '@/lib/auth/resolve-school-staff-access'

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

    const access = await resolveSchoolStaffAccess(supabase, requesterId, escolaId)
    if (!access) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    const userEscolaId = access.escolaId
    const papelReq = access.papel
    if (!access.globalActor && (!hasPermission(papelReq,'editar_usuario') || papelReq === 'admin_financeiro')) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})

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
