import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { apiConfigurationKey, normalizeFiscalApiUrl, sealFiscalApiKey } from "@/lib/fiscal/providers/api-configuration-crypto";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = z.string().uuid();
const schema = z.object({
  escolaId: uuid,
  provider: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
  baseUrl: z.string().trim().max(400),
  companyReference: z.string().trim().min(1).max(200),
  apiKey: z.string().min(1).max(4096).regex(/^[^\r\n\u0000]+$/).refine(v=>v.trim().length>0&&Buffer.byteLength(v,"utf8")<=4096),
  revision: z.number().int().min(0).max(2147483646),
  reason: z.string().trim().min(10).max(500),
}).strict();
const key = () => apiConfigurationKey(process.env.FISCAL_API_CONFIGURATION_KEY_V1);
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers });

function refusal(error: {code?:string;message?:string}) {
  if (error.code === "42501") return reply({ok:false,error:"Sem autorização."},403);
  if (error.code === "40001") return reply({ok:false,error:"A configuração mudou. Actualize antes de guardar."},409);
  if (error.code === "23514" || error.code === "22023") return reply({ok:false,error:"A configuração não pode ser guardada neste estado. Reveja a entidade fiscal e o fornecedor."},409);
  return reply({ok:false,error:"Configuração fiscal indisponível. Tente novamente."},503);
}
export async function GET(req: Request) {
  const auth=await requireSuperAdminRoute(); if(!auth.ok) return auth.response;
  const school=uuid.safeParse(new URL(req.url).searchParams.get("escolaId"));
  if(!school.success) return reply({ok:false,error:"Escola inválida."},400);
  const {data,error}=await (auth.supabase as any).rpc("fiscal_provider_api_setup_read_v1",{p_escola:school.data});
  if(error) return refusal(error);
  // Explicit projection: never forward a secret or an unreviewed RPC field.
  return reply({ok:true,data:{
    binding: data.binding === true, shared: data.shared === true, keyReady: key() !== null,
    providers: (data.providers ?? []).map((p:any)=>({code:p.code,name:p.name})),
    configurations: (data.configurations ?? []).map((c:any)=>({provider:c.provider,baseUrl:c.baseUrl,companyReference:c.companyReference,revision:c.revision,updatedAt:c.updatedAt})),
  }});
}

export async function POST(req: Request) {
  const auth=await requireSuperAdminRoute(); if(!auth.ok) return auth.response;
  const parsed=schema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success) return reply({ok:false,error:"Preencha os dados da ligação."},400);
  const p=parsed.data;
  const normalized=normalizeFiscalApiUrl(p.baseUrl);
  if(!normalized) return reply({ok:false,error:"Indique o endereço HTTPS da API, sem parâmetros nem credenciais."},400);
  const encryptionKey=key();
  if(!encryptionKey) return reply({ok:false,error:"O armazenamento seguro ainda não está disponível."},503);
  // Never send the clear API key to Supabase, telemetry or the response.
  const sealed=sealFiscalApiKey(encryptionKey,{school:p.escolaId,provider:p.provider,baseUrl:normalized,companyReference:p.companyReference},p.apiKey);
  const {data,error}=await (auth.supabase as any).rpc("fiscal_provider_api_setup_write_v1",{
    p_escola:p.escolaId,p_provider:p.provider,p_base_url:normalized,p_company_reference:p.companyReference,
    p_sealed_key:sealed,p_expected_revision:p.revision,p_reason:p.reason,
  });
  return error?refusal(error):reply({ok:true,data:{provider:data.provider,baseUrl:data.baseUrl,companyReference:data.companyReference,revision:data.revision,updatedAt:data.updatedAt}});
}
