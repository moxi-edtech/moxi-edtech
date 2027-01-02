import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { apiConfigurationKey, normalizeFiscalApiUrl, openFiscalApiKey, sealFiscalApiKey } from "@/lib/fiscal/providers/api-configuration-crypto";
import { checkFiscalCredentials, credentialHostAllowed } from "@/lib/fiscal/providers/credential-check";
import { createInstalledFiscalPlugs } from "@/lib/fiscal/providers/plugs";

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
const testSchema = z.object({ action: z.literal("test"), escolaId: uuid, provider: schema.shape.provider, revision: z.number().int().min(1).max(2147483646) }).strict();
const plug = (code: string) => createInstalledFiscalPlugs().find(p => p.code === code) ?? null;
const key = () => apiConfigurationKey(process.env.FISCAL_API_CONFIGURATION_KEY_V1);
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers });

const shown = (c: any) => ({provider:c.provider,baseUrl:c.baseUrl,companyReference:c.companyReference,revision:c.revision,updatedAt:c.updatedAt,verifiedAt:c.verifiedAt??null});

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
  const db=auth.supabase as any;
  const [{data,error},issuer]=await Promise.all([
    db.rpc("fiscal_provider_api_setup_read_v1",{p_escola:school.data}), db.rpc("fiscal_issuer_status_v1",{p_escola:school.data}),
  ]);
  if(error||issuer.error) return refusal(error??issuer.error);
  // Explicit projection: never forward a secret or an unreviewed RPC field.
  return reply({ok:true,data:{
    binding: data.binding === true, shared: data.shared === true, keyReady: key() !== null,
    providers: (data.providers ?? []).map((p:any)=>({code:p.code,name:p.name,testable:!!plug(p.code)?.credentials})),
    configurations: (data.configurations ?? []).map(shown),
    issuer: {own:issuer.data.own?.missing??[],external:(issuer.data.external??[]).map((x:any)=>({code:x.code,name:x.name,testOnly:x.test_only===true,missing:x.missing??[]})),testProvider:issuer.data.test_provider??null},
  }});
}

export async function POST(req: Request) {
  const auth=await requireSuperAdminRoute(); if(!auth.ok) return auth.response;
  const origin=req.headers.get("origin");
  if(!origin||origin!==new URL(req.url).origin) return reply({ok:false,error:"Pedido recusado."},403);
  const body=await req.json().catch(()=>null);
  const test=testSchema.safeParse(body);
  if(test.success) return testConnection(auth.user.id,test.data);
  const parsed=schema.safeParse(body);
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
  return error?refusal(error):reply({ok:true,data:shown(data)});
}

/** Proves the stored key with its own provider. Issues nothing and opens nothing. */
async function testConnection(actor: string, p: z.infer<typeof testSchema>) {
  const provider=plug(p.provider);
  if(!provider?.credentials) return reply({ok:false,error:"Este fornecedor ainda não permite testar a ligação."},409);
  const encryptionKey=key();
  if(!encryptionKey) return reply({ok:false,error:"O armazenamento seguro ainda não está disponível."},503);
  const db=createServiceRoleClient() as any;
  const args={p_actor:actor,p_escola:p.escolaId,p_provider:p.provider,p_revision:p.revision};
  const stored=await db.rpc("fiscal_provider_api_setup_verify_v1",args);
  if(stored.error) return refusal(stored.error);
  const {baseUrl,companyReference,sealedKey}=stored.data;
  if(!credentialHostAllowed(provider,baseUrl)) return reply({ok:false,error:"O endereço guardado não pertence a este fornecedor."},409);
  let apiKey: string;
  try { apiKey=openFiscalApiKey(encryptionKey,{school:p.escolaId,provider:p.provider,baseUrl,companyReference},sealedKey); }
  catch { return reply({ok:false,error:"A chave guardada já não pode ser lida. Introduza-a novamente."},409); }
  const result=await checkFiscalCredentials(provider,{baseUrl,companyReference,apiKey});
  if(result==="unavailable") return reply({ok:false,error:"O fornecedor não respondeu. Nada foi alterado."},503);
  const {data,error}=await db.rpc("fiscal_provider_api_setup_verify_v1",{...args,p_result:result==="ok"?"verified":"refused"});
  if(error) return refusal(error);
  return result==="ok"?reply({ok:true,data:shown(data)}):reply({ok:false,error:"O fornecedor recusou esta chave ou empresa.",data:shown(data)},422);
}
