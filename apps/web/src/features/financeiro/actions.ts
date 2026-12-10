"use server";

import { createClient } from "@/utils/supabase/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { revalidatePath } from "next/cache";
import { receivingPeriodBounds, type ReceivingPeriodFilter } from "@/lib/financeiro/receiving-history";
import type { Database, Json } from "~types/supabase";
import { CANDIDATURE_RECEIVING_STATES, candidateReceivingRow, receivingPageWindow, interleaveReceivingPage, type ReceivingEntity, type UnifiedReceivingRow } from "@/lib/financeiro/receiving-candidature";

export type PagamentoMetodo = Database["public"]["Enums"]["pagamento_metodo"];

type RpcLoteResult = {
  ok?: boolean;
  erro?: string | null;
  geradas?: number | null;
};

type RpcValidarPagamentoResult = {
  ok?: boolean;
  error?: string | null;
};

export interface RegistrarPagamentoPayload {
  escola_id: string;
  aluno_id: string;
  mensalidade_id: string;
  valor: number;
  metodo: PagamentoMetodo;
  reference?: string;
  evidence_url?: string;
  gateway_ref?: string;
  meta?: Record<string, Json>;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

async function requireFinanceiroAccess(supabase: Awaited<ReturnType<typeof createClient>>, escolaId?: string | null) {
  const { data: authData } = await supabase.auth.getUser();
  const user = authData?.user;

  if (!user) {
    throw new Error("Não autenticado.");
  }

  const resolvedEscolaId = await resolveEscolaIdForUser(
    supabase as any,
    user.id,
    escolaId ? String(escolaId) : null
  );

  if (!resolvedEscolaId) {
    throw new Error("Sem permissão para esta escola.");
  }

  const roleCheck = await requireRoleInSchool({
    supabase: supabase as any,
    escolaId: resolvedEscolaId,
    roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP],
  });

  if (roleCheck.error) {
    throw new Error("Sem permissão financeira.");
  }

  return resolvedEscolaId;
}

async function resolvePagamentoEscolaId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  pagamentoId: string
) {
  const { data, error } = await supabase
    .from("pagamentos")
    .select("escola_id")
    .eq("id", pagamentoId)
    .maybeSingle();

  if (error) {
    throw new Error("Pagamento não encontrado.");
  }

  if (data?.escola_id) {
    return String(data.escola_id);
  }

  // A fila de recebimentos também inclui serviços/rematrículas,
  // cujo pagamento é persistido como uma intenção antes da liquidação.
  const { data: intent, error: intentError } = await supabase
    .from("pagamento_intents")
    .select("escola_id")
    .eq("id", pagamentoId)
    .maybeSingle();

  if (intentError || !intent?.escola_id) {
    throw new Error("Pagamento não encontrado.");
  }

  return String(intent.escola_id);
}

/**
 * Server Action para registrar um pagamento via secretaria.
 * Utiliza a RPC financeiro_registrar_pagamento_secretaria para garantir atomicidade.
 */
export async function registrarPagamentoAction(payload: RegistrarPagamentoPayload) {
  const supabase = await createClient();

  try {
    const resolvedEscolaId = await requireFinanceiroAccess(supabase, payload.escola_id);

    const { data, error } = await supabase.rpc("financeiro_registrar_pagamento_secretaria", {
      p_escola_id: resolvedEscolaId,
      p_aluno_id: payload.aluno_id,
      p_mensalidade_id: payload.mensalidade_id,
      p_valor: payload.valor,
      p_metodo: payload.metodo,
      p_reference: payload.reference || undefined,
      p_evidence_url: payload.evidence_url || undefined,
      p_gateway_ref: payload.gateway_ref || undefined,
      p_meta: payload.meta || {},
    });

    if (error) {
      console.error("Erro na RPC registrar_pagamento_secretaria:", error);
      throw new Error(error.message || "Erro ao registrar pagamento na base de dados.");
    }

    // Revalidar caminhos relacionados ao financeiro para atualizar a UI
    revalidatePath(`/escola/${resolvedEscolaId}/(portal)/financeiro/pagamentos`);
    revalidatePath(`/escola/${resolvedEscolaId}/(portal)/financeiro/turmas-alunos`);
    
    // Se a mensalidade for de um aluno específico, podemos revalidar a ficha dele também
    // revalidatePath(`/escola/${payload.escola_id}/(portal)/secretaria/alunos/${payload.aluno_id}`);

    return { success: true, data };
  } catch (error: unknown) {
    console.error("Erro na Action registrarPagamentoAction:", error);
    return { 
      success: false, 
      error: getErrorMessage(error, "Falha ao processar o registro de pagamento."),
    };
  }
}

