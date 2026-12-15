import { NextResponse } from "next/server";
import { z } from "zod";
import { parseTuitionDuePolicy } from "@/lib/financeiro/tuition-due-policy";
import { operationalFeeConfiguration } from "@/lib/setupStateContract";
import { supabaseServer } from "@/lib/supabaseServer";
import { requireRoleInSchool } from "@/lib/authz";
import { resolveTabelaPreco } from "@/lib/financeiro/tabela-preco";
import { parsePriceRuleImpact, parseNewPriceRuleImpact } from "@/lib/financeiro/price-rule-impact";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { dispatchSecretariaNotificacao } from "@/lib/notificacoes/dispatchSecretariaNotificacao";
import { dispatchFinanceiroNotificacao } from "@/lib/notificacoes/dispatchFinanceiroNotificacao";

function parseAnoLetivo(value: unknown) {
  const n = typeof value === "string" ? Number(value) : Number(value ?? "");
  if (!Number.isFinite(n)) return null;
  const year = Math.trunc(n);
  if (year < 1900 || year > 3000) return null;
  return year;
}

function dinheiroValido(v: any) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Number(n.toFixed(2));
}

function clampDiaVencimento(v: any) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(1, Math.min(31, Math.trunc(n)));
}

/** Price writes require the school's active academic year; reads may consult past years. */
async function requireActivePriceYear(s: any, escolaId: string, anoLetivo: number, sessionId?: string | null) {
  const { data: sessions, error } = await s.from("anos_letivos").select("id,ativo").eq("escola_id", escolaId).eq("ano", anoLetivo).limit(2);
  if (error || sessions?.length !== 1 || (sessionId && sessions[0].id !== sessionId))
    return { error: NextResponse.json({ ok: false, error: "Ano lectivo indisponível ou ambíguo." }, { status: 409 }) };
  if (sessions[0].ativo !== true)
    return { error: NextResponse.json({ ok: false, error: "Ano lectivo em consulta: os preços deste ano não podem ser alterados." }, { status: 409 }) };
  return { session: sessions[0] };
}

