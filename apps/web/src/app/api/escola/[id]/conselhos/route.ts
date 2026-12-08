import {NextResponse} from "next/server";
import {z} from "zod";
import {createRouteClient} from "@/lib/supabase/route-client";
import {authenticateSetupRequest} from "@/lib/api/setupAccess";
import {resolveEscolaIdForUser} from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic="force-dynamic";
export const revalidate=0;
const uuid=z.string().uuid();
const base=z.object({year:uuid});
const request=z.discriminatedUnion("action",[
 base.extend({action:z.literal("list"),cursor:uuid.optional()}).strict(),
 base.extend({action:z.literal("detail"),turma:uuid,period:uuid}).strict(),
 base.extend({action:z.literal("record"),turma:uuid,period:uuid,expected_id:uuid.nullable(),realizada_em:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),participantes:z.string().trim().min(1).max(4000),deliberacoes:z.string().trim().min(1).max(12000),revisao_motivo:z.string().trim().min(1).max(1000).nullable()}).strict(),
]);
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const input=request.safeParse(await req.json().catch(()=>null));
 if(!input.success)return NextResponse.json({ok:false,error:"Verifique os dados da acta."},{status:400});
 const supabase=await createRouteClient();
 const auth=await authenticateSetupRequest(supabase);
 if(!auth.ok)return auth.response;
 const {id}=await params;
 const escolaId=await resolveEscolaIdForUser(supabase,auth.user.id,id,id);
 if(!escolaId)return NextResponse.json({ok:false,error:"Sem permissão."},{status:403});
 const {year,action}=input.data;
 // RPC revalidates exact live membership, tenant and year for every operation.
 const {data,error}=await (supabase as any).rpc("school_council_minutes_v1",{
  p_escola_id:escolaId,p_year:year,p_action:action,p_turma:action==="list"?null:input.data.turma,
  p_period:action==="list"?null:input.data.period,p_payload:action==="record"?input.data:action==="list"?{cursor:input.data.cursor??null}:null,
 });
 if(error){
  const messages:Record<string,string>={COUNCIL_FORBIDDEN:"Não tem autorização para consultar ou registar actas.",COUNCIL_SCOPE_INVALID:"Turma ou período indisponível.",COUNCIL_CLOSED:"A turma ou o ano lectivo estão encerrados.",COUNCIL_CHANGED:"A acta foi alterada. Actualize antes de continuar.",COUNCIL_INVALID_MINUTES:"Confirme a data, participantes e deliberações."};
  return NextResponse.json({ok:false,error:messages[error.message]??"Não foi possível concluir a operação."},{status:error.code==="42501"?403:error.code==="40001"?409:error.code==="22023"?400:503});
 }
 if(!data?.ok)return NextResponse.json({ok:false,error:"Não foi possível consultar as actas."},{status:503});
 return NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
}