/**
 * Obtém a lista de pagamentos pendentes de validação (comprovativos enviados por alunos).
 */
export async function getPagamentosPendentes(escolaId: string, options: {page?:number; pageSize?:number; search?:string; entity?:string; estado?:string; prioridade?:string; period?:ReceivingPeriodFilter; paymentId?:string} = {}) {
  const supabase = await createClient();
  const resolvedEscolaId = await requireFinanceiroAccess(supabase, escolaId);
  const pageSize = Math.max(1, Math.min(50, Number.isInteger(options.pageSize) ? options.pageSize! : 10));
  const page = Math.max(1, Number.isSafeInteger(options.page) ? options.page! : 1);
  const offset = (page-1)*pageSize;
  let query = (supabase as any).from("vw_recebimentos_manuais_datas").select("*", {count:"exact"}).eq("escola_id",resolvedEscolaId);
  if (options.paymentId !== undefined) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.paymentId)) throw Error("Comprovativo inválido.");
    query = query.eq("pagamento_id", options.paymentId).eq("estado_operacional", "comprovativo_enviado");
  }
  if(options.entity==="mensalidade"||options.entity==="servico") query=query.eq("tipo_entidade",options.entity);
  if(options.estado==="sem_comprovativo"||options.estado==="comprovativo_enviado")query=query.eq("estado_operacional",options.estado);
  if(["normal","importante","urgente"].includes(options.prioridade??""))query=query.eq("prioridade",options.prioridade);
  const bounds=receivingPeriodBounds(options.period??{period:"all"});
  if(bounds)query=query.gte("comprovativo_enviado_em",bounds.from).lt("comprovativo_enviado_em",bounds.toExclusive);
  const search=typeof options.search==="string"?options.search.trim().slice(0,100).replace(/[\\%_*]/g," "):"";
  if(search.trim()) query=query.ilike("search_text", `%${search}%`);
  const [list,summary]=await Promise.all([
    query.order("estado_operacional",{ascending:true}).order("created_at",{ascending:true}).order("pagamento_id",{ascending:true}).range(offset,offset+pageSize-1),
    (supabase as any).from("vw_recebimentos_manuais_resumo").select("tipo_entidade,quantidade,total").eq("escola_id",resolvedEscolaId),
  ]);
  if(list.error||summary.error)throw new Error("Não foi possível consultar os recebimentos.");
  return {rows:list.data??[],total:list.count??0,summary:(summary.data??[]) as {tipo_entidade:string;quantidade:number;total:number}[]};
}

export async function getManualReceivingCount(escolaId: string) {
  const supabase = await createClient();
  const schoolId = await requireFinanceiroAccess(supabase, escolaId);
  const { count, error } = await (supabase as any).from("vw_recebimentos_manuais")
    .select("pagamento_id", { count: "exact", head: true }).eq("escola_id", schoolId)
    .eq("estado_operacional", "comprovativo_enviado");
  // A secondary badge must never report an unavailable count as zero or throw on database failure.
  if (error || count === null) return { schoolId, count: null };
  return { schoolId, count };
}

/**
 * Gera mensalidades em lote para uma escola, ano letivo e mês específicos.
 */
export async function gerarMensalidadesLoteAction(
  escolaId: string,
  anoLetivo: number,
  mesReferencia: number,
  diaVencimentoDefault: number = 10,
  turmaId?: string
) {
  const supabase = await createClient();

  try {
    const resolvedEscolaId = await requireFinanceiroAccess(supabase, escolaId);

    const { data, error } = await supabase.rpc("gerar_mensalidades_lote", {
      p_escola_id: resolvedEscolaId,
      p_ano_letivo: anoLetivo,
      p_mes_referencia: mesReferencia,
      p_dia_vencimento_default: diaVencimentoDefault,
      p_turma_id: turmaId || null,
    });

    if (error) {
      throw new Error(error.message || "Erro ao gerar mensalidades em lote.");
    }

    const result = (data ?? {}) as RpcLoteResult;
    if (!result.ok) {
      throw new Error(result.erro || "Falha na geração de mensalidades.");
    }

    revalidatePath(`/escola/${resolvedEscolaId}/(portal)/financeiro/dashboard`);
    revalidatePath(`/escola/${resolvedEscolaId}/(portal)/financeiro/turmas-alunos`);

    return { success: true, geradas: result.geradas ?? 0 };
  } catch (error: unknown) {
    console.error("Erro na Action gerarMensalidadesLoteAction:", error);
    return { success: false, error: getErrorMessage(error, "Erro ao gerar mensalidades em lote.") };
  }
}

