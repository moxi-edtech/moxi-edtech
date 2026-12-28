import { NextResponse } from "next/server";
import { z } from "zod";
import { summarizeIntake,type IntakeLinkedRequest } from "@/lib/crm/intake-summary";
import { requireCrmRoute } from "@/lib/auth/requireCrmRoute";
import { leadFilterColumns, parseLeadFilters, type LeadFilters } from "@/lib/crm/lead-filters";

export const dynamic = "force-dynamic";
const area = z.enum(["comercial", "implementacao", "suporte", "financeiro", "tecnologia"]);
const uuid = z.string().uuid();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), nome_escola: z.string().trim().min(1).max(255), nome_contacto: z.string().trim().max(255), telefone: z.string().trim().max(50), internal_owner_id: uuid.nullable() }),
  z.object({ action: z.literal("edit"), id: uuid, updated_at: z.string().datetime({ offset: true }).nullable(), internal_owner_id: uuid.nullable(), etapa: z.enum(["prospeccao", "contacto", "apresentacao", "negociacao", "perdido"]), motivo_perda: z.string().trim().max(2000), proxima_acao: z.string().trim().max(255), proxima_acao_data: z.string().datetime({ offset: true }).nullable() }),
  z.object({ action: z.literal("followup"), id: uuid, updated_at: z.string().datetime({offset:true}).nullable(), internal_owner_id: uuid.nullable(), proxima_acao: z.string().trim().max(255), proxima_acao_data: z.string().datetime({offset:true}).nullable() }),
  z.object({ action: z.literal("archive"), id: uuid, updated_at: z.string().datetime({offset:true}).nullable(), archive:z.boolean() }),
  z.object({ action: z.literal("member"), email: z.string().trim().email(), area }),
  z.object({ action: z.literal("member_status"), user_id: uuid, ativo: z.boolean() }),
  z.object({ action: z.literal("member_area"), user_id: uuid, area }),
]);
const fields = "id,nome_escola,nome_contacto,telefone,etapa,motivo_perda,proxima_acao,proxima_acao_data,internal_owner_id,onboarding_request_id,converted_at,updated_at,archived_at,segmento,provincia,contacto_cargo,alunos_faixa,origem_canal,origem_campanha";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  const db = auth.supabase as any;
  const params = new URL(request.url).searchParams;
  const archived = params.get("archived") === "true";
  const page = Number(params.get("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) return json({ error: "Página inválida." }, 400);
  const filters = parseLeadFilters(params);
  if (!filters) return json({ error: "Filtro inválido. Limpe os filtros e tente novamente." }, 400);
  if (auth.area !== "admin") {
    if (archived) return json({error:"Sem permissão."},403);
    const {data, error} = await db.rpc("crm_internal_staff_list", {p_page:page,p_filters:filters});
    if (error) return json({error:"Não foi possível carregar as suas escolas."},error.code === "42501" ? 403 : 500);
    return json(data);
  }
  let all = db.from("crm_leads").select(fields, { count: "exact" });
  for (const key of Object.keys(filters) as Array<keyof LeadFilters>) all = all.eq(leadFilterColumns[key], filters[key]);
  const [leads, members] = await Promise.all([
    (archived ? all.not("archived_at","is",null) : all.is("archived_at",null)).order("updated_at", { ascending: false, nullsFirst: false }).order("id").range(page * 50, page * 50 + 49),
    db.from("crm_internal_members").select("user_id,nome,area,ativo").order("nome").order("user_id"),
  ]);
  if (leads.error || members.error) return json({ error: "Não foi possível carregar as escolas e a equipa. Tente novamente." }, 500);
  const rows=leads.data??[];
  const requestIds=[...new Set<string>(rows.flatMap((lead:{onboarding_request_id:string|null})=>lead.onboarding_request_id?[lead.onboarding_request_id]:[]))];
  // One bounded read for the current page (50 requests, at most 3 revisions per request).
  // No submitted personal fields in the list payload; keep the existing admin RLS.
  let intakeById=new Map<string,IntakeLinkedRequest>();
  let intakeUnavailable=false;
  let documentsUnavailable=false;
  let messagesUnavailable=false;
  const unreadByLead=new Map<string,number>();
  const pendingByLead=new Map<string,number>();
  if(!archived&&requestIds.length){
    const [intake,documentCounts,messageCounts]=await Promise.all([
      db.from("onboarding_requests").select("id,crm_lead_id,status,crm_school_intake(section,status,updated_at)").in("id",requestIds),
      db.rpc("crm_pending_school_document_counts",{p_lead_ids:rows.map((row:{id:string})=>row.id)}),
      db.rpc("crm_unread_school_message_counts",{p_lead_ids:rows.map((row:{id:string})=>row.id)}),
    ]);
    if(messageCounts.error)messagesUnavailable=true;
    else for(const row of messageCounts.data??[])unreadByLead.set(row.lead_id,Number(row.unread_messages));
    if(documentCounts.error)documentsUnavailable=true;
    else for(const row of documentCounts.data??[])pendingByLead.set(row.lead_id,Number(row.pending_documents));
    if(intake.error)intakeUnavailable=true;
    else intakeById=new Map((intake.data??[]).map((row:IntakeLinkedRequest)=>[row.id,row]));
  }
  return json({ leads: rows.map((lead:{id:string;onboarding_request_id:string|null;archived_at?:string|null})=>({...lead,unread_messages:unreadByLead.get(lead.id)??0,pending_documents:pendingByLead.get(lead.id)??0,intake_summary:summarizeIntake(lead,intakeById.get(lead.onboarding_request_id??""))})), intakeUnavailable, documentsUnavailable, messagesUnavailable, total: leads.count, members: members.data, access: {area:"admin",manageTeam:true,editLeads:true,userId:auth.user.id} });
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return json({error:"Pedido inválido."},415);
  const auth = await requireCrmRoute();
  if (!auth.ok) return auth.response;
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Confira os campos e tente novamente." }, 400);
  const db = auth.supabase as any;
  const body = parsed.data;
  if (auth.area !== "admin") {
    if (auth.area !== "comercial" || (body.action !== "create" && body.action !== "edit") || body.internal_owner_id !== auth.user.id)
      return json({error:"Não tem permissão para esta acção."},403);
    const {error} = await db.rpc("crm_internal_staff_save", {p_command:body});
    if (error) return json({error:error.code === "42501" ? "Não tem permissão para esta acção." : error.code === "40001" ? "Esta escola já foi alterada. Actualize a lista." : "Não foi possível guardar. Confira os campos."},error.code === "42501" ? 403 : error.code === "40001" ? 409 : 400);
    return json({ok:true});
  }
  let result;
  switch (body.action) {
    case "create":
      result = await db.from("crm_leads").insert({ nome_escola: body.nome_escola, nome_contacto: body.nome_contacto || null, telefone: body.telefone || null, internal_owner_id: body.internal_owner_id }).select("id").single();
      break;
    case "edit": {
      if (body.etapa === "perdido" && !body.motivo_perda) return json({ error: "Indique por que a escola não avançou." }, 400);
      let query = db.from("crm_leads").update({ internal_owner_id: body.internal_owner_id, etapa: body.etapa, motivo_perda: body.etapa === "perdido" ? body.motivo_perda : null, proxima_acao: body.proxima_acao || null, proxima_acao_data: body.proxima_acao_data })
        .eq("id", body.id).is("archived_at",null).is("converted_at", null).neq("etapa", "ganho");
      query = body.updated_at ? query.eq("updated_at", body.updated_at) : query.is("updated_at", null);
      result = await query.select("id").maybeSingle();
      if (!result.error && !result.data) return json({ error: "Esta escola já foi alterada ou avançou para a activação. Actualize a lista." }, 409);
      break;
    }
    case "followup": {
      let query=db.from("crm_leads").update({internal_owner_id:body.internal_owner_id,proxima_acao:body.proxima_acao||null,proxima_acao_data:body.proxima_acao_data}).eq("id",body.id).is("archived_at",null);
      query=body.updated_at?query.eq("updated_at",body.updated_at):query.is("updated_at",null);
      result=await query.select("id").maybeSingle();
      if(!result.error&&!result.data)return json({error:"Esta escola mudou. Actualize a lista."},409);
      break;
    }
    case "archive":
      result=await db.rpc("crm_archive_lead",{p_id:body.id,p_expected:body.updated_at,p_archive:body.archive});
      break;
    case "member":
      result = await db.rpc("crm_internal_add_member", { p_email: body.email, p_area: body.area });
      break;
    case "member_area":
      result = await db.from("crm_internal_members").update({ area: body.area }).eq("user_id", body.user_id).select("user_id").single();
      break;
    case "member_status":
      result = await db.from("crm_internal_members").update({ ativo: body.ativo }).eq("user_id", body.user_id).select("user_id").single();
      break;
  }
  if (result.error) {
    if (["40001","P0002"].includes(result.error.code)) return json({error:"Esta escola mudou. Actualize a lista."},409);
    if (result.error.code === "42501") return json({ error: "Não tem permissão para esta acção." }, 403);
    if (result.error.code === "23505" && body.action === "member") return json({ error: "Este colaborador já faz parte da equipa." }, 409);
    if (result.error.code === "22023" && body.action === "member") return json({ error: "Não foi encontrada uma conta activa com este e-mail. Confira o endereço." }, 409);
    if (result.error.code === "23514") return json({ error: "Escolha um responsável activo na equipa." }, 409);
    if (["23505", "PGRST116"].includes(result.error.code)) return json({ error: "Não foi possível guardar esta alteração. Actualize a lista e tente novamente." }, 409);
    return json({ error: "Não foi possível concluir a operação." }, 500);
  }
  return json({ ok: true, id: body.action==="create" ? result.data?.id : undefined });
}
