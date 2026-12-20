import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";

const uuid=z.string().uuid();
const portal=z.enum(["operacoes","admin"]);
const command=z.object({
 userId:uuid,portal,role:z.enum(["teacher","class_director"]),action:z.enum(["suspend","reactivate"]),
 expectedAssignment:uuid,operationId:uuid,reason:z.string().trim().min(5).max(450),
 validUntil:z.string().datetime({offset:true}).nullable(),
}).strict().refine(v=>v.action==="suspend"?v.validUntil===null:v.validUntil!==null);
const reply=(body:Record<string,unknown>,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
type Context={params:Promise<{id:string}>};
type RpcClient={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown,error:{code?:string}|null}>};
const enabled=()=>process.env.KLASSE_IDENTITY_ROLE_LIFECYCLE==="true" && process.env.KLASSE_IDENTITY_ADMIN_READ==="true";

export async function GET(req:NextRequest,context:Context){
 try{
  if(!enabled())return reply({ok:true,available:false,roles:[]});
  const school=uuid.safeParse((await context.params).id),target=uuid.safeParse(req.nextUrl.searchParams.get("userId")),scope=portal.safeParse(req.nextUrl.searchParams.get("portal"));
  if(!school.success||!target.success||!scope.success)return reply({ok:false,error:"Seleccione novamente o funcionário."},400);
  const db=await createRouteClient();
  const {data,error}=await db.auth.getUser();
  if(error||!data.user)return reply({ok:false,error:"Entre novamente."},401);
  const result=await (db as unknown as RpcClient).rpc("klasse_identity_teaching_controls",{p_school:school.data,p_target:target.data,p_portal:scope.data});
  if(result.error||!result.data||typeof result.data!=="object")return reply({ok:false,error:"Não foi possível consultar as funções."},503);
  return reply({ok:true,...result.data});
 }catch{return reply({ok:false,error:"Não foi possível consultar as funções."},503)}
}

export async function POST(req:NextRequest,context:Context){
 try{
  if(!enabled())return reply({ok:false,error:"Operação indisponível."},404);
  if(req.headers.get("origin")!==new URL(req.url).origin)return reply({ok:false,error:"Pedido não autorizado."},403);
  const school=uuid.safeParse((await context.params).id),parsed=command.safeParse(await readJsonWithLimit(req,{maxBytes:4096}));
  if(!school.success||!parsed.success)return reply({ok:false,error:"Confirme os dados e tente novamente."},400);
  const db=await createRouteClient();
  const {data,error}=await db.auth.getUser();
  if(error||!data.user)return reply({ok:false,error:"Entre novamente."},401);
  const c=parsed.data;
  if(data.user.id===c.userId)return reply({ok:false,error:"Não pode alterar a sua própria função."},403);
  const result=await (db as unknown as RpcClient).rpc("klasse_identity_teaching_change",{
   p_school:school.data,p_target:c.userId,p_portal:c.portal,p_role:c.role,p_action:c.action,
   p_expected:c.expectedAssignment,p_operation:c.operationId,p_reason:c.reason,p_until:c.validUntil,
  });
  if(result.error){
   const status=result.error.code==="42501"?403:["PT409","22023","23505"].includes(result.error.code??"")?409:503;
   return reply({ok:false,error:status===409?"A função foi alterada. Actualize o perfil antes de tentar novamente.":status===403?"Não tem permissão para alterar esta função.":"Não foi possível confirmar a alteração. Tente novamente."},status);
  }
  if(!uuid.safeParse(result.data).success)return reply({ok:false,error:"Não foi possível confirmar a alteração."},503);
  return reply({ok:true});
 }catch(error){
  if(error instanceof PayloadLimitError)return reply({ok:false,error:"Pedido inválido."},error.status);
  return reply({ok:false,error:"Não foi possível concluir a alteração."},503);
 }
}
