/**
 * Rodapé comum dos documentos académicos.
 *
 * Um só contrato de conteúdo para todos os geradores — React-PDF
 * (templates/pdf/RodapeDocumento) e pdf-lib (lib/pdf/documentTemplate,
 * lib/documentos/nominalA4) — para os documentos não parecerem de
 * sistemas diferentes: mesma posição, mesma tipografia, mesma
 * assinatura da plataforma.
 *
 * Regras de verdade:
 * - escola só quando vem dos metadados canónicos (nunca inventada);
 * - emissão só quando há data/hora real de geração;
 * - referência (hash/validação) só quando existe de facto;
 * - a natureza diz a verdade: conferência e acompanhamento nunca se
 *   apresentam como documento oficial.
 */

/** Cunho editorial institucional da plataforma — sóbrio, sem slogan. */
export const ASSINATURA_PLATAFORMA = "KLASSE · Plataforma de Gestão Escolar · www.klasse.ao";

export type NaturezaDocumento = "oficial" | "conferencia" | "acompanhamento";

export type RodapeDocumentoDados = {
  /** Nome da escola vindo dos metadados canónicos; omitido se ausente. */
  escola?: string | null;
  /** Título/tipo do documento, ex.: "Mini-Pauta", "Boletim Trimestral". */
  documento: string;
  natureza: NaturezaDocumento;
  /** Data/hora real de emissão já formatada; omitida se não existir. */
  emissao?: string | null;
  /** Hash ou referência de validação real; omitida se não existir. */
  referencia?: string | null;
  /** Nota real adicional (ex.: utilizador emissor); omitida se ausente. */
  extra?: string | null;
};

export const ROTULO_NATUREZA: Record<NaturezaDocumento, string> = {
  oficial: "Documento oficial",
  conferencia: "Documento de conferência · Não oficial",
  acompanhamento: "Documento de acompanhamento · Não oficial",
};

const limpo = (valor?: string | null) => {
  const texto = valor?.trim();
  return texto && texto !== "—" ? texto : null;
};

export type RodapeDocumentoLinhas = {
  /** "Escola • Documento" (ou só o documento sem escola canónica). */
  identificacao: string;
  /** "Natureza • Emitido em … • Ref. …" só com partes reais. */
  detalhe: string;
  assinatura: string;
};

export function linhasRodapeDocumento(dados: RodapeDocumentoDados): RodapeDocumentoLinhas {
  const escola = limpo(dados.escola);
  const emissao = limpo(dados.emissao);
  const referencia = limpo(dados.referencia);
  return {
    identificacao: [escola, dados.documento].filter(Boolean).join(" • "),
    detalhe: [
      ROTULO_NATUREZA[dados.natureza],
      emissao ? `Emitido em ${emissao}` : null,
      referencia ? `Ref. ${referencia}` : null,
      limpo(dados.extra),
    ]
      .filter(Boolean)
      .join(" • "),
    assinatura: ASSINATURA_PLATAFORMA,
  };
}

export function rotuloPagina(pageNumber: number, totalPages: number): string {
  return `Página ${pageNumber} de ${totalPages}`;
}

/** Geometria única do rodapé (pt), igual em A4/A3, retrato ou paisagem. */
export const RODAPE_GEOMETRIA = {
  /** Distância da base da página à linha superior do rodapé. */
  bottom: 18,
  /** Margem lateral do rodapé, independente do padding do conteúdo. */
  lateral: 24,
  /** Altura reservada: conteúdo deve deixar pelo menos isto livre. */
  alturaReservada: 46,
  fontSize: 7,
} as const;
