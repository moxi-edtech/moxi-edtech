import { NextResponse } from "next/server";
import { communicationAccess } from "@/lib/klasse-connect/communication-view";
import { readSmsJson } from "@/lib/klasse-connect/read-sms-json";
import { z } from "zod";
import { approvedWindowsRelease } from "@/lib/klasse-connect/windows-release";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { inngest } from "@/inngest/client";
import { SMS_PROVIDER_EVENT, smsProviderEnabled } from "@/inngest/functions/klasse-sms-provider";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("issue"), label: z.string().trim().min(1).max(80) }).strict(),
  // Old portal clients may still send a label. New setup needs no human-assigned name.
  z.object({ action: z.literal("issue_setup"), label: z.string().trim().min(1).max(80).optional() }).strict(),
  z.object({ action: z.literal("bind_modem"), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ action: z.literal("revoke"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("automation_limit"), limit: z.number().int().min(1).max(2147483647).nullable() }).strict(),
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
  const {data:member,error:membershipError}=await db.from("escola_users").select("papel,role,tenant_type").eq("escola_id",school).eq("user_id",user.id).maybeSingle();
  if(membershipError||!member||!communicationAccess(member.papel??member.role,member.tenant_type).smsManagement)return {response:reply(403,{ok:false,error:"Sem acesso à Central."})};
  return {db,school};
}
function failure(error: {code?:string;message?:string}) {
  const messages: Record<string,string> = {TEST_LIMIT:"Limite de SMS de teste atingido.",MODEM_UNAVAILABLE:"A ligação de SMS não está disponível.",TEST_DISABLED:"Teste ainda não habilitado.",MODEM_ALREADY_BOUND:"A escola já possui um modem associado.",GATEWAY_LIMIT:"Limite de computadores atingido.",IDEMPOTENCY_CONFLICT:"Pedido já utilizado com outros dados."};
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
    // A policy read must not prevent equipment setup or manual communication.

    const manual = process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true"&&process.env.KLASSE_CONNECT_AUTOMATIONS_ENABLED==="true"
      ?await a.db.rpc("klasse_sms_manual",{p_school:a.school,p_action:"status",p_kind:"student"}):null;
    return reply(200,{ok:true,data:{...r.data,manual_enabled:manual?.error?false:manual?.data?.enabled===true,windows_release:approvedWindowsRelease(process.env.KLASSE_CONNECT_WINDOWS_RELEASE_URL,process.env.KLASSE_CONNECT_WINDOWS_RELEASE_SHA256,process.env.KLASSE_CONNECT_WINDOWS_RELEASE_VERSION),automations:automation?.data??null,test_enabled:r.data?.test_enabled===true&&process.env.KLASSE_CONNECT_QUEUE_ENABLED==="true"}});
  } catch {return reply(503,{ok:false,error:"Operação indisponível."});}
}
export async function POST(request:Request,ctx:Context) {
  if(process.env.KLASSE_CONNECT_ENABLED!=="true") return reply(404,{ok:false,error:"SMS ainda indisponível."});
  // Same-origin mutation; do not accept cross-site cookie-authenticated writes.
  if(request.headers.get("origin")!==new URL(request.url).origin) return reply(403,{ok:false,error:"Origem inválida."});
  try {
    const a=await access(ctx);
    if(a.response) return a.response;
    const body = await readSmsJson(request, 2048);
    if (body.status !== 200) return reply(body.status, { ok: false, error: body.error });
    const p = schema.safeParse(body.value);
    if(!p.success) return reply(400,{ok:false,error:"Pedido inválido."});
    const d=p.data;
    if(d.action==="test"&&process.env.KLASSE_CONNECT_QUEUE_ENABLED!=="true") return reply(403,{ok:false,error:"Teste ainda indisponível."});
    if(d.action==="automation"||d.action==="automation_limit") return reply(403,{ok:false,error:"As políticas de automação são geridas pela KLASSE."});
    const r=d.action==="test"
      ?await a.db.rpc("klasse_connect_central",{p_school:a.school,p_action:"test",p_key:d.key,p_phone:d.phone,p_consent:d.consent})
      :await a.db.rpc("klasse_connect_manage",{p_school:a.school,p_action:d.action,p_label:d.action==="issue_setup"?`Connect ${crypto.randomUUID().slice(0,12)}`:d.action==="issue"?d.label:d.action==="bind_modem"?d.fingerprint:null,p_gateway:d.action==="revoke"?d.id:null});
    if(r.error) return failure(r.error);
    // Only anticipates the next pass; the message is already in the queue if this fails.
    if(d.action==="test"&&smsProviderEnabled()) await inngest.send({name:SMS_PROVIDER_EVENT,data:{}}).catch(()=>undefined);
    return reply(200,{ok:true,data:r.data});
  }catch{return reply(503,{ok:false,error:"Operação indisponível."});}
}
