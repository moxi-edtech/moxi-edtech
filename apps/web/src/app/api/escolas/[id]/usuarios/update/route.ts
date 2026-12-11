import { hasLiveDirectorGeneralStaffSession } from "@/lib/auth/director-general-staff.server";
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { schoolStaffPapelSchema, isInstitutionalStaffRole, institutionalStaffEnabled, canAssignInstitutionalStaff, canDirectorGeneralManageRole } from '@/lib/auth/institutional-staff'
import { hasPermission, mapPapelToGlobalRole } from '@/lib/permissions'
import { callSchoolStaffAdminJob } from "@/lib/auth/school-staff-admin.server";
import { recordAuditServer } from '@/lib/audit'
import { sanitizeEmail } from '@/lib/sanitize'
import { resolveSchoolStaffAccess } from '@/lib/auth/resolve-school-staff-access'

const BodySchema = z.object({
  email: z.string().email(),
  papel: schoolStaffPapelSchema.optional(),
  roleEnum: z.enum(['super_admin','admin','professor','aluno','secretaria','financeiro','secretaria_financeiro','admin_financeiro','global_admin','guest','diretor','diretor_pedagogico']).optional(),
})


export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await context.params
  try {
    const json = await req.json()
    const parse = BodySchema.safeParse(json)
    if (!parse.success) return NextResponse.json({ ok: false, error: parse.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })

    const { email, papel, roleEnum } = parse.data
    if (!papel || (roleEnum && roleEnum !== (isInstitutionalStaffRole(papel) ? papel : mapPapelToGlobalRole(papel)))) return NextResponse.json({ ok: false, error: 'Seleccione um perfil válido.' }, { status: 400 })

    // permission check via papel -> permission mapping
    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const requesterId = userRes?.user?.id
    if (!requesterId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const access = await resolveSchoolStaffAccess(supabase, requesterId, escolaId)
    if (!access) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    const userEscolaId = access.escolaId
    const papelReq = access.papel
    if (isInstitutionalStaffRole(papel) && (!institutionalStaffEnabled() || (papel === "diretor_pedagogico" && process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") || !canAssignInstitutionalStaff(papelReq, access.globalActor, papel)))
      return NextResponse.json({ok:false,error:'Perfil indisponível para alteração.'},{status:403})
    if (!access.globalActor && isInstitutionalStaffRole(papelReq)) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    if (!access.globalActor && papelReq === "admin_financeiro" &&
        (!access.directorGeneral || (papel != null && !canDirectorGeneralManageRole(papel)) || !await hasLiveDirectorGeneralStaffSession(supabase)))
      return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    if (!access.globalActor && !hasPermission(papelReq,'editar_usuario')) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})

    const result = await callSchoolStaffAdminJob('schoolStaffLifecycle', {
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
