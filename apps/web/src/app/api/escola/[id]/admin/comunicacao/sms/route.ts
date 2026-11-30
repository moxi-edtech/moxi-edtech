import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("issue"), label: z.string().trim().min(1).max(80) }).strict(),
  z.object({ action: z.literal("bind_modem"), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ action: z.literal("revoke"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("automation_limit"), limit: z.number().int().min(1).max(500) }).strict(),
  z.object({ action: z.literal("automation"), event: z.string().regex(/^[a-z_]+\.[a-z_0-9]+$/).max(64), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("test"), key: z.string().uuid(), phone: z.string().regex(/^\+2449[0-9]{8}$/), consent: z.literal(true) }).strict(),
]);
const reply = (status: number, data: object) => NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
type Context = { params: Promise<{ id: string }> };

async function access(ctx: Context) {
  const db=await supabaseServerTyped<any>();
  const {data:{user},error}=await db.auth.getUser();
  if(error||!user) return {response:reply(401,{ok:false,error:"Sessão inválida."})};
  const school=await resolveEscolaIdForUser(db,user.id,(await ctx.params).id);
  if(!school) return {response:reply(403,{ok:false,error:"Sem acesso a esta escola."})};
  return {db,school};
}
function failure(error: {code?:string;message?:string}) {
  const messages: Record<string,string> = {TEST_LIMIT:"Limite de SMS de teste atingido.",MODEM_UNAVAILABLE:"Conecte o modem autorizado.",TEST_DISABLED:"Teste ainda não habilitado.",MODEM_ALREADY_BOUND:"A escola já possui um modem associado.",GATEWAY_LIMIT:"Limite de computadores atingido.",IDEMPOTENCY_CONFLICT:"Pedido já utilizado com outros dados."};
  return reply(error.code==="42501"?403:error.code==="22023"||error.code==="23505"?409:503,{ok:false,error:messages[error.message??""]??"Operação indisponível."});
}
export async function GET(_:Request,ctx:Context) {
  if(process.env.KLASSE_CONNECT_ENABLED!=="true") return reply(404,{ok:false,error:"SMS ainda indisponível."});
  try {
    const a=await access(ctx);
    if(a.response) return a.response;
    const r=await a.db.rpc("klasse_connect_central",{p_school:a.school,p_action:"list"});
    if(r.error) return failure(r.error);
    const automation = process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED==="true"
      ?await a.db.rpc("klasse_sms_automation_settings",{p_school:a.school}):null;
    if(automation?.error)return failure(automation.error);
    return reply(200,{ok:true,data:{...r.data,automations:automation?.data??null,test_enabled:r.data?.test_enabled===true&&process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true"}});
  } catch {return reply(503,{ok:false,error:"Operação indisponível."});}
}
export async function POST(request:Request,ctx:Context) {
  if(process.env.KLASSE_CONNECT_ENABLED!=="true") return reply(404,{ok:false,error:"SMS ainda indisponível."});
  // Same-origin mutation; do not accept cross-site cookie-authenticated writes.
  if(request.headers.get("origin")!==new URL(request.url).origin) return reply(403,{ok:false,error:"Origem inválida."});
  try {
    const a=await access(ctx);
    if(a.response) return a.response;
    const content=request.headers.get("content-type")??"";
    if(!content.startsWith("application/json")) return reply(415,{ok:false,error:"Formato inválido."});
    const reader=request.body?.getReader();
    if(!reader) return reply(400,{ok:false,error:"Pedido inválido."});
    let bytes=0, body="";
    const decoder=new TextDecoder("utf-8",{fatal:true});
    try {while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();return reply(413,{ok:false,error:"Pedido demasiado grande."});}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();} finally {reader.releaseLock();}
    let input:unknown;
    try {input=JSON.parse(body);}catch{return reply(400,{ok:false,error:"Pedido inválido."});}
    const p=schema.safeParse(input);
    if(!p.success) return reply(400,{ok:false,error:"Pedido inválido."});
    const d=p.data;
    if(d.action==="test"&&process.env.KLASSE_CONNECT_QUEUE_ENABLED!=="true") return reply(403,{ok:false,error:"Teste ainda indisponível."});
    if(d.action==="automation"||d.action==="automation_limit"){
      if(process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED!=="true")return reply(403,{ok:false,error:"Automações indisponíveis."});
      const settings=d.action==="automation_limit"
        ?await a.db.rpc("klasse_sms_set_daily_limit",{p_school:a.school,p_limit:d.limit})
        :await a.db.rpc("klasse_sms_automation_settings",{p_school:a.school,p_event:d.event,p_enabled:d.enabled});
      if(settings.error)return failure(settings.error);
      return reply(200,{ok:true,data:settings.data});
    }
    const r=d.action==="test"
      ?await a.db.rpc("klasse_connect_central",{p_school:a.school,p_action:"test",p_key:d.key,p_phone:d.phone,p_consent:d.consent})
      :await a.db.rpc("klasse_connect_manage",{p_school:a.school,p_action:d.action,p_label:d.action==="issue"?d.label:d.action==="bind_modem"?d.fingerprint:null,p_gateway:d.action==="revoke"?d.id:null});
    if(r.error) return failure(r.error);
    return reply(200,{ok:true,data:r.data});
  }catch{return reply(503,{ok:false,error:"Operação indisponível."});}
}
