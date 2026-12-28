import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { schoolTrackingUrl } from "@/lib/crm/school-links";
import { createSchoolIntakeAccess } from "@/lib/crm/school-intake-access";
import { readSchoolContacts } from "@/lib/crm/school-contacts";
import { crmCommercialSchema } from "@/lib/crm/commercial-fiche";
import { mergeRelatedLeads, phoneKey, phonePattern, readLeadRequest } from "@/lib/crm/lead-request";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const uuid = z.string().uuid();
const expected = z.string().datetime({offset:true}).nullable();
const command = z.discriminatedUnion("action",[
  z.object({action:z.literal("record_payment"),updated_at:expected,data:z.object({kind:z.enum(["mensalidade","activacao","outro"]),amount_kz:z.number().int().min(1).max(100000000),paid_on:z.string().regex(/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/).refine(v=>{const d=new Date(v+"T00:00:00Z");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;}),reference:z.string().trim().min(2).max(160)}).strict()}),
  z.object({action:z.literal("void_payment"),updated_at:expected,data:z.object({id:uuid,reason:z.string().trim().min(2).max(500)}).strict()}),
  z.object({action:z.literal("save"),updated_at:expected,data:crmCommercialSchema}),
  z.object({action:z.literal("note"),updated_at:expected,data:z.object({notes:z.string().trim().min(1).max(4000)})}),
  z.object({action:z.literal("prepare_intake"),updated_at:expected,data:z.object({}).strict()}),
  z.object({action:z.literal("convert"),updated_at:expected,data:z.object({}).strict()}),
  z.object({action:z.literal("follow_up"),updated_at:expected,data:z.object({proxima_acao:z.string().trim().max(255),proxima_acao_data:z.string().datetime({offset:true}).nullable(),internal_owner_id:uuid.nullable()}).strict().refine(v=>!!v.proxima_acao||v.proxima_acao_data===null)}),
]);
export async function GET(_req: Request,{params}:{params:Promise<{id:string}>}) {
  const auth=await requireCrmRoute();
  if(!auth.ok) return auth.response;
  if(auth.area!=="admin") return json({error:"Sem permissão."},403);
  const {id}=await params;
  if(!uuid.safeParse(id).success) return json({error:"Escola inválida."},400);
  const db=auth.supabase as any;
  const [lead,history,payments,proposals]=await Promise.all([
    db.from("crm_leads").select("id,nome_escola,nome_contacto,telefone,email,segmento,alunos_estimados,plano_estimado,trial_days,taxa_ativacao,taxa_ativacao_original,mensalidade_kz,commercial_status,etapa,motivo_perda,proxima_acao,proxima_acao_data,internal_owner_id,curriculum_preset,niveis_ensino,contacto_secretaria,contacto_financeiro,contacto_pedagogico,proposal_file_name,onboarding_request_id,updated_at,archived_at").eq("id",id).maybeSingle(),
    db.rpc("crm_commercial_history",{p_id:id}),
    db.from("crm_payment_confirmations").select("id,kind,amount_kz,paid_on,reference,confirmed_at,voided_at,void_reason").eq("crm_lead_id",id).order("confirmed_at",{ascending:false}).order("id").limit(100),
    db.from("crm_proposal_versions").select("id,source,snapshot,created_at").eq("crm_lead_id",id).order("created_at",{ascending:false}).order("id").limit(100),
  ]);
  if(lead.error) return json({error:"Não foi possível carregar a ficha."},500);
  if(!lead.data) return json({error:"Escola não encontrada."},404);
  if(history.error) return json({error:"Não foi possível carregar o histórico."},500);
  if(payments.error) return json({error:"Não foi possível carregar os pagamentos."},500);
  if(proposals.error) return json({error:"Não foi possível carregar as propostas."},500);
  // Contexto do pedido: uma falha aqui não impede abrir a ficha, mas é assinalada.
  const phone=phoneKey(lead.data.telefone);
  const none={data:[],error:null};
  const relatedFields="id,nome_escola,telefone,created_at,archived_at";
  const [request,samePhone,sameEmail]=await Promise.all([
    db.from("marketing_leads").select("created_at,origem,metadata_json").eq("crm_lead_id",id).order("created_at",{ascending:false}).limit(1),
    phone?db.from("crm_leads").select(relatedFields).like("telefone",phonePattern(phone)).neq("id",id).order("created_at",{ascending:false}).limit(50):none,
    lead.data.email?db.from("crm_leads").select(relatedFields).eq("email",lead.data.email).neq("id",id).order("created_at",{ascending:false}).limit(5):none,
  ]);
  const leadRequest=readLeadRequest(request.data?.[0]);
  const relatedLeads=mergeRelatedLeads((samePhone.data??[]).filter((row:{telefone:string|null})=>phoneKey(row.telefone)===phone),sameEmail.data??[]);
  const leadRequestUnavailable=!!(request.error||samePhone.error||sameEmail.error);
  let implementation=null;
  let implementationUnavailable=false;
  if(lead.data.onboarding_request_id){
    const requestId=lead.data.onboarding_request_id;
    // Validate the reciprocal binding before reading any request-scoped data.
    const link=await db.from("onboarding_requests").select("id,status,crm_intake_only,updated_at,ano_letivo,estrutura_conferida_em,estrutura_revisao_obrigatoria,escola_id,escola_nome,escola_nif,escola_provincia,tracking_token,financeiro,condicoes_publicadas,cursos_curriculares,curso_personalizado,crm_lead_id,utilizadores").eq("id",requestId).eq("crm_lead_id",id).maybeSingle();
    if(link.error||!link.data) implementationUnavailable=true;
    else {
      const [steps,documents]=await Promise.all([
        db.from("onboarding_steps").select("id,step_code,title,status").eq("onboarding_id",requestId).order("created_at").order("id").limit(30),
        db.from("onboarding_uploads").select("id,original_name,status,intake_category").eq("onboarding_id",requestId).order("created_at",{ascending:false}).order("id").limit(30),
      ]);
      if(steps.error||documents.error) implementationUnavailable=true;
      else {
        const {tracking_token,crm_lead_id,financeiro,utilizadores,...row}=link.data;
        const finance=financeiro&&typeof financeiro==="object"?financeiro:{};
        const publicUrl=schoolTrackingUrl(tracking_token,row.status);
        const access=publicUrl&&!lead.data.archived_at?createSchoolIntakeAccess(tracking_token):null;
        implementation={...row,contactos:readSchoolContacts(utilizadores),financeiro:{plano_interesse:finance.plano_interesse,taxa_ativacao:finance.taxa_ativacao,taxa_ativacao_original:finance.taxa_ativacao_original,mensalidade_kz:finance.mensalidade_kz,trial_days:finance.trial_days},public_url:publicUrl&&access?publicUrl+"#acesso="+encodeURIComponent(access):null,steps:steps.data??[],documents:(documents.data??[]).map((d:any)=>({id:d.id,name:d.original_name,status:d.status,category:d.intake_category}))};
      }
    }
  }
  // The attachment path never crosses the browser boundary.
  const versions=(proposals.data??[]).map((v:any)=>{const {proposal_file_path,...snapshot}=v.snapshot??{};return {...v,snapshot,has_attachment:typeof proposal_file_path==="string"};});
  return json({lead:lead.data,history:history.data,proposals:versions,payments:payments.data??[],implementation,implementationUnavailable,leadRequest,relatedLeads,leadRequestUnavailable});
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
    return json({error:code==="23505"?"Já existe um pagamento com esta referência.":code==="40001"?"A ficha mudou. Actualize antes de continuar.":code==="23514"?"Escolha um responsável activo.":code==="22023"?"Confira as condições comerciais e a etapa.":code==="42501"?"Sem permissão.":"Não foi possível concluir a operação."},code==="23505"?409:code==="40001"?409:code==="23514"?409:code==="22023"?400:code==="42501"?403:code==="P0002"?404:500);
  }
  return json(result.data);
}
