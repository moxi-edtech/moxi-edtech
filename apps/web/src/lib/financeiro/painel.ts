import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";
import { getManualReceivingCount } from "@/features/financeiro/actions";
import { canReadCashMovements, expedienteAccess, todayLuanda } from "@/lib/secretaria/expediente";
import { optionalDashboardRead, readEstadoHoje, readInadimplenciaTop, readPagamentosRecentes } from "@/lib/server/dashboard-reads";

const CONFIRMADOS = ["pago", "concluido", "settled", "liquidado"];
const PAGINA_CAIXA = 1000;
const MAXIMO_CAIXA = 5000;

/**
 * Todos os recebimentos confirmados do dia, em cêntimos para não acumular arredondamentos.
 * `total: null` = quem vai declarar o caixa ainda não o fez; a contagem continua cega.
 * O Director-Geral vê sempre o valor.
 */
async function readCaixaDia(supabase: SupabaseClient<any>, escolaId: string, dia: string) {
  const access = await expedienteAccess(escolaId);
  if (!access.ok) throw new Error("Sem acesso ao caixa");
  const { data: fecho, error: fechoError } = await supabase.from("fecho_caixa").select("status")
    .eq("escola_id", escolaId).eq("day_key", dia).maybeSingle();
  if (fechoError) throw fechoError;
  const podeVerTotal = canReadCashMovements(access, fecho?.status);
  let centimos = 0;
  let quantidade = 0;
  for (;;) {
    const { data, error } = await supabase.from("pagamentos").select("id, valor_pago")
      .eq("escola_id", escolaId).eq("day_key", dia).in("status", CONFIRMADOS)
      .order("id").range(quantidade, quantidade + PAGINA_CAIXA - 1);
    if (error) throw error;
    for (const row of data ?? []) centimos += Math.round(Number(row.valor_pago ?? 0) * 100);
    quantidade += data?.length ?? 0;
    if ((data?.length ?? 0) < PAGINA_CAIXA) return { total: podeVerTotal ? centimos / 100 : null, quantidade };
    if (quantidade >= MAXIMO_CAIXA) throw new Error("Volume diário acima do limite do painel");
  }
}

async function readPorConciliar(supabase: SupabaseClient<any>, escolaId: string) {
  const { count, error } = await supabase.from("financeiro_transacoes_importadas")
    .select("id", { count: "exact", head: true })
    .eq("escola_id", escolaId).eq("status", "pendente").eq("tipo", "credito");
  if (error || count === null) throw error ?? new Error("Contagem indisponível");
  return count;
}

async function readCaixaMes(supabase: SupabaseClient<any>, escolaId: string, mes: string) {
  const { data, error } = await supabase.from("vw_financeiro_caixa_mes").select("recebido_total")
    .eq("escola_id", escolaId).eq("mes_ref", mes).maybeSingle();
  if (error) throw error;
  return Number(data?.recebido_total ?? 0);
}

async function readPrevistoMes(supabase: SupabaseClient<any>, escolaId: string, anoLetivoId: string, mes: string) {
  const { data, error } = await supabase.from("vw_financeiro_kpis_mes_ano").select("previsto_total")
    .eq("escola_id", escolaId).eq("ano_letivo_id", anoLetivoId).eq("mes_ref", mes).maybeSingle();
  if (error) throw error;
  return Number(data?.previsto_total ?? 0);
}

async function readDivida(supabase: SupabaseClient<any>, escolaId: string, anoLetivoId: string) {
  const { data, error } = await supabase.from("vw_financeiro_dashboard_ano").select("total_inadimplente, alunos_inadimplentes")
    .eq("escola_id", escolaId).eq("ano_letivo_id", anoLetivoId).maybeSingle();
  if (error) throw error;
  return { total: Number(data?.total_inadimplente ?? 0), alunos: Number(data?.alunos_inadimplentes ?? 0) };
}