export async function GET(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const url = new URL(req.url);
    const escolaParam = url.searchParams.get("escola_id");
    const anoParam = url.searchParams.get("ano_letivo") || url.searchParams.get("ano");
    const cursoId = url.searchParams.get("curso_id");
    const classeId = url.searchParams.get("classe_id");

    const anoLetivo = parseAnoLetivo(anoParam ?? new Date().getFullYear());
    if (!anoLetivo) {
      return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });
    }

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const escolaId = await resolveEscolaIdForUser(
      s as any,
      user.id,
      escolaParam,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const collection=url.searchParams.get("collection_policy");
    const feeReview=url.searchParams.get("fee_review");
    if(collection!==null||feeReview!==null){
      const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
      const session=url.searchParams.get("session_id");
      if(escolaParam!==escolaId||!z.string().uuid().safeParse(session).success||!anoParam||String(anoLetivo)!==anoParam||
        (collection!==null&&collection!=="1")||(feeReview!==null&&feeReview!=="1")||(collection!==null&&feeReview!==null))
        return reply({ok:false,error:"Contexto inválido."},400);
      const auth=await requireRoleInSchool({supabase:s,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro","secretaria","diretor"],productContext:"k12"});
      if(auth.error)return auth.error;
      const {data,error}=await (s as any).rpc("get_school_tuition_due_policy",{p_school:escolaId,p_session:session,p_year:anoLetivo});
      const policy=parseTuitionDuePolicy(data,escolaId,session!,anoLetivo);
      if(error||!policy)return reply({ok:false,error:"Não foi possível consultar o vencimento."},error?.code==="42501"?403:error?.code==="22023"?400:503);
      if(collection==="1")return reply(data);
      const tuition=await (s as any).rpc("get_school_tuition_readiness",{p_escola_id:escolaId,p_ano_letivo:anoLetivo});
      if(tuition.error||!operationalFeeConfiguration(tuition.data,escolaId,anoLetivo))return reply({ok:false,error:"Não foi possível verificar as taxas."},tuition.error?.code==="42501"?403:503);
      return reply(tuition.data);
    }

    const newImpact=url.searchParams.get("impact_new_rule");
    if(newImpact!==null){
      const session=url.searchParams.get("session_id");
      const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if(newImpact!=="1"||!session||!uuid.test(session)||!anoParam||String(anoLetivo)!==anoParam||
        !url.searchParams.has("curso_id")||!url.searchParams.has("classe_id")||
        (cursoId&&!uuid.test(cursoId))||(classeId&&!uuid.test(classeId)))return NextResponse.json({ok:false,error:"Contexto inválido."},{status:400});
      const auth=await requireRoleInSchool({supabase:s,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
      if(auth.error)return auth.error;
      const scope={escolaId,sessionId:session.toLowerCase(),year:anoLetivo,cursoId:cursoId?.toLowerCase()||null,classeId:classeId?.toLowerCase()||null};
      const {data,error}=await (s as any).rpc("get_school_new_price_rule_impact",{
        p_escola_id:escolaId,p_session_id:scope.sessionId,p_curso_id:scope.cursoId,p_classe_id:scope.classeId,
      });
      if(error||!parseNewPriceRuleImpact(data,scope))return NextResponse.json({ok:false,error:"Não foi possível confirmar o alcance da nova regra. Actualize e tente novamente."},
        {status:error?.code==="42501"?403:error?.code==="40001"?409:error?.code==="22023"?400:503,headers:{"Cache-Control":"private, no-store"}});
      return NextResponse.json(data,{headers:{"Cache-Control":"private, no-store"}});
    }
    const impactRule=url.searchParams.get("impact_rule_id");
    if(impactRule!==null){
      const session=url.searchParams.get("session_id");
      const version=url.searchParams.get("expected_updated_at");
      const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if(!uuid.test(impactRule)||!session||!uuid.test(session)||!anoParam||String(anoLetivo)!==anoParam||
        version===null||(version!==""&&!Number.isFinite(Date.parse(version))))return NextResponse.json({ok:false,error:"Contexto inválido."},{status:400});
      const auth=await requireRoleInSchool({supabase:s,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
      if(auth.error)return auth.error;
      const scope={escolaId,sessionId:session.toLowerCase(),year:anoLetivo,ruleId:impactRule.toLowerCase()};
      const {data,error}=await (s as any).rpc("get_school_price_rule_impact",{
        p_escola_id:escolaId,p_session_id:scope.sessionId,p_rule_id:scope.ruleId,p_expected_updated_at:version||null,
      });
      if(error||!parsePriceRuleImpact(data,scope))return NextResponse.json({ok:false,error:"Não foi possível confirmar o alcance da regra. Actualize e tente novamente."},
        {status:error?.code==="42501"?403:error?.code==="40001"?409:503,headers:{"Cache-Control":"private, no-store"}});
      return NextResponse.json(data,{headers:{"Cache-Control":"private, no-store"}});
    }

    let query = s
      .from("financeiro_tabelas")
      .select(
        "id, escola_id, ano_letivo, curso_id, classe_id, valor_matricula, valor_mensalidade, valor_confirmacao, dia_vencimento, multa_atraso_percentual, created_at, updated_at, propina_zero_confirmada"
      )
      .eq("escola_id", escolaId)
      .eq("ano_letivo", anoLetivo)
      .order("created_at", { ascending: false });

    // Explicit paginated catalogue for the pricing workspace; legacy callers retain their contract.
    const pageParam = url.searchParams.get("page");
    const page = pageParam === null ? null : Number(pageParam);
    if (page !== null && (!Number.isSafeInteger(page) || page < 0 || page > 1000)) {
      return NextResponse.json({ ok: false, error: "Página inválida" }, { status: 400 });
    }
    query = page === null
      ? applyKf2ListInvariants(query, { defaultLimit: 50 })
      : query.order("id", { ascending: true }).range(page * 50, page * 50 + 49);

    const { data, error } = await query;

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

    let resolved: any = null;
    if (cursoId || classeId) {
      try {
        resolved = await resolveTabelaPreco(s as any, {
          escolaId,
          anoLetivo,
          cursoId: cursoId || undefined,
          classeId: classeId || undefined,
          allowMensalidadeFallback: true,
        });
      } catch { return NextResponse.json({ok:false,error:"Não foi possível resolver o preço do ano lectivo."},{status:503}); }
    }

    return NextResponse.json({ ok: true, items: data || [], resolved, ...(page !== null ? { next_page: data?.length === 50 ? page + 1 : null } : {}) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const {
      escola_id,
      ano_letivo,
      curso_id,
      classe_id,
      valor_matricula,
      valor_mensalidade,
      valor_confirmacao,
      dia_vencimento,
      multa_atraso_percentual,
      create_only,
      session_id,
    } = body || {};

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const escolaId = await resolveEscolaIdForUser(
      s as any,
      user.id,
      escola_id,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const auth=await requireRoleInSchool({supabase:s,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
    if(auth.error)return auth.error;
    const anoLetivo = parseAnoLetivo(ano_letivo ?? new Date().getFullYear());
    if (!anoLetivo) return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });

    const valorMatriculaNum = dinheiroValido(valor_matricula);
    const valorMensalidadeNum = dinheiroValido(valor_mensalidade);
    const valorConfirmacaoNum = dinheiroValido(valor_confirmacao);
    if (valorMatriculaNum === null && valorMensalidadeNum === null && valorConfirmacaoNum === null) {
      return NextResponse.json({ ok: false, error: "Informe matrícula, mensalidade ou confirmação" }, { status: 400 });
    }

    const payload: any = {
      escola_id: escolaId,
      ano_letivo: anoLetivo,
      curso_id: curso_id || null,
      classe_id: classe_id || null,
      valor_matricula: valorMatriculaNum ?? 0,
      valor_mensalidade: valorMensalidadeNum ?? 0,
      valor_confirmacao: valorConfirmacaoNum,
      dia_vencimento: clampDiaVencimento(dia_vencimento),
      updated_at: new Date().toISOString(),
    };
    if (multa_atraso_percentual !== undefined) {
      const multa = dinheiroValido(multa_atraso_percentual);
      if (multa !== null) payload.multa_atraso_percentual = multa;
    }

    // All price creation uses the same explicit INSERT contract. Old clients must refresh.
    if (create_only !== true) return NextResponse.json({ok:false,error:"Abra Taxas e propinas para criar uma regra completa."},{status:409});
    if (create_only === true) {
      if (valorMatriculaNum === null || valorMatriculaNum < 0 || valorMensalidadeNum === null || valorMensalidadeNum <= 0 || (valorConfirmacaoNum !== null && valorConfirmacaoNum < 0) ||
          !Number.isInteger(dia_vencimento) || dia_vencimento < 1 || dia_vencimento > 31 ||
          (multa_atraso_percentual !== undefined && (dinheiroValido(multa_atraso_percentual)===null || Number(multa_atraso_percentual)<0 || Number(multa_atraso_percentual)>100))) {
        return NextResponse.json({ ok: false, error: "Informe os valores e o vencimento." }, { status: 400 });
      }
      const activeYear=await requireActivePriceYear(s,escolaId,anoLetivo,session_id);
      if(activeYear.error)return activeYear.error;
      const sessions=[activeYear.session];
      payload.session_id=sessions[0].id;
      if(curso_id){
        const {data:curso,error:cursoError}=await s.from("cursos").select("id").eq("escola_id",escolaId).eq("id",curso_id).maybeSingle();
        if(cursoError||!curso)return NextResponse.json({ok:false,error:"Curso inválido."},{status:400});
      }
      if(classe_id){
        const {data:classe,error:classeError}=await s.from("classes").select("id,curso_id,ano_letivo_id").eq("escola_id",escolaId).eq("id",classe_id).maybeSingle();
        if(classeError||!classe||(curso_id&&classe.curso_id!==curso_id)||(classe.ano_letivo_id&&classe.ano_letivo_id!==sessions[0].id))return NextResponse.json({ok:false,error:"Classe inválida para esta escola e ano."},{status:400});
      }
      // Explicit INSERT, never silently upsert an existing default.
      let existing=s.from("financeiro_tabelas").select("id").eq("escola_id",escolaId).eq("ano_letivo",anoLetivo);
      existing=curso_id?existing.eq("curso_id",curso_id):existing.is("curso_id",null);
      existing=classe_id?existing.eq("classe_id",classe_id):existing.is("classe_id",null);
      const {data:matches,error:scopeError}=await existing.limit(1);
      if(scopeError)return NextResponse.json({ok:false,error:"Não foi possível verificar a regra."},{status:503});
      if(matches?.length)return NextResponse.json({ok:false,error:"Já existe uma regra para este âmbito. Actualize a lista."},{status:409});
    }
    const {data,error}=await s.from("financeiro_tabelas").insert(payload).select().single();

    if (error) return NextResponse.json({ ok: false, error: error.code==="23505"?"Já existe uma regra para este âmbito. Actualize a lista.":error.code==="40001"?"O vencimento ou o preçário mudou. Actualize e tente novamente.":error.message }, { status: error.code==="23505"||error.code==="40001"?409:400 });

    const { data: escolaRow } = await s
      .from("escolas")
      .select("slug")
      .eq("id", escolaId)
      .maybeSingle();
    const escolaParam = escolaRow?.slug ? String(escolaRow.slug) : escolaId;

    await dispatchSecretariaNotificacao({
      escolaId,
      key: "PROPINA_DEFINIDA",
      params: {
        anoLetivo,
        actionUrl: `/escola/${escolaParam}/secretaria`,
      },
      agrupamentoTTLHoras: 24,
    });

    await dispatchFinanceiroNotificacao({
      escolaId,
      key: "CATALOGO_PRECOS_ATIVADO",
      params: { actionUrl: `/escola/${escolaParam}/financeiro` },
      actorRole: "admin",
      agrupamentoTTLHoras: 24,
    });

    return NextResponse.json({ ok: true, item: data });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const s = await supabaseServer();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    if(body?.collection_policy===true){
      const reply=(payload:object,status=200)=>NextResponse.json(payload,{status,headers:{"Cache-Control":"private, no-store"}});
      const parsed=z.object({collection_policy:z.literal(true),escola_id:z.string().uuid(),session_id:z.string().uuid(),ano_letivo:z.number().int().min(1900).max(3000),
        common_day:z.number().int().min(1).max(28).nullable(),expected_day:z.number().int().min(1).max(28).nullable(),
        expected_rules:z.array(z.object({id:z.string().uuid(),updated_at:z.string().refine(v=>Number.isFinite(Date.parse(v))).nullable()})).max(50000)}).strict().safeParse(body);
      if(!parsed.success)return reply({ok:false,error:"Verifique o vencimento e actualize os preços."},400);
      const p=parsed.data;
      const escolaId=await resolveEscolaIdForUser(s as any,user.id,p.escola_id,(user.app_metadata as {escola_id?:string}|null)?.escola_id??null);
      if(escolaId!==p.escola_id)return reply({ok:false,error:"Sem permissão."},403);
      const auth=await requireRoleInSchool({supabase:s,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
      if(auth.error)return auth.error;
      const activeYear=await requireActivePriceYear(s,escolaId,p.ano_letivo,p.session_id);
      if(activeYear.error)return activeYear.error;
      const {data,error}=await (s as any).rpc("set_school_tuition_due_policy",{p_school:escolaId,p_session:p.session_id,p_year:p.ano_letivo,p_day:p.common_day,p_expected_day:p.expected_day,p_expected_rules:p.expected_rules});
      if(error||data?.ok!==true||data.common_day!==p.common_day||!Number.isSafeInteger(data.changed_rules)||data.changed_rules<0)
        return reply({ok:false,error:error?.code==="40001"?"O preçário mudou. Actualize antes de guardar.":"Não foi possível guardar o vencimento."},error?.code==="42501"?403:error?.code==="40001"?409:error?.code==="22023"?400:503);
      return reply(data);
    }
    const { id, ano_letivo, valor_matricula, valor_mensalidade, valor_confirmacao, dia_vencimento, multa_atraso_percentual, expected_updated_at, escola_id, confirmar_propina_zero } = body || {};
    if (!id) return NextResponse.json({ ok: false, error: "id é obrigatório" }, { status: 400 });
    // Both active price editors already send the exact nullable row version.
    // Legacy route redirects to the canonical editor; stale clients refresh.
    if (expected_updated_at === undefined || (expected_updated_at !== null &&
      (typeof expected_updated_at !== "string" || !Number.isFinite(Date.parse(expected_updated_at)))))
      return NextResponse.json({ok:false,error:"Actualize a regra antes de guardar."},{status:409});

    const { data: existente, error: findErr } = await s
      .from("financeiro_tabelas")
      .select("id, escola_id, ano_letivo, valor_mensalidade")
      .eq("id", id)
      .maybeSingle();
    if (findErr) return NextResponse.json({ ok: false, error: findErr.message }, { status: 400 });
    if (!existente) return NextResponse.json({ ok: false, error: "Registro não encontrado" }, { status: 404 });

    const metaEscolaId = (user.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
    const allowedEscolaId = await resolveEscolaIdForUser(
      s as any,
      user.id,
      (existente as any).escola_id as string,
      metaEscolaId ? String(metaEscolaId) : null
    );
    if (!allowedEscolaId || allowedEscolaId !== existente.escola_id || (escola_id && escola_id !== existente.escola_id)) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });

    const auth=await requireRoleInSchool({supabase:s,escolaId:allowedEscolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"});
    if(auth.error)return auth.error;
    const activeYear=await requireActivePriceYear(s,allowedEscolaId,existente.ano_letivo);
    if(activeYear.error)return activeYear.error;
    const updates: any = { updated_at: new Date().toISOString() };
    // Confirmation changes intent only, not monetary values, scope or existing charges.
    if (confirmar_propina_zero !== undefined) {
      if (confirmar_propina_zero !== true || expected_updated_at === undefined || existente.valor_mensalidade !== 0 ||
          [ano_letivo, valor_matricula, valor_mensalidade, valor_confirmacao, dia_vencimento, multa_atraso_percentual].some(v=>v!==undefined)) {
        return NextResponse.json({ok:false,error:"Confirme apenas uma regra existente de propina a zero, sem alterar valores."},{status:409});
      }
      updates.propina_zero_confirmada = true;
    }
    if (ano_letivo !== undefined) {
      const parsedAno = parseAnoLetivo(ano_letivo);
      if (!parsedAno) return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });
      if(parsedAno!==existente.ano_letivo)return NextResponse.json({ok:false,error:"Crie uma regra no ano lectivo de destino."},{status:409});
    }
    if (valor_matricula !== undefined) {
      const v = dinheiroValido(valor_matricula);
      if (v === null || v < 0) return NextResponse.json({ ok: false, error: "Valor de matrícula inválido" }, { status: 400 });
      updates.valor_matricula = v;
    }
    if (valor_mensalidade !== undefined) {
      const v = dinheiroValido(valor_mensalidade);
      if (v === null || v < 0) return NextResponse.json({ ok: false, error: "Valor de mensalidade inválido" }, { status: 400 });
      updates.valor_mensalidade = v;
    }
    if (valor_confirmacao !== undefined) {
      const v = dinheiroValido(valor_confirmacao);
      if (v === null || v < 0) return NextResponse.json({ ok: false, error: "Valor de confirmação inválido" }, { status: 400 });
      updates.valor_confirmacao = v;
    }
    if (dia_vencimento !== undefined) {
      const v = clampDiaVencimento(dia_vencimento);
      if (v === null) updates.dia_vencimento = null;
      else updates.dia_vencimento = v;
    }
    if (multa_atraso_percentual !== undefined) {
      const multa = dinheiroValido(multa_atraso_percentual);
      if (multa !== null) updates.multa_atraso_percentual = multa;
    }

    if (Object.keys(updates).length <= 1) {
      return NextResponse.json({ ok: false, error: "Nenhum campo para atualizar" }, { status: 400 });
    }

    let updateQuery = s.from("financeiro_tabelas").update(updates).eq("id", id).eq("escola_id", allowedEscolaId);
    updateQuery = expected_updated_at === null ? updateQuery.is("updated_at", null) : updateQuery.eq("updated_at", expected_updated_at);
    const { data, error } = await updateQuery.select().maybeSingle();

    if (error) return NextResponse.json({ ok: false, error: error.code==="40001"?"O vencimento ou o preçário mudou. Actualize e tente novamente.":"Não foi possível guardar a regra." }, { status: error.code==="40001"?409:400 });
    if (!data) return NextResponse.json({ok:false,error:"A regra mudou ou já não está disponível. Actualize antes de guardar."},{status:expected_updated_at!==undefined?409:404});
    if (confirmar_propina_zero) return NextResponse.json({ok:true,item:data});

    const { data: escolaRow } = await s
      .from("escolas")
      .select("slug")
      .eq("id", (existente as any).escola_id as string)
      .maybeSingle();
    const escolaParam = escolaRow?.slug ? String(escolaRow.slug) : (existente as any).escola_id;

    await dispatchSecretariaNotificacao({
      escolaId: (existente as any).escola_id as string,
      key: "PROPINA_DEFINIDA",
      params: {
        anoLetivo: updates.ano_letivo ?? data?.ano_letivo ?? null,
        actionUrl: `/escola/${escolaParam}/secretaria`,
      },
      agrupamentoTTLHoras: 24,
    });

    await dispatchFinanceiroNotificacao({
      escolaId: (existente as any).escola_id as string,
      key: "CATALOGO_PRECOS_ATIVADO",
      params: { actionUrl: `/escola/${escolaParam}/financeiro` },
      actorRole: "admin",
      agrupamentoTTLHoras: 24,
    });

    return NextResponse.json({ ok: true, item: data });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
