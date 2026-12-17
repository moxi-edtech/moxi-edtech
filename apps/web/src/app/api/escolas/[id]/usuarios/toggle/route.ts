import { hasLiveDirectorGeneralStaffSession } from "@/lib/auth/director-general-staff.server";
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { hasPermission } from '@/lib/permissions'
import { callSchoolStaffAdminJob } from "@/lib/auth/school-staff-admin.server";
import { recordAuditServer } from '@/lib/audit'
import { sanitizeEmail } from '@/lib/sanitize'
import { schoolStaffPapelSchema, isInstitutionalStaffRole, institutionalStaffEnabled, canAssignInstitutionalStaff, canDirectorGeneralManageRole } from '@/lib/auth/institutional-staff'
import { resolveSchoolStaffAccess } from '@/lib/auth/resolve-school-staff-access'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { changeIdentityLifecycle } from '@/lib/institutional-access/identity-lifecycle'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }
const BodySchema = z.union([z.object({
  email: z.string().email(),
  ativo: z.boolean(),
  papel: schoolStaffPapelSchema.optional(),
}).strict(), z.object({
  mode: z.literal('institutional'), userId: z.string().uuid(),
  action: z.enum(['suspend','close','reactivate']), operationId: z.string().uuid(),
  reason: z.string().trim().min(5).max(500),
}).strict()])

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await context.params
  try {
    const json = await req.json()
    const parse = BodySchema.safeParse(json)
    if (!parse.success) return NextResponse.json({ ok: false, error: parse.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })

    // permission check via papel -> permission mapping
    const supabase = await createRouteClient()
    const { data: userRes } = await supabase.auth.getUser()
    const requesterId = userRes?.user?.id
    if (!requesterId) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    if ('mode' in parse.data) {
      if (process.env.KLASSE_IDENTITY_LIFECYCLE !== 'true')
        return NextResponse.json({ok:false,error:'Operação indisponível.'},{status:404,headers:noStore})
      // Context only. SQL checks live session/delegation and mutates the
      // membership atomically. No Auth admin job or legacy writer fallback.
      const schoolId = await resolveEscolaIdForUser(supabase,requesterId,escolaId)
      if (!schoolId) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403,headers:noStore})
      try {
        const result = await changeIdentityLifecycle(supabase as unknown as Parameters<typeof changeIdentityLifecycle>[0],{
          schoolId,targetId:parse.data.userId,action:parse.data.action,
          operationId:parse.data.operationId,reason:parse.data.reason,
        })
        return NextResponse.json({ok:true,...result},{headers:noStore})
      } catch {
        return NextResponse.json({ok:false,error:'Não foi possível alterar o vínculo.'},{status:403,headers:noStore})
      }
    }
    const { email, papel, ativo } = parse.data

    const access = await resolveSchoolStaffAccess(supabase, requesterId, escolaId)
    if (!access) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    const userEscolaId = access.escolaId
    const papelReq = access.papel
    if (isInstitutionalStaffRole(papel) && (!canAssignInstitutionalStaff(papelReq, access.globalActor, papel) || (ativo && (!institutionalStaffEnabled() || (papel === "diretor_pedagogico" && process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true")))))
      return NextResponse.json({ok:false,error:'Perfil indisponível para esta operação.'},{status:403})
    if (!access.globalActor && isInstitutionalStaffRole(papelReq)) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    if (!access.globalActor && papelReq === "admin_financeiro" &&
        (!access.directorGeneral || (papel != null && !canDirectorGeneralManageRole(papel)) || !await hasLiveDirectorGeneralStaffSession(supabase)))
      return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})
    if (!access.globalActor && !hasPermission(papelReq,'editar_usuario')) return NextResponse.json({ok:false,error:'Sem permissão'},{status:403})

    const result = await callSchoolStaffAdminJob('schoolStaffLifecycle', {
      actorId: requesterId, escolaId: userEscolaId, email: sanitizeEmail(email),
      action: ativo ? 'activate' : 'deactivate', papel: papel ?? null,
    }).catch(() => null)
    if (!result?.userId) return NextResponse.json({ok:false,error:'Não foi possível alterar o acesso.'},{status:403})
    recordAuditServer({escolaId:userEscolaId,portal:'admin_escola',acao:ativo ? 'USUARIO_ATIVADO' : 'USUARIO_DESATIVADO',entity:'usuario',entityId:result.userId,details:{papel:result.papel,ativo:result.active}}).catch(()=>null)
    return NextResponse.json({ok:true})
  } catch {
    return NextResponse.json({ ok: false, error: 'Não foi possível concluir a alteração.' }, { status: 500 })
  }
}
