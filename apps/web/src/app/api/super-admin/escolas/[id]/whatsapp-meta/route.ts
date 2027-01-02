import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { schoolMetaKey, sealSchoolMetaToken, openSchoolMetaToken, sealSchoolMetaAppSecret, validMetaId, validMetaToken, checkSchoolMetaConnectionDetailed, SCHOOL_META_MISSING, type SchoolMetaProof } from "@/lib/server/school-whatsapp-meta";

export const dynamic = "force-dynamic";
const reply = (body: object, status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const schema = z.object({
  accountId:z.string().refine(validMetaId),
  phoneId:z.string().refine(validMetaId),
  token:z.string().refine(validMetaToken),
  appSecret:z.string().min(16).max(512).optional(),
  revision:z.number().int().min(0).max(2147483646),
  reason:z.string().trim().min(10).max(500),
}).strict();
type Ctx={params:Promise<{id:string}>};
const institutionalPhone=(phone:string)=>!!process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID&&phone===process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
const safe = (data: any) => ({accountId:data.accountId,phoneId:data.phoneId,revision:data.revision,updatedAt:data.updatedAt});
const failure = (error:{code?:string}) => error.code==="42501"?reply({ok:false,error:"Sem autorização."},403):
 error.code==="PT409"?reply({ok:false,error:"Configuração alterada. Volte a abrir a escola."},409):
 error.code==="23505"?reply({ok:false,error:"Este número já está associado a outra escola."},409):
 reply({ok:false,error:"Configuração indisponível."},503);

export async function GET(_:Request,{params}:Ctx) {
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const id=z.string().uuid().safeParse((await params).id);if(!id.success)return reply({ok:false,error:"Escola inválida."},400);
  const [config,transport]=await Promise.all([
    (auth.supabase as any).rpc("school_whatsapp_meta_read_v1",{p_school:id.data}),
    (auth.supabase as any).rpc("school_whatsapp_transport_read_v1",{p_school:id.data}),
  ]);
  if(config.error||!config.data)return failure(config.error??{});
  if(transport.error||!transport.data)return failure(transport.error??{});
  const meta=transport.data.meta;
  // Never present a proof for another revision than the saved credential.
  const connection=meta&&meta.revision===config.data.revision?meta.connection:{state:"unverified",checkedAt:null,approvedUtilityTemplates:[]};
  return reply({ok:true,data:{...safe(config.data),connection,
    active:!!meta?.active,activeTransport:transport.data.activeTransport??null,
    webhookSecretConfigured:!!meta?.webhookSecretConfigured,
    keyReady:!!schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1)}});
}

export async function POST(req:Request,{params}:Ctx) {
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const id=z.string().uuid().safeParse((await params).id);
  const body=await req.json().catch(()=>null);
  if(body?.action==="test_saved"){
    const input=z.object({action:z.literal("test_saved"),revision:z.number().int().min(1).max(2147483647)}).strict().safeParse(body);
    if(!id.success||!input.success)return reply({ok:false,error:"Configuração inválida."},400);
    const key=schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1);
    if(!key)return reply({ok:false,error:"Armazenamento seguro indisponível."},503);
    const school=id.data,revision=input.data.revision;
    // Read the live-session guarded metadata with the caller's identity before
    // using the narrowly scoped backend credential-check RPC.
    const first=await (auth.supabase as any).rpc("school_whatsapp_meta_read_v1",{p_school:school});
    if(first.error||!first.data)return failure(first.error??{});
    if(first.data.revision!==revision)return failure({code:"PT409"});
    if(institutionalPhone(first.data.phoneId))return reply({ok:false,error:"Utilize o número da escola."},409);
    const db=supabaseServerRole<any>();
    const started=await db.rpc("school_whatsapp_meta_connection_begin_v1",{p_school:school,p_revision:revision});
    if(started.error||!started.data)return failure(started.error??{});
    const {accountId,phoneId,sealedToken,attemptId}=started.data;
    let proof:SchoolMetaProof={verified:false,displayPhoneNumber:null,verifiedName:null,messagingLimitTier:null,qualityRating:null,approvedUtilityTemplates:[]};
    try{
      if(!institutionalPhone(phoneId)){
        const scope={school,accountId,phoneId};
        const token=openSchoolMetaToken(key,scope,sealedToken);
        proof=await checkSchoolMetaConnectionDetailed(scope,token);
      }
    }catch{/* A failed validation never becomes a successful proof. */}
    const current=await (auth.supabase as any).rpc("school_whatsapp_meta_read_v1",{p_school:school});
    if(current.error||!current.data)return failure(current.error??{});
    if(current.data.revision!==revision)return failure({code:"PT409"});
    const finished=await db.rpc("school_whatsapp_meta_connection_finish_v1",{p_school:school,p_revision:revision,p_attempt:attemptId,p_verified:proof.verified,p_actor:auth.user.id,p_proof:proof});
    if(finished.error||!finished.data)return failure(finished.error??{});
    return reply({ok:true,connection:finished.data,...(proof.missing?{reason:SCHOOL_META_MISSING[proof.missing]}:{})});
  }
  if(body?.action==="test"){
    const input=schema.pick({accountId:true,phoneId:true,token:true}).extend({action:z.literal("test")}).strict().safeParse(body);
    if(!id.success||!input.success)return reply({ok:false,error:"Preencha os dados da ligação."},400);
    // Confirm authorization in the database as well, before an external read.
    const {error}=await (auth.supabase as any).rpc("school_whatsapp_meta_read_v1",{p_school:id.data});
    if(error)return failure(error);
    const {accountId,phoneId,token}=input.data;
    if(institutionalPhone(phoneId))return reply({ok:false,error:"Utilize o número da escola."},409);
    const proof=await checkSchoolMetaConnectionDetailed({school:id.data,accountId,phoneId},token);
    return proof.verified
      ?reply({ok:true,identity:{displayPhoneNumber:proof.displayPhoneNumber,verifiedName:proof.verifiedName,messagingLimitTier:proof.messagingLimitTier},approvedUtilityTemplates:proof.approvedUtilityTemplates})
      :reply({ok:false,error:SCHOOL_META_MISSING[proof.missing??"access"]},422);
  }
  const parsed=schema.safeParse(body);
  if(!id.success||!parsed.success)return reply({ok:false,error:"Preencha os dados da ligação."},400);
  const key=schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1);
  if(!key)return reply({ok:false,error:"Armazenamento seguro indisponível."},503);
  const p=parsed.data;
  if(institutionalPhone(p.phoneId))return reply({ok:false,error:"Utilize o número da escola."},409);
  const scope={school:id.data,accountId:p.accountId,phoneId:p.phoneId};
  const sealed=sealSchoolMetaToken(key,scope,p.token);
  const sealedAppSecret=p.appSecret?sealSchoolMetaAppSecret(key,scope,p.appSecret):null;
  const {data,error}=await (auth.supabase as any).rpc("school_whatsapp_meta_write_v2",{
    p_school:id.data,p_account:p.accountId,p_phone:p.phoneId,p_sealed:sealed,
    p_sealed_app_secret:sealedAppSecret,p_revision:p.revision,p_reason:p.reason,
  });
  if(error||!data)return failure(error??{});
  return reply({ok:true,data:{...safe(data),webhookSecretConfigured:!!data.webhookSecretConfigured,active:false,connection:{state:"unverified",checkedAt:null,approvedUtilityTemplates:[]}}});
}
