import { NextRequest, NextResponse } from 'next/server'
import { createRouteClient } from '@/lib/supabase/route-client'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTurmasManage } from '@/lib/escola/disciplinas'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Legacy DELETE URL, now a non-destructive archive operation.
 * Hard deletes previously cascaded into enrolments, grades and attendance.
 * The canonical archive RPC locks the turma and preserves all academic records.
 */
export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string; turmaId: string }> },
) {
  const { id: requestedEscolaId, turmaId } = await ctx.params
  if (!UUID.test(turmaId)) {
    return NextResponse.json({ ok: false, error: 'Turma inválida' }, { status: 400 })
  }

  try {
    const supabase = await createRouteClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user?.id) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id, requestedEscolaId)
    if (!escolaId || escolaId !== requestedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    }

    const authorization = await authorizeTurmasManage(supabase, escolaId, user.id)
    if (!authorization.allowed) {
      return NextResponse.json({ ok: false, error: authorization.reason ?? 'Sem permissão' }, { status: 403 })
    }

    const body = await _req.json().catch(() => null)
    const reason = typeof body?.motivo === 'string' ? body.motivo.trim() : 'Desactivação solicitada na gestão de turmas.'
    if (reason.length < 10 || reason.length > 300) {
      return NextResponse.json({ ok: false, error: 'Informe o motivo da desactivação.' }, { status: 400 })
    }
    const db = supabase as unknown as { rpc: (name:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:{code?:string}|null}> }
    const {data,error} = await db.rpc('klasse_archive_class_v1',{p_school:escolaId,p_turma:turmaId,p_reason:reason})
    if(error){
      const code=error.code
      const status=code==='42501'?403:code==='23514'||code==='40001'||code==='55P03'||code==='22023'?409:503
      return NextResponse.json({ok:false,error:status===409?'Esta turma tem vínculos ou foi alterada. Reveja a lista antes de desactivar.':status===403?'Sem permissão para desactivar a turma.':'Não foi possível desactivar a turma.'},{status})
    }
    const result=data as {archived?:boolean;already_archived?:boolean}|null
    if(result?.archived!==true)return NextResponse.json({ok:false,error:'Resultado não confirmado. Actualize a lista.'},{status:502})
    return NextResponse.json({ok:true,archived:true,already_archived:result.already_archived===true})
  } catch {
    return NextResponse.json({ ok: false, error: 'Falha inesperada ao arquivar turma' }, { status: 500 })
  }
}
