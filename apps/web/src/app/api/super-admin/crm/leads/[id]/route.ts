import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { schoolTrackingUrl } from "@/lib/crm/school-implementation";
import { crmCommercialSchema } from "@/lib/crm/commercial-fiche";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const uuid = z.string().uuid();
const expected = z.string().datetime({offset:true}).nullable();
const command = z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),updated_at:expected,data:crmCommercialSchema}),
  z.object({action:z.literal("note"),updated_at:expected,data:z.object({notes:z.string().trim().min(1).max(4000)})}),
  z.object({action:z.literal("convert"),updated_at:expected,data:z.object({}).strict()}),
  z.object({
    action: z.literal("follow_up"), updated_at: expected,
    data: z.object({ proxima_acao: z.string().trim().max(255), proxima_acao_data: z.string().datetime({ offset: true }).nullable() }).strict()
      .refine(fields => !!fields.proxima_acao || fields.proxima_acao_data === null),
  }),
]);
export async function GET(_req: Request,{params}:{params:Promise<{id:string}>}) {
  const auth=await requireCrmRoute();
  if(!auth.ok) return auth.response;
  if(auth.area!=="admin") return json({error:"Sem permissão."},403);
  const {id}=await params;
  if(!uuid.safeParse(id).success) return json({error:"Escola inválida."},400);
  const db=auth.supabase as any;
  const [lead,history]=await Promise.all([
    db.from("crm_leads").select("id,nome_escola,nome_contacto,telefone,email,segmento,alunos_estimados,plano_estimado,trial_days,taxa_ativacao,mensalidade_kz,commercial_status,etapa,motivo_perda,proxima_acao,proxima_acao_data,curriculum_preset,niveis_ensino,contacto_secretaria,contacto_financeiro,contacto_pedagogico,proposal_file_name,onboarding_request_id,updated_at").eq("id",id).maybeSingle(),
    db.rpc("crm_commercial_history",{p_id:id}),
  ]);
  if(lead.error) return json({error:"Não foi possível carregar a ficha."},500);
  if(!lead.data) return json({error:"Escola não encontrada."},404);
  if(history.error) return json({error:"Não foi possível carregar o histórico."},500);
  let implementation = null;
  let implementationUnavailable = false;
  const requestId: unknown = lead.data.onboarding_request_id;
  if (requestId && uuid.safeParse(requestId).success) {
    const [request, steps, documents] = await Promise.all([
      db.from("onboarding_requests").select("id,status,updated_at,ano_letivo,estrutura_conferida_em,tracking_token,financeiro,condicoes_publicadas,cursos_curriculares,curso_personalizado").eq("id", requestId).maybeSingle(),
      db.from("onboarding_steps").select("id,title,status").eq("onboarding_id",requestId).order("created_at").order("deadline_at").limit(30),
      db.from("onboarding_uploads").select("id,original_name,status,intake_category").eq("onboarding_id",requestId).order("created_at",{ascending:false}).limit(30),
    ]);
    if (request.error || !request.data || steps.error || documents.error) implementationUnavailable = true;
    else {
      const { tracking_token, ...row } = request.data;
      const finance = row.financeiro && typeof row.financeiro === "object" ? row.financeiro : {};
      implementation = {
        ...row,
        financeiro: { plano_interesse: finance.plano_interesse, taxa_ativacao: finance.taxa_ativacao },
        public_url: row.status !== "cancelado" ? schoolTrackingUrl(tracking_token) : null,
        steps: steps.data ?? [],
        documents: (documents.data ?? []).map((d: { id: string; original_name: string | null; status: string; intake_category: string | null }) =>
          ({ id: d.id, name: d.original_name, status: d.status, category: d.intake_category })),
      };
    }
  }
  return json({lead:lead.data,history:history.data,implementation,implementationUnavailable});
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
  if (action === "follow_up") {
    let query = (auth.supabase as any).from("crm_leads")
      .update({ proxima_acao: data.proxima_acao || null, proxima_acao_data: data.proxima_acao_data })
      .eq("id", id);
    query = updated_at ? query.eq("updated_at", updated_at) : query.is("updated_at", null);
    const { data: saved, error } = await query.select("id").maybeSingle();
    if (error) return json({ error: "Não foi possível guardar o próximo passo." }, error.code === "42501" ? 403 : 500);
    if (!saved) return json({ error: "A ficha mudou. Actualiza antes de guardar." }, 409);
    return json({ id: saved.id });
  }
  const result=await (auth.supabase as any).rpc("crm_commercial_command",{p_id:id,p_expected:updated_at,p_action:action,p_data:data});
  if(result.error) {
    const code=result.error.code;
    return json({error:code==="40001"?"A ficha mudou. Actualize antes de continuar.":code==="22023"?"Confira as condições comerciais e a etapa.":code==="42501"?"Sem permissão.":"Não foi possível concluir a operação."},code==="40001"?409:code==="22023"?400:code==="42501"?403:code==="P0002"?404:500);
  }
  return json(result.data);
}
