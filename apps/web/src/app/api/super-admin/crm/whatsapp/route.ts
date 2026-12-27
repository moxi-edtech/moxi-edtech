import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";

export const dynamic="force-dynamic";
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const command=z.discriminatedUnion("action",[
 z.object({action:z.literal("ticket"),id:z.string().uuid(),status:z.enum(["em_atendimento","aguardando_cliente","escalado_klasse","resolvido"]),updated_at:z.string().datetime({offset:true})}),
 z.object({action:z.literal("publish"),kind:z.enum(["demonstracao","formacao"]),starts_at:z.string().datetime({offset:true})}),
 z.object({action:z.literal("withdraw"),id:z.string().uuid()}),
]);
const areas=["admin","suporte","comercial","implementacao"];
export async function GET(){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;
 if(!areas.includes(auth.area))return json({error:"Não tem acesso ao atendimento."},403);
 const r=await (auth.supabase as any).rpc("klasse_central_ops_list_v1");
 if(r.error)return json({error:"Não foi possível carregar o atendimento."},r.error.code==="42501"?403:503);
 return json(r.data);
}
export async function POST(request:Request){
 const auth=await requireCrmRoute();if(!auth.ok)return auth.response;
 if(!areas.includes(auth.area))return json({error:"Não tem acesso ao atendimento."},403);
 const origin=request.headers.get("origin");
 if((origin && origin!==new URL(request.url).origin)||!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return json({error:"Pedido inválido."},403);
 let parsed;try{parsed=command.safeParse(await request.json());}catch{return json({error:"Pedido inválido."},400);}
 if(!parsed.success)return json({error:"Confira os dados."},400);
 const b=parsed.data,db=auth.supabase as any;
 let result;
 if(b.action==="ticket"){
   if(!["admin","suporte"].includes(auth.area))return json({error:"Sem acesso ao apoio."},403);
   result=await db.rpc("klasse_central_ticket_transition_v1",{p_ticket:b.id,p_status:b.status,p_expected:b.updated_at});
 }else if(b.action==="publish"){
   if(auth.area!=="admin"&&!(auth.area==="comercial"&&b.kind==="demonstracao")&&!(auth.area==="implementacao"&&b.kind==="formacao"))return json({error:"Sem acesso a esta agenda."},403);
   result=await db.rpc("klasse_central_agenda_publish_v1",{p_kind:b.kind,p_starts:b.starts_at});
 }else{
   if(!["admin","comercial","implementacao"].includes(auth.area))return json({error:"Sem acesso à agenda."},403);
   result=await db.rpc("klasse_central_agenda_withdraw_v1",{p_slot:b.id});
 }
 if(result.error)return json({error:"Não foi possível guardar."},result.error.code==="42501"?403:503);
 if(!result.data)return json({error:"O pedido ou o horário mudou. Actualize e tente novamente."},409);
 return json({ok:true});
}
