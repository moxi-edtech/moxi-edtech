"use server";

import { createClient } from "@/utils/supabase/server";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { revalidatePath } from "next/cache";
import { manualHistoryDecision, proofSubmittedAt, type ManualReceivingHistoryItem } from "@/lib/financeiro/manual-history";
import type { Database, Json } from "~types/supabase";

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
export async function getPagamentosPendentes(escolaId: string, options: {page?:number; pageSize?:number; search?:string; entity?:string; estado?:string; prioridade?:string} = {}) {
  const supabase = await createClient();
  const resolvedEscolaId = await requireFinanceiroAccess(supabase, escolaId);
  const pageSize = Math.max(1, Math.min(50, Number.isInteger(options.pageSize) ? options.pageSize! : 10));
  const page = Math.max(1, Number.isSafeInteger(options.page) ? options.page! : 1);
  const offset = (page-1)*pageSize;
  let query = (supabase as any).from("vw_recebimentos_manuais").select("*", {count:"exact"}).eq("escola_id",resolvedEscolaId);
  if(options.entity==="mensalidade"||options.entity==="servico") query=query.eq("tipo_entidade",options.entity);
  if(options.estado==="sem_comprovativo"||options.estado==="comprovativo_enviado") query=query.eq("estado_operacional",options.estado);
  if(["normal","importante","urgente"].includes(options.prioridade??"")) query=query.eq("prioridade",options.prioridade);
  const search=typeof options.search==="string"?options.search.trim().slice(0,100).replace(/[\\%_*]/g," "):"";
  if(search.trim()) query=query.ilike("search_text", `%${search}%`);
  const [list,summary]=await Promise.all([
    query.order("estado_operacional",{ascending:true}).order("created_at",{ascending:true}).order("pagamento_id",{ascending:true}).range(offset,offset+pageSize-1),
    (supabase as any).from("vw_recebimentos_manuais_resumo").select("tipo_entidade,quantidade,total").eq("escola_id",resolvedEscolaId),
  ]);
  if(list.error||summary.error)throw new Error("Não foi possível consultar os recebimentos.");
  const rows = (list.data??[]) as import("@/hooks/usePagamentosPendentes").PagamentoPendenteRow[];
  // At most two bounded queries per page. RLS and tenant predicates are retained.
  const ids = (kind:string) => rows.filter(row=>row.tipo_entidade===kind && row.comprovante_url).map(row=>row.pagamento_id);
  const monthlyIds=ids("mensalidade"), serviceIds=ids("servico");
  const [monthly,services]=await Promise.all([
    monthlyIds.length ? supabase.from("pagamentos").select("id,meta").eq("escola_id",resolvedEscolaId).eq("status","pending").in("id",monthlyIds) : Promise.resolve({data:[],error:null}),
    serviceIds.length ? supabase.from("pagamento_intents").select("id,meta").eq("escola_id",resolvedEscolaId).eq("status","pending").in("id",serviceIds) : Promise.resolve({data:[],error:null}),
  ]);
  const monthlyDates=new Map<string,string|null>((monthly.data??[]).map(row=>[row.id,proofSubmittedAt(row.meta)] as const));
  const serviceDates=new Map<string,string|null>((services.data??[]).map(row=>[row.id,proofSubmittedAt(row.meta)] as const));
  return {rows:rows.map(row=>({...row,comprovativo_enviado_em:(row.tipo_entidade==="mensalidade"?monthlyDates:serviceDates).get(row.pagamento_id)??null})),total:list.count??0,summary:(summary.data??[]) as {tipo_entidade:string;quantidade:number;total:number}[]};
}

