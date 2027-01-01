import type { SupabaseClient } from "@supabase/supabase-js";

/** Os estados que contam como dinheiro recebido; os mesmos de vw_financeiro_caixa_mes. */
export const PAGAMENTOS_CONFIRMADOS = ["pago", "concluido", "settled", "liquidado"];

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Cada forma de pagamento com os nomes que já teve na base. */
export const METODOS_PAGAMENTO = [
  { id: "dinheiro", label: "Dinheiro", valores: ["cash", "dinheiro"] },
  { id: "tpa", label: "TPA", valores: ["tpa"] },
  { id: "transferencia", label: "Transferência", valores: ["transfer", "transferencia"] },
  { id: "multicaixa", label: "Multicaixa", valores: ["mcx", "multicaixa"] },
  { id: "kwik", label: "Kwik", valores: ["kwik", "kiwk"] },
] as const;

/** "AAAA-MM", ou "mes" para o mês actual; null quando o período é em dias. */
export const mesDoPeriodo = (days: string, hoje: string) => days === "mes" ? hoje.slice(0, 7) : MES.test(days) ? days : null;

export const TIPOS_PAGAMENTO = [{ id: "propinas", label: "Propinas" }, { id: "outros", label: "Outros pagamentos" }] as const;

export type FiltroPagamentos = { metodo: string | null; tipo: string | null };

/** Só valores conhecidos; um filtro inventado não filtra nem chega à base. */
export function lerFiltroPagamentos(query: URLSearchParams): FiltroPagamentos {
  return {
    metodo: METODOS_PAGAMENTO.find((item) => item.id === query.get("metodo"))?.id ?? null,
    tipo: TIPOS_PAGAMENTO.find((item) => item.id === query.get("tipo"))?.id ?? null,
  };
}

/** Aplica-se à lista, ao total e à exportação. Sem propina ligada, é outro pagamento. */
export function aplicarFiltroPagamentos<T>(query: T, { metodo, tipo }: FiltroPagamentos): T {
  let consulta = query as unknown as Filtravel;
  const valores = METODOS_PAGAMENTO.find((item) => item.id === metodo)?.valores;
  if (valores) consulta = consulta.in("metodo", [...valores]);
  if (tipo === "propinas") consulta = consulta.not("mensalidade_id", "is", null);
  if (tipo === "outros") consulta = consulta.is("mensalidade_id", null);
  return consulta as unknown as T;
}

type Filtravel = { gte(coluna: string, valor: string): Filtravel; in(coluna: string, valores: string[]): Filtravel; is(coluna: string, valor: null): Filtravel; not(coluna: string, operador: string, valor: null): Filtravel };

/**
 * Um mês segue o cartão "Recebido no mês": data do pagamento nesse mês e só os confirmados.
 * Os outros períodos contam dias desde o registo.
 */
export function filtrarPeriodoPagamentos<T>(query: T, days: string, hoje: string): T {
  const consulta = query as unknown as Filtravel;
  const pedido = mesDoPeriodo(days, hoje);
  if (pedido) {
    const [ano, mes] = pedido.split("-").map(Number);
    const fim = new Date(Date.UTC(ano!, mes!, 1)).toISOString().slice(0, 10);
    return (consulta.gte("data_pagamento", `${pedido}-01`).in("status", PAGAMENTOS_CONFIRMADOS) as unknown as { lt(c: string, v: string): T }).lt("data_pagamento", fim);
  }
  const dias = Number.parseInt(days, 10);
  const desde = Number.isFinite(dias) && dias > 0 ? new Date(Date.now() - dias * 86_400_000).toISOString() : "1970-01-01";
  return consulta.gte("created_at", desde) as unknown as T;
}

/** O único número de "Recebido no mês": o do cartão e o da lista que ele abre. `mes` é AAAA-MM-01. */
export async function lerRecebidoNoMes(supabase: SupabaseClient<any>, escolaId: string, mes: string) {
  const { data, error } = await supabase.from("vw_financeiro_caixa_mes").select("recebido_total, recebimentos_total")
    .eq("escola_id", escolaId).eq("mes_ref", mes).maybeSingle();
  if (error) throw error;
  return { total: Number(data?.recebido_total ?? 0), quantidade: Number(data?.recebimentos_total ?? 0) };
}

const PAGINA = 1000;
const MAXIMO = 20_000;

/** Total do mês com filtros, em cêntimos para não acumular arredondamentos. */
export async function somarRecebidoFiltrado(supabase: SupabaseClient<any>, escolaId: string, mes: string, filtro: FiltroPagamentos) {
  let centimos = 0;
  for (let quantidade = 0; ;) {
    const base = supabase.from("pagamentos").select("id, valor_pago").eq("escola_id", escolaId);
    const { data, error } = await aplicarFiltroPagamentos(filtrarPeriodoPagamentos(base, mes, mes), filtro)
      .order("id").range(quantidade, quantidade + PAGINA - 1);
    if (error) throw error;
    for (const linha of data ?? []) centimos += Math.round(Number(linha.valor_pago ?? 0) * 100);
    quantidade += data?.length ?? 0;
    if ((data?.length ?? 0) < PAGINA) return { total: centimos / 100, quantidade };
    if (quantidade >= MAXIMO) throw new Error("Volume mensal acima do limite");
  }
}
