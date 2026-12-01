import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { readSmsJson } from "@/lib/klasse-connect/read-sms-json";

export const dynamic="force-dynamic";
export const revalidate=0;
const school=z.string().uuid().nullable();
const choice=z.object({enabled:z.boolean().nullable()}).strict();
const budget=z.object({limit:z.number().int().min(1).max(2147483647).nullable()}).strict();
const mutation=z.discriminatedUnion("action",[
 z.object({school,action:z.literal("event"),event:z.string().regex(/^[a-z_]+\.[a-z_0-9]+$/).max(64),expected:choice,value:choice}).strict(),
 z.object({school:z.string().uuid(),action:z.literal("limit"),expected:budget,value:budget}).strict()
]);
const reply=(status:number,data:object)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
async function policy(actor:string,schoolId:string|null,change?:z.infer<typeof mutation>){
 const db=createServiceRoleClient() as unknown as SupabaseClient;
 const {data,error}=await db.rpc("klasse_connect_central_policy",{p_actor:actor,p_school:schoolId,p_action:change?.action??"read",p_event:change?.action==="event"?change.event:null,p_expected:change?.expected??null,p_value:change?.value??null});
 if(error){
  if(error.code==="42501")return reply(403,{ok:false,error:"Sem acesso."});
  if(error.code==="40001")return reply(409,{ok:false,code:"POLICY_CONFLICT",error:"A política mudou. Actualize e tente novamente."});
  if(error.code==="22023")return reply(400,{ok:false,error:"Política inválida ou evento indisponível."});
  return reply(503,{ok:false,error:"Política indisponível."});
 }
 if(!data)return reply(404,{ok:false,error:"Escola não encontrada."});
 return reply(200,{ok:true,data});
}
export async function GET(request:Request){
 try{
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const raw=new URL(request.url).searchParams.get("school");
  const s=school.safeParse(raw);if(!s.success)return reply(400,{ok:false,error:"Escola inválida."});
  return await policy(auth.user.id,s.data);
 }catch{return reply(503,{ok:false,error:"Política indisponível."});}
}
export async function POST(request:Request){
 if(request.headers.get("origin")!==new URL(request.url).origin)return reply(403,{ok:false,error:"Origem inválida."});
 try{
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const body=await readSmsJson(request,2048);if(body.status!==200)return reply(body.status,{ok:false,error:body.error});
  const p=mutation.safeParse(body.value);if(!p.success)return reply(400,{ok:false,error:"Pedido inválido."});
  const d=p.data;
  if(d.action==="event"&&d.school===null&&d.value.enabled===null)return reply(400,{ok:false,error:"Escolha uma política global."});
  return await policy(auth.user.id,d.school,d);
 }catch{return reply(503,{ok:false,error:"Política indisponível."});}
}