/** Paginated history of retained evidence, one entry per tuition allocation or service intent. */
export async function getManualReceivingHistory(escolaId: string, options: {entity: "mensalidade" | "servico"; page: number; state: "todos" | "approved" | "other"}) {
  const supabase = await createClient();
  const schoolId = await requireFinanceiroAccess(supabase, escolaId);
  const entity = options.entity === "servico" ? "servico" : "mensalidade";
  const page = Number.isSafeInteger(options.page) && options.page > 0 ? Math.min(options.page, 10000) : 1;
  const offset = (page - 1) * 15;
  const statuses = entity === "servico" ? ["settled", "failed"] : ["settled", "rejected"];
  const states = options.state === "approved" ? ["settled"] : options.state === "other" ? statuses.slice(1) : statuses;
  const result = entity === "mensalidade"
    ? await supabase.from("pagamentos").select("id,aluno_id,mensalidade_id,valor_pago,status,meta,created_at,settled_at", { count: "exact" })
        .eq("escola_id", schoolId).not("mensalidade_id", "is", null).not("evidence_url", "is", null).in("status", states)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 14)
    : await supabase.from("pagamento_intents").select("id,aluno_id,servico_pedido_id,amount,status,meta,created_at,settled_at", { count: "exact" })
        .eq("escola_id", schoolId).not("evidence_url", "is", null).in("status", states)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 14);
  if (result.error) throw new Error("Não foi possível consultar o histórico.");
  const records = result.data ?? [];
  const studentIds = [...new Set(records.flatMap(row => row.aluno_id ? [row.aluno_id] : []))];
  const monthIds = records.flatMap(row => "mensalidade_id" in row && row.mensalidade_id ? [row.mensalidade_id] : []);
  const serviceIds = records.flatMap(row => "servico_pedido_id" in row && row.servico_pedido_id ? [row.servico_pedido_id] : []);
  const [students, months, services] = await Promise.all([
    studentIds.length ? supabase.from("alunos").select("id,nome,nome_completo").eq("escola_id",schoolId).in("id",studentIds) : Promise.resolve({data:[],error:null}),
    monthIds.length ? supabase.from("mensalidades").select("id,ano_referencia,mes_referencia").eq("escola_id",schoolId).in("id",monthIds) : Promise.resolve({data:[],error:null}),
    serviceIds.length ? supabase.from("servico_pedidos").select("id,servico_nome").eq("escola_id",schoolId).in("id",serviceIds) : Promise.resolve({data:[],error:null}),
  ]);
  if (students.error || months.error || services.error) throw new Error("Não foi possível consultar os detalhes do histórico.");
  const names = new Map<string,string>((students.data ?? []).map(row => [row.id, row.nome_completo || row.nome] as const));
  const monthNames = new Map<string,string>((months.data ?? []).map(row => [row.id, row.ano_referencia + "-" + String(row.mes_referencia).padStart(2,"0")] as const));
  const serviceNames = new Map<string,string>((services.data ?? []).map(row => [row.id, row.servico_nome] as const));
  const rows: ManualReceivingHistoryItem[] = records.map(row => ({
    pagamentoId: row.id, escolaId: schoolId,
    alunoNome: row.aluno_id ? names.get(row.aluno_id) ?? "Aluno não disponível" : "Aluno não disponível",
    descricao: "mensalidade_id" in row ? monthNames.get(row.mensalidade_id ?? "") ?? "Propina" : serviceNames.get(row.servico_pedido_id ?? "") ?? "Serviço",
    valor: Number("valor_pago" in row ? row.valor_pago : row.amount),
    registadoEm: row.created_at,
    enviadoEm: proofSubmittedAt(row.meta),
    ...manualHistoryDecision(row.status,row.meta,row.settled_at),
  }));
  return { rows, total: result.count ?? 0 };
}

export async function getManualReceivingCount(escolaId: string) {
  const supabase = await createClient();
  const schoolId = await requireFinanceiroAccess(supabase, escolaId);
  const { count, error } = await (supabase as any).from("vw_recebimentos_manuais")
    .select("pagamento_id", { count: "exact", head: true }).eq("escola_id", schoolId)
    .eq("estado_operacional", "comprovativo_enviado");
  if (error) throw new Error("Não foi possível consultar os recebimentos.");
  return { schoolId, count: count ?? 0 };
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
  const supabase = await createClient();

  try {
    const pagamentoEscolaId = await resolvePagamentoEscolaId(supabase, pagamentoId);
    await requireFinanceiroAccess(supabase, pagamentoEscolaId);

    const { data, error } = await (supabase as any).rpc("validar_lote_pagamentos", {
      p_pagamento_id: pagamentoId,
      p_aprovado: aprovado,
      p_mensagem_secretaria: mensagemSecretaria || undefined,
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