/**
 * Obtém o resumo financeiro de um aluno (Total devido, pago e saldo).
 */
export async function getResumoFinanceiroAluno(escolaId: string, alunoId: string) {
  const supabase = await createClient();
  const resolvedEscolaId = await requireFinanceiroAccess(supabase, escolaId);

  const { data, error } = await supabase
    .from("mensalidades")
    .select("valor_previsto, valor_pago_total, status")
    .eq("escola_id", resolvedEscolaId)
    .eq("aluno_id", alunoId)
    .neq("status", "cancelado");

  if (error) {
    console.error("Erro ao buscar resumo financeiro do aluno:", error);
    return { totalDevido: 0, totalPago: 0, saldo: 0, pendentes: 0 };
  }

  const resumo = data.reduce(
    (acc, m) => {
      acc.totalDevido += Number(m.valor_previsto || 0);
      acc.totalPago += Number(m.valor_pago_total || 0);
      if (m.status === "pendente" || m.status === "pago_parcial") {
        acc.pendentes += 1;
      }
      return acc;
    },
    { totalDevido: 0, totalPago: 0, pendentes: 0 }
  );

  return {
    ...resumo,
    saldo: resumo.totalDevido - resumo.totalPago,
  };
}

/**
 * Valida (aprova ou rejeita) um pagamento que estava pendente de validação.
 */
export async function validarPagamentoAction(
  pagamentoId: string, 
  aprovado: boolean, 
  mensagemSecretaria?: string
) {
  const motivo=mensagemSecretaria?.trim() ?? "";
  if(motivo.length<5 || motivo.length>500) return {success:false,error:"Informe o motivo da decisão (5 a 500 caracteres)."};
  const supabase = await createClient();

  try {
    const pagamentoEscolaId = await resolvePagamentoEscolaId(supabase, pagamentoId);
    await requireFinanceiroAccess(supabase, pagamentoEscolaId);

    const { data, error } = await (supabase as any).rpc("validar_lote_pagamentos", {
      p_pagamento_id: pagamentoId,
      p_aprovado: aprovado,
      p_mensagem_secretaria: motivo,
    });

    if (error) {
      const cleanMessage = error.message.replace(/^(DATA|AUTH|STATE|PARA):\s*/, "");
      console.error("Erro na RPC validar_pagamento:", error);
      throw new Error(cleanMessage || "Erro ao validar pagamento.");
    }
    const result = (data ?? {}) as RpcValidarPagamentoResult;
    if (!result.ok) {
      throw new Error(result.error || "Falha na validação do pagamento.");
    }

    // Revalidar caminhos relacionados ao financeiro
    // Não temos o escolaId aqui diretamente da RPC return (precisamos do payload original ou buscar)
    // Mas as actions do Next.js revalidam por tag ou path.
    // Como não temos o escolaId, vamos assumir que quem chama faz o revalidatePath se necessário,
    // ou podemos tentar extrair do result se a RPC retornasse.

    return { success: true, data: result };
  } catch (error: unknown) {
    console.error("Erro na Action validarPagamentoAction:", error);
    return { success: false, error: getErrorMessage(error, "Erro ao validar pagamento.") };
  }
}

/** The shared validation workspace reads both canonical sources under the same tenant grant.
 * Keep getPagamentosPendentes unchanged for legacy consumers that accept only payment IDs. */
