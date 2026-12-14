import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createRouteClient } from '@/lib/supabase/route-client'
import { PayloadLimitError, readJsonWithLimit } from '@/lib/http/readJsonWithLimit'

const BodySchema=z.object({
  userId:z.string().uuid(),
  escolaId:z.string().uuid(),
  email:z.string().trim().email().max(254),
  ativo:z.boolean(),
}).strict()

export async function POST(request: Request) {
  const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
  try {
    const body=BodySchema.safeParse(await readJsonWithLimit(request,{maxBytes:4096}))
    if(!body.success) return reply({ok:false,error:'Dados inválidos.'},400)
    const client=await createRouteClient()
    const {data:{user},error:authError}=await client.auth.getUser()
    if(authError||!user) return reply({ok:false,error:'Sessão inválida.'},401)
    const {userId,escolaId,email,ativo}=body.data
    if(user.id===userId) return reply({ok:false,error:'Não pode alterar o próprio acesso.'},403)
    // The signed caller's UUID, current global role, session, exact target and
    // school are checked inside the database adapter before the canonical writer.
    const {data,error}=await (client as any).rpc('global_staff_lifecycle_by_id_v1',{
      p_user:userId,p_school:escolaId,p_email:email,p_active:ativo,
    })
    if(error) {
      const status=error.code==='42501'?403:error.code==='PT409'||error.code==='40001'?409:503
      return reply({ok:false,error:status===403?'Esta identidade não permite esta operação.':status===409?'A identidade mudou. Actualize a lista.':'Não foi possível confirmar a alteração. Actualize a lista antes de repetir.'},status)
    }
    if(data?.userId!==userId||data?.active!==ativo) return reply({ok:false,error:'Alteração não confirmada. Actualize a lista.'},503)
    return reply({ok:true,userId:data.userId,ativo:data.active,papel:data.papel})
  } catch(error) {
    if(error instanceof PayloadLimitError) return reply({ok:false,error:'Pedido demasiado grande.'},error.status)
    return reply({ok:false,error:'Não foi possível concluir a alteração.'},500)
  }
}
