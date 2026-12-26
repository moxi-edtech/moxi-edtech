type Resultado = { importados?: number; repetidos?: number; linhasNaoLidas?: number[] };

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function resumoImportacao({ importados = 0, repetidos = 0, linhasNaoLidas = [] }: Resultado) {
  const detalhes: string[] = [];
  if (repetidos > 0) detalhes.push(`${plural(repetidos, "já existia", "já existiam")}.`);
  if (linhasNaoLidas.length > 0) {
    const mostradas = linhasNaoLidas.slice(0, 8).join(", ");
    detalhes.push(`Linhas não lidas: ${mostradas}${linhasNaoLidas.length > 8 ? ` e mais ${linhasNaoLidas.length - 8}` : ""}.`);
  }
  return {
    titulo: importados === 0 ? "Sem movimentos novos." : `${plural(importados, "movimento importado", "movimentos importados")}.`,
    detalhe: detalhes.join(" ") || undefined,
  };
}
