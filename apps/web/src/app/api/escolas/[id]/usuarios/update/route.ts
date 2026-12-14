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
import { IdentityAssignmentCommandSchema, IdentityAssignmentError, assignIdentityRoles } from '@/lib/institutional-access/identity-assignment'
import { resolveEscolaParam } from '@/lib/tenant/resolveEscolaParam'
import { readJsonWithLimit, PayloadLimitError } from '@/lib/http/readJsonWithLimit'

const BodySchema = z.object({
  email: z.string().email(),
  papel: schoolStaffPapelSchema.optional(),
  roleEnum: z.enum(['super_admin','admin','professor','aluno','secretaria','financeiro','secretaria_financeiro','admin_financeiro','global_admin','guest','diretor','diretor_pedagogico']).optional(),
})


export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await context.params
  try {
    const json = await readJsonWithLimit(req,{maxBytes:16384})
    if (json && typeof json==='object' && 'mode' in json) {
      const headers={'Cache-Control':'private, no-store'}
      const command=IdentityAssignmentCommandSchema.safeParse(json)
      if(!command.success)return NextResponse.json({ok:false,error:'Dados inválidos'},{status:400,headers})
      if(process.env.KLASSE_IDENTITY_ASSIGNMENTS!=='true')
        return NextResponse.json({ok:false,error:'Operação indisponível.'},{status:404,headers})
      const db=await createRouteClient()
      const {data,error}=await db.auth.getUser()
      if(error||!data.user)return NextResponse.json({ok:false,error:'Não autenticado'},{status:401,headers})
      // Slug resolution is context only. The canonical SQL writer checks actor,
      // target, tenant, session and exact delegation on every grant.
      const {escolaId:schoolId}=await resolveEscolaParam(db,escolaId)
      if(!schoolId)return NextResponse.json({ok:false,error:'Sem permissão'},{status:403,headers})
      try {
        const result=await assignIdentityRoles(db as unknown as Parameters<typeof assignIdentityRoles>[0],schoolId.toLowerCase(),command.data)
        return NextResponse.json({ok:true,...result},{headers})
      }catch(err){
        const status=err instanceof IdentityAssignmentError?err.status:503
        return NextResponse.json({ok:false,error:status===409?'Conflito de atribuição.':'Não foi possível atribuir os papéis.'},{status,headers})
      }
    }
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
  } catch (error) {
    if(error instanceof PayloadLimitError)return NextResponse.json({ok:false,error:error.message},{status:error.status})
    return NextResponse.json({ ok: false, error: 'Não foi possível concluir a alteração.' }, { status: 500 })
  }
}
