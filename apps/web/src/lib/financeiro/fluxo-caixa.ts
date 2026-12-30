export type FluxoCaixaMes = {
  mes_ref: string | null;
  saldo_anterior: number | string | null;
  entradas_total: number | string | null;
  saidas_total: number | string | null;
};

/** Totais do período a partir de vw_relatorio_financeiro_escolar_fluxo_mensal (uma linha por mês). */
export function resumirFluxoCaixa(rows: FluxoCaixaMes[]) {
  const ordenados = [...rows].sort((a, b) => String(a.mes_ref).localeCompare(String(b.mes_ref)));
  const entradasTotal = ordenados.reduce((sum, row) => sum + Number(row.entradas_total ?? 0), 0);
  const estornosTotal = ordenados.reduce((sum, row) => sum + Number(row.saidas_total ?? 0), 0);
  const saldoAnterior = Number(ordenados[0]?.saldo_anterior ?? 0);
  const saldoPeriodo = entradasTotal - estornosTotal;
  return { entradasTotal, estornosTotal, saldoAnterior, saldoPeriodo, saldoAcumulado: saldoAnterior + saldoPeriodo };
}
