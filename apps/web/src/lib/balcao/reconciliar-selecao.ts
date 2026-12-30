type ItemSeleccionado = { id: string; tipo: string; preco: number };

/**
 * Alinha a selecção do balcão com as mensalidades que o servidor acabou de
 * confirmar: retira as já liquidadas e corrige saldos alterados. Serviços não
 * dependem deste saldo. Devolve a mesma referência quando nada mudou.
 */
export function reconciliarItensComSaldo<T extends ItemSeleccionado>(
  itens: T[],
  mensalidades: ReadonlyArray<T & { tipo: "mensalidade" }>,
): T[] {
  const actuais = new Map(mensalidades.map((item) => [item.id, item] as const));
  let mudou = false;
  const proximos: T[] = [];
  for (const item of itens) {
    if (item.tipo !== "mensalidade") {
      proximos.push(item);
      continue;
    }
    const actual = actuais.get(item.id);
    if (actual && actual.preco > 0 && actual.preco === item.preco) {
      proximos.push(item);
      continue;
    }
    mudou = true;
    if (actual && actual.preco > 0) proximos.push(actual);
  }
  return mudou ? proximos : itens;
}
