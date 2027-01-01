import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { schoolMetaKey, sealSchoolMetaToken, validMetaId, validMetaToken, checkSchoolMetaConnection } from "@/lib/server/school-whatsapp-meta";

export const dynamic = "force-dynamic";
const reply = (body: object, status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const schema = z.object({
  accountId:z.string().refine(validMetaId),
  phoneId:z.string().refine(validMetaId),
  token:z.string().refine(validMetaToken),
  revision:z.number().int().min(0).max(2147483646),
  reason:z.string().trim().min(10).max(500),
}).strict();
type Ctx={params:Promise<{id:string}>};
const institutionalPhone=(phone:string)=>!!process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID&&phone===process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
const safe = (data: any) => ({accountId:data.accountId,phoneId:data.phoneId,revision:data.revision,updatedAt:data.updatedAt});
const failure = (error:{code?:string}) => error.code==="42501"?reply({ok:false,error:"Sem autorização."},403):
 error.code==="40001"?reply({ok:false,error:"Configuração alterada. Volte a abrir a escola."},409):
 error.code==="23505"?reply({ok:false,error:"Este número já está associado a outra escola."},409):
 reply({ok:false,error:"Configuração indisponível."},503);

export async function GET(_:Request,{params}:Ctx) {
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const id=z.string().uuid().safeParse((await params).id);if(!id.success)return reply({ok:false,error:"Escola inválida."},400);
  const {data,error}=await (auth.supabase as any).rpc("school_whatsapp_meta_read_v1",{p_school:id.data});
  if(error||!data)return failure(error??{});
  return reply({ok:true,data:{...safe(data),keyReady:!!schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1)}});
}

export async function POST(req:Request,{params}:Ctx) {
  const auth=await requireSuperAdminRoute();if(!auth.ok)return auth.response;
  const id=z.string().uuid().safeParse((await params).id);
  const body=await req.json().catch(()=>null);
  if(body?.action==="test"){
    const input=schema.pick({accountId:true,phoneId:true,token:true}).extend({action:z.literal("test")}).strict().safeParse(body);
    if(!id.success||!input.success)return reply({ok:false,error:"Preencha os dados da ligação."},400);
    // Confirm authorization in the database as well, before an external read.
    const {error}=await (auth.supabase as any).rpc("school_whatsapp_meta_read_v1",{p_school:id.data});
    if(error)return failure(error);
    const {accountId,phoneId,token}=input.data;
    if(institutionalPhone(phoneId))return reply({ok:false,error:"Utilize o número da escola."},409);
    const valid=await checkSchoolMetaConnection({school:id.data,accountId,phoneId},token);
    return valid?reply({ok:true}):reply({ok:false,error:"Não foi possível validar a ligação à Meta."},422);
  }
  const parsed=schema.safeParse(body);
  if(!id.success||!parsed.success)return reply({ok:false,error:"Preencha os dados da ligação."},400);
  const key=schoolMetaKey(process.env.SCHOOL_WHATSAPP_META_KEY_V1);
  if(!key)return reply({ok:false,error:"Armazenamento seguro indisponível."},503);
  const p=parsed.data;
  if(institutionalPhone(p.phoneId))return reply({ok:false,error:"Utilize o número da escola."},409);
  const sealed=sealSchoolMetaToken(key,{school:id.data,accountId:p.accountId,phoneId:p.phoneId},p.token);
  const {data,error}=await (auth.supabase as any).rpc("school_whatsapp_meta_write_v1",{
    p_school:id.data,p_account:p.accountId,p_phone:p.phoneId,p_sealed:sealed,p_revision:p.revision,p_reason:p.reason,
  });
  if(error||!data)return failure(error??{});
  return reply({ok:true,data:safe(data)});
}
