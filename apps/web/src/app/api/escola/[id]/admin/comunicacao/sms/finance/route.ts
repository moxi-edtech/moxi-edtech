import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { requireFinanceChargeMessages } from "@/lib/school-profile/guards";

export const dynamic = "force-dynamic";
const schema=z.discriminatedUnion("action",[
 z.object({action:z.literal("preview"),matriculaId:z.string().uuid()}).strict(),
 z.object({action:z.literal("enqueue"),matriculaId:z.string().uuid(),contactVersion:z.string().regex(/^[a-f0-9]{64}$/),consent:z.literal(true)}).strict(),
]);
const reply=(status:number,data:object)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 if(process.env.KLASSE_CONNECT_ENABLED!=="true"||process.env.KLASSE_CONNECT_QUEUE_ENABLED!=="true"||process.env.KLASSE_CONNECT_FINANCE_ENABLED!=="true")
   return reply(404,{ok:false,error:"SMS financeiro indisponível."});
 if(req.headers.get("origin")!==new URL(req.url).origin) return reply(403,{ok:false,error:"Origem inválida."});
 if(req.headers.get("content-type")?.split(";")[0]!=="application/json")return reply(415,{ok:false,error:"Formato inválido."});
 try{
   const db=await supabaseServerTyped<any>();
   const {data:{user}}=await db.auth.getUser();
   if(!user)return reply(401,{ok:false,error:"Sessão inválida."});
   const school=await resolveEscolaIdForUser(db,user.id,(await params).id);
   if(!school)return reply(403,{ok:false,error:"Acesso negado."});
   const guard=requireFinanceChargeMessages(await resolveSchoolOperatingProfile(db,school));
   if(!guard.ok)return reply(409,guard);
   const reader=req.body?.getReader();if(!reader)return reply(400,{ok:false,error:"Pedido inválido."});
   const decoder=new TextDecoder("utf-8",{fatal:true});let size=0,body="";
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return reply(413,{ok:false,error:"Pedido demasiado grande."});}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}finally{reader.releaseLock();}
   let raw:unknown;try{raw=JSON.parse(body);}catch{return reply(400,{ok:false,error:"Pedido inválido."});}
   const p=schema.safeParse(raw);if(!p.success)return reply(400,{ok:false,error:"Pedido inválido."});
   const d=p.data;
   const r=await db.rpc("klasse_connect_finance",{p_school:school,p_action:d.action,p_matricula:d.matriculaId,p_contact_version:d.action==="enqueue"?d.contactVersion:null,p_consent:d.action==="enqueue"});
   if(r.error){
     const messages:Record<string,string>={FINANCE_SMS_DISABLED:"SMS financeiro ainda não habilitado para esta escola.",CONTACT_OR_DEBT_UNAVAILABLE:"Sem propina em atraso ou contacto válido do encarregado.",CONSENT_REQUIRED:"Confirme o contacto autorizado.",FINANCE_SMS_LIMIT:"Limite diário de SMS atingido."};
     return reply(r.error.code==="42501"?403:r.error.code==="22023"?409:503,{ok:false,error:messages[r.error.message]??"Operação indisponível."});
   }
   return reply(200,{ok:true,data:r.data});
 }catch{return reply(503,{ok:false,error:"Operação indisponível."});}
}
