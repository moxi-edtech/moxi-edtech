import type { NaturezaDocumento } from "./rodapeDocumento";

/**
 * Classificação de natureza de cada documento académico emitido.
 *
 * Regra (David, 2026-12-19): documento emitido a partir de dados
 * oficiais/publicados é «Documento oficial». Só é não oficial o que
 * por verdade do produto ainda não é emissão:
 * - acompanhamento: notas em curso do aluno (não substitui pauta
 *   nem certificado) e plano de aula ainda não aprovado;
 * - conferência: rascunho/pré-visualização explícitos (ex.: prova
 *   em modo conferência, calendário em rascunho) — nunca o download
 *   normal de um documento.
 *
 * Documento novo entra aqui antes de nascer; a guarda
 * natureza-documentos.spec.ts enumera esta tabela contra os
 * geradores para nenhum default errado voltar.
 */
export const NATUREZA_DOCUMENTOS = {
  "mini-pauta": "oficial",
  "pauta-trimestral": "oficial",
  "pauta-geral": "oficial",
  "pauta-anual": "oficial",
  "boletim-lote": "oficial",
  "boletim-aluno": "acompanhamento",
  certificado: "oficial",
  declaracao: "oficial",
  horario: "oficial",
  "mapa-aproveitamento": "oficial",
  "lista-nominal": "oficial",
  extracto: "oficial",
  "cartao-estudante": "oficial",
  "comprovativo-matricula": "oficial",
  "ficha-inscricao": "oficial",
  "plano-aula-aprovado": "oficial",
  "plano-aula-rascunho": "acompanhamento",
  "prova-publicada": "oficial",
  "prova-conferencia": "conferencia",
} as const satisfies Record<string, NaturezaDocumento>;

export type DocumentoClassificado = keyof typeof NATUREZA_DOCUMENTOS;