/** Pagamentos do dia com a propina que já tem recibo: só a que está paga por inteiro. */
async function readPagamentosDia(supabase: SupabaseClient<any>, escolaId: string, dia: string) {
  const pagamentos = await readPagamentosRecentes(supabase, escolaId, dia, 6);
  if (pagamentos.length === 0) return [];
  // Sem esta leitura a lista continua a aparecer; só o recibo fica por oferecer.
  const recibos = await optionalDashboardRead(async () => {
    const { data: ligados, error } = await supabase.from("pagamentos").select("id, mensalidade_id")
      .eq("escola_id", escolaId).eq("status", "settled").in("id", pagamentos.map((item) => item.id))
      .not("mensalidade_id", "is", null).order("id").limit(6);
    if (error) throw error;
    if (!ligados?.length) return new Map<string, string>();
    const { data: pagas, error: pagasError } = await supabase.from("mensalidades").select("id")
      .eq("escola_id", escolaId).eq("status", "pago").in("id", ligados.map((item) => item.mensalidade_id))
      .order("id").limit(6);
    if (pagasError) throw pagasError;
    const comRecibo = new Set((pagas ?? []).map((item) => item.id));
    return new Map<string, string>(ligados.filter((item) => comRecibo.has(item.mensalidade_id)).map((item) => [item.id, item.mensalidade_id]));
  });
  return pagamentos.map((item) => ({ ...item, propinaComRecibo: recibos?.get(item.id) ?? null }));
}

/**
 * Leitura única do painel. Quem chama já autorizou a sessão e a escola.
 * Cada bloco falha sozinho: `null` significa indisponível, nunca zero.
 */
export async function readPainelFinanceiro(supabase: SupabaseClient<any>, escolaId: string, anoLetivoPedido?: string | null) {
  const dia = todayLuanda();
  const mes = `${dia.slice(0, 7)}-01`;
  const ano = await optionalDashboardRead(() => resolveAcademicYearScope(supabase, { escolaId, requestedAcademicYearId: anoLetivoPedido, operation: "READ" }));
  const [estado, caixaDia, porValidar, porConciliar, recebidoMes, previstoMes, divida, pagamentos, devedores, avisos] = await Promise.all([
    optionalDashboardRead(() => readEstadoHoje(supabase, escolaId)),
    optionalDashboardRead(() => readCaixaDia(supabase, escolaId, dia)),
    optionalDashboardRead(async () => (await getManualReceivingCount(escolaId)).count),
    optionalDashboardRead(() => readPorConciliar(supabase, escolaId)),
    optionalDashboardRead(() => readCaixaMes(supabase, escolaId, mes)),
    ano ? optionalDashboardRead(() => readPrevistoMes(supabase, escolaId, ano.id, mes)) : null,
    ano ? optionalDashboardRead(() => readDivida(supabase, escolaId, ano.id)) : null,
    optionalDashboardRead(() => readPagamentosDia(supabase, escolaId, dia)),
    ano ? optionalDashboardRead(async () => (await readInadimplenciaTop(supabase, escolaId, ano.id, 6))?.data ?? null) : null,
    optionalDashboardRead(async () => {
      const { data, error } = await supabase.from("notifications")
        .select("id, escola_id, titulo, mensagem, link_acao, lida, created_at, tipo, target_role")
        .eq("escola_id", escolaId).in("target_role", ["financeiro", "secretaria_financeiro", "admin_financeiro"]).eq("lida", false)
        .order("created_at", { ascending: false }).order("id").limit(5);
      if (error) throw error;
      return (data ?? []) as Database["public"]["Tables"]["notifications"]["Row"][];
    }),
  ]);
  return {
    ano: ano ? { id: ano.id, ano: ano.ano, activo: ano.status === "ACTIVE" } : null,
    estado, caixaDia, porValidar, porConciliar, recebidoMes, previstoMes, divida, pagamentos, devedores, avisos: avisos ?? [],
  };
}

export type PainelFinanceiro = Awaited<ReturnType<typeof readPainelFinanceiro>>;
