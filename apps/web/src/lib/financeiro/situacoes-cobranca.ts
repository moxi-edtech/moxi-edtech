export const SITUACOES_COBRANCA = [
  ["novo", "Por contactar"],
  ["em_contato", "Contactado"],
  ["promessa", "Prometeu pagar"],
  ["escalado", "Com a Direcção"],
  ["resolvido", "Resolvido"],
] as const;

export type SituacaoCobranca = (typeof SITUACOES_COBRANCA)[number][0];

export const ehSituacaoCobranca = (valor: unknown): valor is SituacaoCobranca =>
  SITUACOES_COBRANCA.some(([chave]) => chave === valor);

export const nomeSituacaoCobranca = (valor: unknown) =>
  SITUACOES_COBRANCA.find(([chave]) => chave === valor)?.[1] ?? "Por contactar";
