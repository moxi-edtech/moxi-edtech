type Movimento = { tipo: string; referencia_tabela: string; tipo_evento: string; valor: number | string };

/** Dinheiro recebido do aluno segundo o livro-razão: pagamentos liquidados menos os estornados. */
export function totalPagoNoLivro(movimentos: Movimento[]): number {
  return movimentos.reduce((total, m) => {
    if (m.referencia_tabela !== "pagamentos") return total;
    if (m.tipo === "debito") return total - Number(m.valor);
    return m.tipo_evento === "liquidado" ? total + Number(m.valor) : total;
  }, 0);
}
