import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { ACADEMIC_ACTION_ROLES } from "@/lib/portal-actions/academic";
import { dispatchDirectorNotificacao } from "@/lib/notificacoes/dispatchDirectorNotificacao";
import { resolveReopeningExpiry, REOPENING_VALIDITY_ERROR, formatExpiryLuanda } from "@/lib/academico/reopening-validity";
import { signalCommittedPushNotifications } from "@/lib/notificacoes/signalCommittedPushNotifications";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const ROLES = ACADEMIC_ACTION_ROLES;
const Validity = z.union([
  z.object({ tipo: z.literal("preset"), horas: z.union([z.literal(1), z.literal(4), z.literal(24)]) }),
  z.object({ tipo: z.literal("ate"), expiraEm: z.string().datetime() }),
]);
const Body = z.object({ id: z.string().uuid(), status: z.enum(["APROVADO", "REJEITADO", "EXPIRADO"]), motivo_decisao: z.string().trim().min(5).max(1000), validade: Validity.optional(), duracao_horas: z.union([z.literal(1), z.literal(4), z.literal(24)]).optional(), review_revision:z.string().regex(/^[a-f0-9]{32}$/).optional() });

export async function GET(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const scope = new URL(req.url).searchParams;
  const actor = scope.get("actor");
  const school = scope.get("school");
  const legacySchool = scope.get("escolaId");
  if ((actor !== null || school !== null) && (!actor || !school || actor !== auth.user.id) || (legacySchool && school && legacySchool !== school)) return NextResponse.json({ ok: false, error: "Contexto de acesso alterado." }, { status: 403 });
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school ?? legacySchool ?? undefined);
  if (!escolaId || ((school??legacySchool) && escolaId!==(school??legacySchool))) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...ROLES] });
  if (authz.error && !(school && actor===auth.user.id && escolaId===school && await hasPedagogicalCapability(supabase,escolaId,"grades.reopen"))) return authz.error;
  const requestedStatus = scope.get("status") ?? "PENDENTE";
  const detail=scope.get("detail")==="1";
  const page=z.coerce.number().int().min(1).max(2001).safeParse(scope.get("page")??1);
  if(!page.success)return NextResponse.json({ok:false,error:"Página inválida."},{status:400});
  if(detail&&!scope.get("requestId"))return NextResponse.json({ok:false,error:"Pedido obrigatório."},{status:400});
  if (!["PENDENTE", "APROVADO", "HISTORICO"].includes(requestedStatus)) {
    return NextResponse.json({ ok: false, error: "Estado inválido." }, { status: 400 });
  }
  const now = new Date().toISOString();
  let query = supabase.from("excecoes_pauta").select("id, turma_id, disciplina_id, trimestre, status, motivo, expira_em, created_at, solicitado_por, user_id, disciplina_catalogo_id, ano_letivo_id, decidido_em, decisao_motivo", { count: "exact" }).eq("escola_id", escolaId).order("created_at", { ascending: requestedStatus === "PENDENTE" }).order("id").range(detail?0:(page.data-1)*50,detail?0:page.data*50-1);
  if (!detail) query = requestedStatus === "HISTORICO" ? query.or(`status.in.(REJEITADO,EXPIRADO),and(status.eq.APROVADO,expira_em.lte.${now})`) : query.eq("status", requestedStatus);
  if (!detail && requestedStatus === "APROVADO") query = query.gt("expira_em", now);
  const requestId = scope.get("requestId");
  if (requestId && !z.string().uuid().safeParse(requestId).success) return NextResponse.json({ ok: false, error: "Pedido inválido." }, { status: 400 });
  if (requestId) query = query.eq("id", requestId);
  const { data, error, count } = await query;
  if (error) { console.error("[reabertura] lookup failed", error); return NextResponse.json({ ok: false, error: "Não foi possível consultar as exceções. Tente novamente." }, { status: 500 }); }
  const rows = data ?? [];
  if(detail&&!rows.length)return NextResponse.json({ok:false,error:"Pedido indisponível."},{status:404});
  if(count===null)return NextResponse.json({ok:false,error:"Contagem indisponível."},{status:503});
  if(scope.get("summary")==="1"&&!detail)return NextResponse.json({ok:true,total:count,items:[]},{headers:{"Cache-Control":"private, no-store"}});
  let review:Record<string,unknown>|null=null;
  if(detail){
    const projection=await supabase.rpc("school_reopening_review_v1",{p_school:escolaId,p_request:requestId,p_offset:(page.data-1)*50}).abortSignal(req.signal);
    if(projection.error||!projection.data?.ok||projection.data.request_id!==requestId){
      review={request_id:requestId,available:false,can_approve:false,reason:"Não foi possível consultar a pauta autorizada. A aprovação está indisponível.",items:[],assessments:[],total:0};
    } else review=projection.data;
  }
  const turmaIds = [...new Set(rows.map((item: any) => item.turma_id))];
  const disciplinaIds = [...new Set(rows.map((item: any) => (item.disciplina_catalogo_id ?? item.disciplina_id)).filter(Boolean))];
  const userIds = [...new Set(rows.map((item: any) => item.user_id).filter(Boolean))];
  const [{ data: turmas, error: turmaError }, { data: disciplinas, error: disciplinaError }, { data: profiles, error: profileError }] = await Promise.all([
    turmaIds.length ? supabase.from("turmas").select("id, nome").eq("escola_id", escolaId).in("id", turmaIds) : Promise.resolve({ data: [], error: null }),
    disciplinaIds.length ? supabase.from("disciplinas_catalogo").select("id, nome").eq("escola_id", escolaId).in("id", disciplinaIds) : Promise.resolve({ data: [], error: null }),
    userIds.length ? authz.error
      ? supabase.rpc("tenant_profiles_by_ids",{p_user_ids:userIds})
      : supabase.from("profiles").select("user_id, nome").eq("escola_id", escolaId).in("user_id", userIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (turmaError || disciplinaError || profileError) return NextResponse.json({ok:false,error:"Não foi possível identificar os vínculos dos pedidos. Tente novamente."},{status:503});
  const turmaNames = new Map((turmas ?? []).map((row: any) => [row.id, row.nome] as const));
  const disciplinaNames = new Map((disciplinas ?? []).map((row: any) => [row.id, row.nome] as const));
  const profileNames = new Map((profiles ?? []).map((row: any) => [row.user_id, row.nome] as const));
  return NextResponse.json({ ok: true, escolaId,userId:auth.user.id,page:page.data,review,total: count ?? rows.length, partial: (count ?? 0) > rows.length, items: rows.map((item: any) => ({ ...item, turma_nome: turmaNames.get(item.turma_id) ?? "Turma não identificada", disciplina_nome: disciplinaNames.get(item.disciplina_catalogo_id ?? item.disciplina_id) ?? "Disciplina não identificada", professor_nome: profileNames.get(item.user_id) ?? "Professor não identificado" })) },{headers:{"Cache-Control":"private, no-store"}});
}

export async function PATCH(req: Request) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const scope = new URL(req.url).searchParams;
  const actor = scope.get("actor");
  const school = scope.get("school");
  const legacySchool = scope.get("escolaId");
  if ((actor !== null || school !== null) && (!actor || !school || actor !== auth.user.id) || (legacySchool && school && legacySchool !== school)) return NextResponse.json({ ok: false, error: "Contexto de acesso alterado." }, { status: 403 });
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id, school ?? legacySchool ?? undefined);
  if (!escolaId || ((school??legacySchool) && escolaId!==(school??legacySchool))) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...ROLES] });
  if (authz.error && !(school && actor===auth.user.id && escolaId===school && await hasPedagogicalCapability(supabase,escolaId,"grades.reopen"))) return authz.error;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos" }, { status: 400 });
  if (parsed.data.motivo_decisao.trim().length < 5) {
    return NextResponse.json({ ok: false, error: "Indica o motivo da decisão (mínimo 5 caracteres)." }, { status: 400 });
  }
  if(parsed.data.status==="APROVADO"){
    if(!parsed.data.review_revision)return NextResponse.json({ok:false,error:"Abra a pauta antes de aprovar."},{status:409});
    const validity = parsed.data.validade ?? (parsed.data.duracao_horas ? { tipo:"preset" as const, horas:parsed.data.duracao_horas } : null);
    const expiry = validity ? resolveReopeningExpiry(validity) : null;
    if(!expiry)return NextResponse.json({ok:false,error:REOPENING_VALIDITY_ERROR},{status:400});
    const {data:requestRow}=await supabase.from("excecoes_pauta").select("user_id").eq("id",parsed.data.id).eq("escola_id",escolaId).maybeSingle();
    let {data:item,error}=await supabase.rpc("approve_reviewed_reopening_v2",{
      p_school:escolaId,p_request:parsed.data.id,p_revision:parsed.data.review_revision,
      p_reason:parsed.data.motivo_decisao,p_expira_em:expiry.toISOString()
    });
    // Pré-SQL: presets até 24h usam a v1 instalada; data própria exige a v2.
    if(error && validity?.tipo==="preset" && (error.code==="PGRST202"||error.code==="42883")){
      ({data:item,error}=await supabase.rpc("approve_reviewed_reopening_v1",{
        p_school:escolaId,p_request:parsed.data.id,p_revision:parsed.data.review_revision,
        p_reason:parsed.data.motivo_decisao,p_hours:validity.horas
      }));
    }
    if(error||!item?.id)return NextResponse.json({ok:false,error:error?.code==="42501"?"Não tem autorização para esta decisão.":error?.code==="22023"?REOPENING_VALIDITY_ERROR:"A pauta ou o pedido mudou, ou está a ser actualizado. Consulte novamente."},{status:error?.code==="42501"?403:error?.code==="22023"?400:409});
    const ate=formatExpiryLuanda(item.expira_em);
    await dispatchDirectorNotificacao({supabase,escolaId,key:"REABERTURA_DECIDIDA",params:{decisao:"APROVADO",validadeAte:ate},actorId:auth.user.id,agrupamentoSufixo:parsed.data.id}).catch(()=>null);
    if(requestRow?.user_id && requestRow.user_id!==auth.user.id){
      try{
        const {data:evento}=await supabase.from("eventos").insert({escola_id:escolaId,tipo:"notas.reabertura_decidida",payload:{request_id:parsed.data.id,expira_em:item.expira_em},actor_id:auth.user.id,entidade_tipo:"notificacao_professor"}).select("id").single();
        if(evento?.id){
          await supabase.from("notificacoes").insert({escola_id:escolaId,evento_id:evento.id,destinatario_id:requestRow.user_id,titulo:"Reabertura de notas aprovada",corpo:ate?`Pode lançar as notas até ${ate}.`:null,prioridade:"aviso",action_label:"Lançar notas",gatilho:"H",tipo:"A",agrupamento_chave:`reabertura_decidida_professor:${parsed.data.id}`});
          await signalCommittedPushNotifications({escolaId,eventoId:evento.id}).catch(()=>null);
        }
      }catch{/* aviso ao professor é best-effort; a validade está na pauta */}
    }
    return NextResponse.json({ok:true,item},{headers:{"Cache-Control":"private, no-store"}});
  }
  const { data, error } = await supabase.from("excecoes_pauta").update({ status: parsed.data.status, aprovado_por: auth.user.id, decidido_em: new Date().toISOString(), decisao_motivo: parsed.data.motivo_decisao, expira_em: new Date().toISOString() }).eq("id", parsed.data.id).eq("escola_id", escolaId).eq("status", parsed.data.status === "EXPIRADO" ? "APROVADO" : "PENDENTE").neq("user_id",auth.user.id).gt("expira_em",new Date().toISOString()).select("id, status, expira_em, decidido_em, decisao_motivo").maybeSingle();
  if (error) { console.error("[reabertura] decision failed", error); return NextResponse.json({ok:false,error:error.code === "42501" ? "Não tem autorização para esta decisão ou o pedido já não é válido." : "Não foi possível guardar a decisão. Actualize a lista antes de repetir."},{status:error.code === "42501" ? 403 : 500}); }
  if (!data) return NextResponse.json({ ok: false, error: "Solicitação não encontrada ou já decidida." }, { status: 409 });
  await dispatchDirectorNotificacao({supabase,escolaId,key:"REABERTURA_DECIDIDA",params:{decisao:parsed.data.status},actorId:auth.user.id,agrupamentoSufixo:parsed.data.id}).catch(()=>null);
  return NextResponse.json({ ok: true, item: data },{headers:{"Cache-Control":"private, no-store"}});
}
