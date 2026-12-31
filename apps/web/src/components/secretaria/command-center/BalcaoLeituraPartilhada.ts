import { createContext } from "react";

/**
 * Última leitura confirmada, partilhada pelos separadores de um atendimento.
 * Evita que cada separador volte a carregar o mesmo aluno ao abrir.
 *
 * Vive só em memória e dentro dos painéis retidos, que já são isolados por
 * utilizador, escola, polo e aluno. É trocada por uma vazia quando começa ou
 * termina um envio e a cada operação gravada. Sem painéis retidos não existe.
 */
export type LeituraPartilhada = Map<string, { em: number; valor: unknown }>;

export const BalcaoLeituraContext = createContext<LeituraPartilhada | null>(null);

const VALIDADE_MS = 60_000;

export function lerPartilhada<T>(leitura: LeituraPartilhada | null, chave: string, agora = Date.now()): T | null {
  const entrada = leitura?.get(chave);
  return entrada && agora - entrada.em < VALIDADE_MS ? entrada.valor as T : null;
}

export function guardarPartilhada(leitura: LeituraPartilhada | null, chave: string, valor: unknown, agora = Date.now()) {
  leitura?.set(chave, { em: agora, valor });
}