export async function getUnifiedReceivingQueue(escolaId: string, options: {page?:number; pageSize?:number; search?:string; entity?:ReceivingEntity; period?:ReceivingPeriodFilter; candidaturaId?:string; paymentId?:string} = {}) {
  const supabase = await createClient();
  const school = await requireFinanceiroAccess(supabase, escolaId);
  const size = Math.max(1,Math.min(50,Number.isSafeInteger(options.pageSize)?options.pageSize!:10));
  const page = Math.max(1,Math.min(10000,Number.isSafeInteger(options.page)?options.page!:1));
  const entity = options.entity ?? "todos";
  const candidateId = typeof options.candidaturaId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.candidaturaId) ? options.candidaturaId : null;
  const paymentId = options.paymentId;
  if (paymentId !== undefined && (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId) || candidateId)) throw Error("Comprovativo inválido.");
  const includeManual = entity !== "matricula" && !candidateId;
  const includeCandidates = !paymentId && (entity === "todos" || entity === "matricula" || Boolean(candidateId));
  const bounds = receivingPeriodBounds(options.period ?? {period:"all"});
  const search = typeof options.search === "string" ? options.search.trim().slice(0,100).replace(/[^\p{L}\p{N} .-]/gu," ").trim() : "";
  const db = supabase as any;
  const manual = (head:boolean) => {
    let q = db.from("vw_recebimentos_manuais_datas").select("*",{count:"exact",head}).eq("escola_id",school);
    if(paymentId) q=q.eq("pagamento_id",paymentId).eq("estado_operacional","comprovativo_enviado");
    if(entity==="mensalidade"||entity==="servico") q=q.eq("tipo_entidade",entity);
    if(bounds)q=q.gte("comprovativo_enviado_em",bounds.from).lt("comprovativo_enviado_em",bounds.toExclusive);
    if(search)q=q.ilike("search_text","%"+search+"%");
    return q;
  };
  const candidates = (head:boolean,filtered:boolean) => {
    let q=db.from("candidaturas").select(head?"id":"id,nome_candidato,turma_preferencial_id,status,created_at,updated_at,pagamento:dados_candidato->pagamento,cursos(nome)",{count:"exact",head})
      .eq("escola_id",school).in("status",[...CANDIDATURE_RECEIVING_STATES]);
    if(filtered) {
      if(candidateId)q=q.eq("id",candidateId);
      if(search)q=q.ilike("nome_candidato","%"+search+"%");
      if(bounds)q=q.gte("dados_candidato->pagamento->>uploaded_at",bounds.from).lt("dados_candidato->pagamento->>uploaded_at",bounds.toExclusive);
    }
    return q;
  };
  const empty={count:0,error:null,data:[]};
  const [manualCount,candidateCount,manualSummary,candidateSummary]=await Promise.all([
    includeManual?manual(true):Promise.resolve(empty),
    includeCandidates?candidates(true,true):Promise.resolve(empty),
    db.from("vw_recebimentos_manuais_resumo").select("tipo_entidade,quantidade,total").eq("escola_id",school),
    candidates(true,false),
  ]);
  if([manualCount,candidateCount,manualSummary,candidateSummary].some(r=>r.error))throw Error("Não foi possível consultar os recebimentos.");
  const counts=[manualCount.count??0,candidateCount.count??0];
  const window=receivingPageWindow(counts,(page-1)*size,size);
  const [m,c]=await Promise.all([
    window.sizes[0]!>0?manual(false).order("estado_operacional",{ascending:true}).order("created_at",{ascending:true}).order("pagamento_id",{ascending:true}).range(window.offsets[0]!,window.offsets[0]!+window.sizes[0]!-1):Promise.resolve(empty),
    window.sizes[1]!>0?candidates(false,true).order("status",{ascending:true}).order("created_at",{ascending:true}).order("id",{ascending:true}).range(window.offsets[1]!,window.offsets[1]!+window.sizes[1]!-1):Promise.resolve(empty),
  ]);
  if(m.error||c.error)throw Error("Não foi possível consultar os recebimentos.");
  const rows=interleaveReceivingPage<UnifiedReceivingRow>(window.order,[(m.data??[]) as UnifiedReceivingRow[],(c.data??[]).map((row:unknown)=>candidateReceivingRow(row,school,process.env.NEXT_PUBLIC_SUPABASE_URL??""))]);
  return {rows,total:counts[0]!+counts[1]!,summary:[...(manualSummary.data??[]) as {tipo_entidade:string;quantidade:number;total:number}[],{tipo_entidade:"matricula",quantidade:candidateSummary.count??0,total:null}]};
}
