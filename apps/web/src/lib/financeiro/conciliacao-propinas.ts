export type PropinaAberta = { id: string; mes: number | null; ano: number | null; saldo: number };

type MensalidadeRow = {
  id: string;
  mes_referencia: number | null;
  ano_referencia: number | null;
  data_vencimento: string | null;
  created_at: string | null;
  valor: number | string | null;
  valor_previsto: number | string | null;
  valor_pago_total: number | string | null;
};

/** Mesma ordem de dívida de `financeiro_validar_ordem_pagamento_mensalidade`: a primeira é a única que se pode receber. */
export function ordenarPropinasAbertas(rows: MensalidadeRow[]): PropinaAberta[] {
  const chave = (r: MensalidadeRow) => {
    const [ano, mes] = (r.data_vencimento ?? "").split("-").map(Number);
    return { ano: r.ano_referencia ?? (ano || null), mes: r.mes_referencia ?? (mes || null) };
  };
  return rows
    .map((r) => ({ r, ...chave(r) }))
    .sort(
      (a, b) =>
        (a.ano ?? Infinity) - (b.ano ?? Infinity) ||
        (a.mes ?? Infinity) - (b.mes ?? Infinity) ||
        (a.r.data_vencimento ?? "").localeCompare(b.r.data_vencimento ?? "") ||
        (a.r.created_at ?? "").localeCompare(b.r.created_at ?? "") ||
        a.r.id.localeCompare(b.r.id),
    )
    .map(({ r, ano, mes }) => ({
      id: r.id,
      mes,
      ano,
      saldo: Math.max(Number(r.valor_previsto ?? r.valor ?? 0) - Number(r.valor_pago_total ?? 0), 0),
    }));
}

/** Motivo pelo qual a propina não pode ser conciliada com este valor, ou null. A decisão final é da RPC. */
export function motivoBloqueio(propinas: PropinaAberta[], indice: number, valor: number): string | null {
  if (indice > 0) return "Regularize primeiro a mais antiga";
  if (Math.abs(propinas[indice].saldo - valor) > 0.01) return "Valor diferente do saldo";
  return null;
}
