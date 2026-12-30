/**
 * Siglas do cabeçalho sem duplicados: a sigla vinda do leitor manda; em
 * colisão (ex.: Língua Portuguesa / Língua Inglesa) usa-se a palavra que
 * distingue o nome, nunca uma sigla inventada fora do nome.
 */
export function siglasUnicasMapa(colunas: Array<{ sigla: string; nome: string }>): string[] {
  const usadas = new Set<string>();
  return colunas.map((c) => {
    let sigla = (c.sigla || c.nome.slice(0, 3)).toUpperCase();
    if (usadas.has(sigla)) {
      const palavras = c.nome.split(/\s+/).filter((p) => p.length >= 3);
      for (const palavra of palavras.slice(1)) {
        const candidata = palavra.slice(0, 3).toUpperCase();
        if (!usadas.has(candidata)) { sigla = candidata; break; }
      }
    }
    let base = sigla;
    let n = 2;
    while (usadas.has(sigla)) sigla = `${base}${n++}`;
    usadas.add(sigla);
    return sigla;
  });
}
