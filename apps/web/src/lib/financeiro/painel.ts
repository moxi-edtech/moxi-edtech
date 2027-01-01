import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { aFazerAgora, type PendenciasCaixa } from "@/lib/financeiro/a-fazer-agora";
import { ecraDoLink } from "@/lib/financeiro/ecras-modais";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";
import { getManualReceivingCount } from "@/features/financeiro/actions";
import { inicioDaData, podeDefinirInicio, POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { podeVerSalarios } from "@/lib/financeiro/funcionarios";
import { lerRecebidoNoMes, PAGAMENTOS_CONFIRMADOS } from "@/lib/financeiro/periodo-pagamentos";
import { lerSaidasDoMes, podeRegistarSaidas, podeVerSaidas } from "@/lib/financeiro/saidas";
import { canReadCashMovements, expedienteAccess, todayLuanda } from "@/lib/secretaria/expediente";
import { optionalDashboardRead, readEstadoHoje, readInadimplenciaTop, readPagamentosRecentes } from "@/lib/server/dashboard-reads";

const PAGINA_CAIXA = 1000;
const MAXIMO_CAIXA = 5000;
const DIAS_POR_FECHAR = 7;
const HORA_DO_FECHO = "17:00";

type AcessoCaixa = ReturnType<typeof expedienteAccess>;

/**
 * Todos os recebimentos confirmados do dia, em cêntimos para não acumular arredondamentos.
 * `total: null` = quem vai declarar o caixa ainda não o fez; a contagem continua cega.
 * O Director-Geral vê sempre o valor.
 */
async function readCaixaDia(supabase: SupabaseClient<any>, escolaId: string, dia: string, acesso: AcessoCaixa) {
  const access = await acesso;
  if (!access.ok) throw new Error("Sem acesso ao caixa");
  const { data: fecho, error: fechoError } = await supabase.from("fecho_caixa").select("status")
    .eq("escola_id", escolaId).eq("day_key", dia).maybeSingle();
  if (fechoError) throw fechoError;
  const podeVerTotal = canReadCashMovements(access, fecho?.status);
  let centimos = 0;
  let quantidade = 0;
  for (;;) {
    const { data, error } = await supabase.from("pagamentos").select("id, valor_pago")
      .eq("escola_id", escolaId).eq("day_key", dia).in("status", PAGAMENTOS_CONFIRMADOS)
      .order("id").range(quantidade, quantidade + PAGINA_CAIXA - 1);
    if (error) throw error;
    for (const row of data ?? []) centimos += Math.round(Number(row.valor_pago ?? 0) * 100);
    quantidade += data?.length ?? 0;
    if ((data?.length ?? 0) < PAGINA_CAIXA) return { total: podeVerTotal ? centimos / 100 : null, quantidade };
    if (quantidade >= MAXIMO_CAIXA) throw new Error("Volume diário acima do limite do painel");
  }
}

/**
 * Fechos que pedem uma decisão a quem está a ver: por corrigir, por aprovar e dias
 * com recebimentos sem fecho. Hoje só entra depois da hora de fecho da escola.
 */
async function readPendenciasCaixa(supabase: SupabaseClient<any>, escolaId: string, dia: string, acesso: AcessoCaixa): Promise<PendenciasCaixa> {
  const access = await acesso;
  if (!access.ok) throw new Error("Sem acesso ao caixa");
  const podeDeclarar = access.canClose || (access.canApprove && !access.canConfigure);
  const diaAntes = (dias: number) => new Date(Date.parse(`${dia}T00:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);
  const [abertos, recentes, config] = await Promise.all([
    supabase.from("fecho_caixa").select("day_key, status, declared_by, operador_id")
      .eq("escola_id", escolaId).in("status", ["declared", "rejected"]).order("day_key").limit(50),
    supabase.from("fecho_caixa").select("day_key")
      .eq("escola_id", escolaId).gte("day_key", diaAntes(DIAS_POR_FECHAR)).lte("day_key", dia).order("day_key").limit(50),
    supabase.from("secretaria_expediente_config").select("close_time").eq("escola_id", escolaId).maybeSingle(),
  ]);
  for (const leitura of [abertos, recentes, config]) if (leitura.error) throw leitura.error;
  const comFecho = new Set((recentes.data ?? []).map((item) => item.day_key));
  const agora = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Luanda", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const horaDeFechar = agora >= String(config.data?.close_time ?? HORA_DO_FECHO).slice(0, 5);
  // Cada dia sem fecho é verificado: um dia já fechado nunca esconde outro mais antigo.
  const semFecho = podeDeclarar
    ? Array.from({ length: DIAS_POR_FECHAR + 1 }, (_, indice) => diaAntes(DIAS_POR_FECHAR - indice)).filter((item) => !comFecho.has(item) && (item !== dia || horaDeFechar))
    : [];
  const porFechar = (await Promise.all(semFecho.map(async (item) => {
    const { data, error } = await supabase.from("pagamentos").select("id")
      .eq("escola_id", escolaId).eq("day_key", item).in("status", PAGAMENTOS_CONFIRMADOS).order("id").limit(1);
    if (error) throw error;
    return data?.length ? item : null;
  }))).filter((item): item is string => item !== null);
  return {
    porCorrigir: podeDeclarar ? (abertos.data ?? []).filter((item) => item.status === "rejected").map((item) => item.day_key) : [],
    porAprovar: access.canApprove
      ? (abertos.data ?? []).filter((item) => item.status === "declared" && (item.declared_by ?? item.operador_id) !== access.userId).map((item) => item.day_key)
      : [],
    porFechar,
  };
}

/** O que já foi pago e espera confirmação: comprovativos e matrículas por compensar. */
async function readPorValidar(supabase: SupabaseClient<any>, escolaId: string) {
  const [comprovativos, matriculas] = await Promise.all([
    getManualReceivingCount(escolaId),
    supabase.from("candidaturas").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("status", "aguardando_compensacao"),
  ]);
  if (matriculas.error || matriculas.count === null || comprovativos.count === null) throw matriculas.error ?? new Error("Contagem indisponível");
  return comprovativos.count + matriculas.count;
}

/** Null para quem não vê saídas; `total: null` quando a leitura falhou. */
async function readSaidas(supabase: SupabaseClient<any>, escolaId: string, mes: string, acesso: AcessoCaixa) {
  const access = await acesso;
  if (!access.ok || !podeVerSaidas(access.roles)) return null;
  const lido = await optionalDashboardRead(() => lerSaidasDoMes(supabase, escolaId, mes));
  return { total: lido?.total ?? null, podeRegistar: podeRegistarSaidas(access.roles) };
}

async function readPorConciliar(supabase: SupabaseClient<any>, escolaId: string) {
  const { count, error } = await supabase.from("financeiro_transacoes_importadas")
    .select("id", { count: "exact", head: true })
    .eq("escola_id", escolaId).eq("status", "pendente").eq("tipo", "credito");
  if (error || count === null) throw error ?? new Error("Contagem indisponível");
  return count;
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

/** Mês em que a escola começou a cobrar neste ano; `porDefinir` só para quem pode defini-lo e enquanto nada foi recebido. */
async function readInicioCobranca(supabase: SupabaseClient<any>, escolaId: string, anoLetivo: { id: string; ano: number }, acesso: AcessoCaixa) {
  const [definido, recebida, access] = await Promise.all([
    supabase.from("financeiro_inicio_cobranca").select("inicio").eq("escola_id", escolaId).eq("ano_letivo_id", anoLetivo.id).maybeSingle(),
    supabase.from("mensalidades").select("id").eq("escola_id", escolaId).eq("ano_letivo", String(anoLetivo.ano)).gt("valor_pago_total", 0).order("id").limit(1),
    acesso,
  ]);
  if (definido.error || recebida.error) throw definido.error ?? recebida.error;
  const mes = definido.data ? inicioDaData(definido.data.inicio) : null;
  return { mes, porDefinir: (mes === null || mes === POR_COMECAR) && recebida.data?.length === 0 && access.ok && podeDefinirInicio(access.roles) };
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
  const acesso = expedienteAccess(escolaId);
  const [estado, caixaDia, caixaPendente, porValidar, porConciliar, recebidoMes, saidas, salarios, previstoMes, divida, pagamentos, devedores, inicio, avisos] = await Promise.all([
    optionalDashboardRead(() => readEstadoHoje(supabase, escolaId)),
    optionalDashboardRead(() => readCaixaDia(supabase, escolaId, dia, acesso)),
    optionalDashboardRead(() => readPendenciasCaixa(supabase, escolaId, dia, acesso)),
    optionalDashboardRead(() => readPorValidar(supabase, escolaId)),
    optionalDashboardRead(() => readPorConciliar(supabase, escolaId)),
    optionalDashboardRead(async () => (await lerRecebidoNoMes(supabase, escolaId, mes)).total),
    readSaidas(supabase, escolaId, mes, acesso),
    optionalDashboardRead(() => podeVerSalarios(supabase, escolaId)),
    ano ? optionalDashboardRead(() => readPrevistoMes(supabase, escolaId, ano.id, mes)) : null,
    ano ? optionalDashboardRead(() => readDivida(supabase, escolaId, ano.id)) : null,
    optionalDashboardRead(() => readPagamentosDia(supabase, escolaId, dia)),
    ano ? optionalDashboardRead(async () => (await readInadimplenciaTop(supabase, escolaId, ano.id, 6))?.data ?? null) : null,
    ano?.status === "ACTIVE" ? optionalDashboardRead(() => readInicioCobranca(supabase, escolaId, ano, acesso)) : null,
    optionalDashboardRead(async () => {
      const { data, error } = await supabase.from("notifications")
        .select("id, escola_id, titulo, mensagem, link_acao, lida, created_at, tipo, target_role")
        .eq("escola_id", escolaId).in("target_role", ["financeiro", "secretaria_financeiro", "admin_financeiro"]).eq("lida", false)
        .order("created_at", { ascending: false }).order("id").limit(5);
      if (error) throw error;
      return (data ?? []) as Database["public"]["Tables"]["notifications"]["Row"][];
    }),
  ]);
  const agora = aFazerAgora({ hoje: dia, caixa: caixaPendente, porValidar, porConciliar, divida, inicioPorDefinir: Boolean(inicio?.porDefinir && (inicio.mes === POR_COMECAR || divida?.alunos)) });
  // O aviso de um pagamento que já está na lista de tarefas não aparece duas vezes.
  const repetido = (link: string | null) => { const destino = link ? ecraDoLink(link) : null; return Boolean(porValidar) && destino?.tipo === "ecra" && destino.ecra === "recebimentos"; };
  return {
    agora,
    ano: ano ? { id: ano.id, ano: ano.ano, activo: ano.status === "ACTIVE" } : null,
    inicioCobranca: inicio?.mes ?? null, estado, caixaDia, recebidoMes, saidas, salarios: salarios === true, previstoMes, divida, pagamentos, devedores, avisos: (avisos ?? []).filter((aviso) => !repetido(aviso.link_acao)),
  };
}

export type PainelFinanceiro = Awaited<ReturnType<typeof readPainelFinanceiro>>;
