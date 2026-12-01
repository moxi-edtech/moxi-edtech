import { NextResponse } from "next/server";
import { readSmsJson } from "@/lib/klasse-connect/read-sms-json";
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
 try{
   const db=await supabaseServerTyped<any>();
   const {data:{user}}=await db.auth.getUser();
   if(!user)return reply(401,{ok:false,error:"Sessão inválida."});
   const school=await resolveEscolaIdForUser(db,user.id,(await params).id);
   if(!school)return reply(403,{ok:false,error:"Acesso negado."});
   const guard=requireFinanceChargeMessages(await resolveSchoolOperatingProfile(db,school));
   if(!guard.ok)return reply(409,guard);
   const body = await readSmsJson(req, 1024);
   if (body.status !== 200) return reply(body.status, { ok: false, error: body.error });
   const p=schema.safeParse(body.value);if(!p.success)return reply(400,{ok:false,error:"Pedido inválido."});
   const d=p.data;
   const r=await db.rpc("klasse_connect_finance",{p_school:school,p_action:d.action,p_matricula:d.matriculaId,p_contact_version:d.action==="enqueue"?d.contactVersion:null,p_consent:d.action==="enqueue"});
   if(r.error){
     const messages:Record<string,string>={FINANCE_SMS_DISABLED:"SMS financeiro ainda não habilitado para esta escola.",CONTACT_OR_DEBT_UNAVAILABLE:"Sem propina em atraso ou contacto válido do encarregado.",CONSENT_REQUIRED:"Confirme o contacto autorizado.",FINANCE_SMS_LIMIT:"Limite de consumo definido pela escola atingido."};
     return reply(r.error.code==="42501"?403:r.error.code==="22023"?409:503,{ok:false,error:messages[r.error.message]??"Operação indisponível."});
   }
   return reply(200,{ok:true,data:r.data});
 }catch{return reply(503,{ok:false,error:"Operação indisponível."});}
}
