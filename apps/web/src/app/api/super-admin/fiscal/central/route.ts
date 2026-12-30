import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";
import { createFiscalPlugRegistry } from "@/lib/fiscal/providers/plugs";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const uuid = z.string().uuid();
const schema = z.object({
 escolaId: uuid, key: uuid, action: z.enum(["create","test","activate","disable"]),
 provider: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/).nullable(),
 connectionId: uuid.nullable(), expectedActive: uuid.nullable(),
 reason: z.string().trim().min(10).max(500),
}).strict();
function unavailable() { return NextResponse.json({ok:false,error:"Central fiscal sandbox indisponível."},{status:503,headers}); }
function failure(error: {code?:string;message?:string}) {
 const messages: Record<string,string> = {
  FISCAL_ADMIN_FORBIDDEN:"Sem autorização.", FISCAL_ADMIN_CONNECTION_SCOPE:"Ligação fora da escola.",
  FISCAL_ADMIN_NO_BINDING:"Configure primeiro o vínculo fiscal da escola.",
  FISCAL_ADMIN_SHARED_COMPANY:"Empresa partilhada ou vínculo alterado; operação bloqueada.",
  FISCAL_ADMIN_STALE:"Configuração alterada. Actualize e reveja a decisão.",
  FISCAL_ADMIN_PENDING:"Resolva as operações pendentes no fornecedor original antes de alterar a ligação.",
  FISCAL_ADMIN_TEST_REQUIRED:"Teste primeiro esta ligação.",
  FISCAL_ADMIN_ADAPTER_UNAVAILABLE:"Este fornecedor ainda não está aprovado para testes.",
  FISCAL_ADMIN_PLUG_UNKNOWN:"Fornecedor não registado.",
  FISCAL_ADMIN_REPLAY_CONFLICT:"Esta chave pertence a outra decisão.",
  FISCAL_ADMIN_LIMIT:"Limite de ligações atingido.",
 };
 const msg=messages[error.message ?? ""];
 return NextResponse.json({ok:false,error:msg ?? "Não foi possível concluir a operação fiscal."},
 {status:error.code==="42501"?403:msg?409:503,headers});
}
export async function GET(req: Request) {
 const auth=await requireSuperAdminRoute(); if(!auth.ok) return auth.response;
 if(process.env.FISCAL_ADMIN_SANDBOX!=="1") return unavailable();
 const school=uuid.safeParse(new URL(req.url).searchParams.get("escolaId"));
 if(!school.success) return NextResponse.json({ok:false,error:"Escola inválida."},{status:400,headers});
 const {data,error}=await (auth.supabase as any).rpc("fiscal_provider_admin_read_sandbox",{p_escola:school.data});
 if(error) return failure(error);
 // The catalogue says what is approved; only this deployment knows which adapters it carries.
 const registry=createFiscalPlugRegistry();
 const plugs=(data.plugs as {code:string}[]).map(plug=>({...plug,installed:registry.installed(plug.code,"sandbox")!==null}));
 return NextResponse.json({ok:true,data:{...data,plugs}},{headers});
}
/** The plug answers for itself before a test is recorded. Nothing is issued. */
async function plugAnswers(supabase: any,escolaId: string,connectionId: string|null) {
 const {data,error}=await supabase.rpc("fiscal_provider_admin_read_sandbox",{p_escola:escolaId});
 if(error) return failure(error);
 const connection=(data.connections as {id:string;provider_code:string}[]).find(c=>c.id===connectionId);
 // Not listed for this school: the command below refuses it with its own reason.
 if(!connection) return null;
 const provider=createFiscalPlugRegistry().installed(connection.provider_code,"sandbox");
 if(!provider) return NextResponse.json({ok:false,error:"O adaptador deste fornecedor não está instalado."},{status:409,headers});
 let timer: ReturnType<typeof setTimeout>|undefined;
 const available=await Promise.race([
  provider.healthCheck({empresaId:data.empresa_id,connectionId:connection.id,environment:"sandbox"}).then(r=>r.available,()=>false),
  new Promise<false>(resolve=>{timer=setTimeout(()=>resolve(false),10_000);}),
 ]).finally(()=>clearTimeout(timer));
 return available?null:NextResponse.json({ok:false,error:"O fornecedor não respondeu ao teste. Nada foi registado."},{status:409,headers});
}
export async function POST(req: Request) {
 const auth=await requireSuperAdminRoute(); if(!auth.ok) return auth.response;
 if(process.env.FISCAL_ADMIN_SANDBOX!=="1") return unavailable();
 const parsed=schema.safeParse(await req.json().catch(()=>null));
 if(!parsed.success) return NextResponse.json({ok:false,error:"Pedido inválido."},{status:400,headers});
 const p=parsed.data;
 if(p.action==="test"){const refused=await plugAnswers(auth.supabase,p.escolaId,p.connectionId);if(refused) return refused;}
 const {data,error}=await (auth.supabase as any).rpc("fiscal_provider_admin_command_sandbox",{
 p_escola:p.escolaId,p_key:p.key,p_action:p.action,p_provider:p.provider,p_connection:p.connectionId,
 p_expected_active:p.expectedActive,p_reason:p.reason,
 });
 return error?failure(error):NextResponse.json({ok:true,data},{headers});
}
