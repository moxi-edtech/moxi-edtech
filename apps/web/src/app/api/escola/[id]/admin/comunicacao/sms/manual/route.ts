import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { readSmsJson } from "@/lib/klasse-connect/read-sms-json";
export const dynamic="force-dynamic";
const kind=z.enum(["student","classroom","class","course"]);
const template=z.enum(["notice","meeting","contact"]);
const schema=z.discriminatedUnion("action",[
 z.object({action:z.literal("history"),kind:z.literal("student")}).strict(),
 z.object({action:z.literal("search"),kind,search:z.string().trim().min(2).max(80)}).strict(),
 z.object({action:z.literal("preview"),kind,scope:z.string().uuid(),template}).strict(),
 z.object({action:z.literal("enqueue"),kind,scope:z.string().uuid(),template,key:z.string().uuid(),preview:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
]);
const reply=(status:number,data:object)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 if(process.env.KLASSE_CONNECT_ENABLED!=="true"||process.env.KLASSE_CONNECT_QUEUE_ENABLED!=="true"||process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED!=="true")return reply(404,{ok:false,error:"Comunicações SMS indisponíveis."});
 if(req.headers.get("origin")!==new URL(req.url).origin)return reply(403,{ok:false,error:"Origem inválida."});
 try{
  const db=await supabaseServerTyped<any>();
  const {data:{user},error}=await db.auth.getUser();
  if(error||!user)return reply(401,{ok:false,error:"Sessão inválida."});
  const school=await resolveEscolaIdForUser(db,user.id,(await params).id);
  if(!school)return reply(403,{ok:false,error:"Acesso negado."});
  const body=await readSmsJson(req,2048);
  if(body.status!==200)return reply(body.status,{ok:false,error:body.error});
  const p=schema.safeParse(body.value);if(!p.success)return reply(400,{ok:false,error:"Pedido inválido."});
  const d=p.data;
  const result=await db.rpc("klasse_sms_manual",{p_school:school,p_action:d.action,p_kind:d.kind,p_scope:d.action==="preview"||d.action==="enqueue"?d.scope:null,p_template:d.action==="preview"||d.action==="enqueue"?d.template:null,p_search:d.action==="search"?d.search:null,p_key:d.action==="enqueue"?d.key:null,p_preview:d.action==="enqueue"?d.preview:null});
  if(result.error){
   const messages:Record<string,string>={MANUAL_SMS_DISABLED:"Envio manual ainda não disponibilizado para esta escola.",AUDIENCE_TOO_LARGE:"Mais de 100 contactos. Seleccione uma turma ou um grupo menor.",AUDIENCE_CHANGED:"Os destinatários ou as autorizações mudaram. Reveja a pré-visualização.",MANUAL_SMS_BUDGET:"Não há capacidade suficiente para todos os destinatários.",IDEMPOTENCY_CONFLICT:"Este pedido já foi utilizado."};
   return reply(result.error.code==="42501"?403:result.error.code==="22023"?409:503,{ok:false,error:messages[result.error.message]??"Não foi possível concluir o pedido."});
  }
  return reply(200,{ok:true,data:result.data});
 }catch{return reply(503,{ok:false,error:"Sem confirmação. Verifique o pedido antes de repetir."});}
}
