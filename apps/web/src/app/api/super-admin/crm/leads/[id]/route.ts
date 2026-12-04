import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { crmCommercialSchema } from "@/lib/crm/commercial-fiche";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const uuid = z.string().uuid();
const expected = z.string().datetime({offset:true}).nullable();
const command = z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),updated_at:expected,data:crmCommercialSchema}),
  z.object({action:z.literal("note"),updated_at:expected,data:z.object({notes:z.string().trim().min(1).max(4000)})}),
  z.object({action:z.literal("convert"),updated_at:expected,data:z.object({}).strict()}),
]);
export async function GET(_req: Request,{params}:{params:Promise<{id:string}>}) {
  const auth=await requireCrmRoute();
  if(!auth.ok) return auth.response;
  if(auth.area!=="admin") return json({error:"Sem permissão."},403);
  const {id}=await params;
  if(!uuid.safeParse(id).success) return json({error:"Escola inválida."},400);
  const db=auth.supabase as any;
  const [lead,history,proposals]=await Promise.all([
    db.from("crm_leads").select("id,nome_escola,nome_contacto,telefone,email,segmento,alunos_estimados,plano_estimado,trial_days,taxa_ativacao,mensalidade_kz,commercial_status,etapa,motivo_perda,curriculum_preset,niveis_ensino,contacto_secretaria,contacto_financeiro,contacto_pedagogico,proposal_file_name,onboarding_request_id,updated_at,archived_at").eq("id",id).maybeSingle(),
    db.rpc("crm_commercial_history",{p_id:id}),
    db.from("crm_proposal_versions").select("id,source,snapshot,created_at").eq("crm_lead_id",id).order("created_at",{ascending:false}).order("id").limit(100),
  ]);
  if(lead.error) return json({error:"Não foi possível carregar a ficha."},500);
  if(!lead.data) return json({error:"Escola não encontrada."},404);
  if(history.error) return json({error:"Não foi possível carregar o histórico."},500);
  if(proposals.error) return json({error:"Não foi possível carregar as propostas."},500);
  let onboarding=null;
  if(lead.data.onboarding_request_id){
    const link=await db.from("onboarding_requests").select("id,tracking_token,status,crm_lead_id").eq("id",lead.data.onboarding_request_id).maybeSingle();
    if(link.error) return json({error:"Não foi possível confirmar a activação."},500);
    if(link.data?.crm_lead_id===id) onboarding=link.data;
  }
  // The attachment path never crosses the browser boundary.
  const versions=(proposals.data??[]).map((v:any)=>{const {proposal_file_path,...snapshot}=v.snapshot??{};return {...v,snapshot,has_attachment:typeof proposal_file_path==="string"};});
  return json({lead:lead.data,history:history.data,proposals:versions,onboarding});
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const auth=await requireCrmRoute();
  if(!auth.ok) return auth.response;
  if(auth.area!=="admin") return json({error:"Sem permissão."},403);
  if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json") return json({error:"Pedido inválido."},415);
  const {id}=await params;
  const input=command.safeParse(await req.json().catch(()=>null));
  if(!uuid.safeParse(id).success||!input.success) return json({error:"Confira os dados e os valores comerciais."},400);
  const {action,updated_at,data}=input.data;
  const result=await (auth.supabase as any).rpc("crm_commercial_command",{p_id:id,p_expected:updated_at,p_action:action,p_data:data});
  if(result.error) {
    const code=result.error.code;
    return json({error:code==="40001"?"A ficha mudou. Actualize antes de continuar.":code==="22023"?"Confira as condições comerciais e a etapa.":code==="42501"?"Sem permissão.":"Não foi possível concluir a operação."},code==="40001"?409:code==="22023"?400:code==="42501"?403:code==="P0002"?404:500);
  }
  return json(result.data);
}
