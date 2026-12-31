import { ROTULO_NATUREZA, type NaturezaDocumento } from "./rodapeDocumento";
import { provincialLabel } from "../documentos/institutionalHeader";
import { findMunicipality } from "../documentos/territorialMunicipalities";
import { resolverTerritorioEscola } from "../documentos/escolaTerritorio";

/**
 * Cabeçalho comum dos documentos académicos.
 *
 * Um só contrato de conteúdo para todos os geradores — React-PDF
 * (templates/pdf/CabecalhoDocumento), pdf-lib (lib/pdf/documentTemplate,
 * lib/documentos/nominalA4) e plano de aula (HTML/print) — para os
 * documentos não parecerem de sistemas diferentes: mesma identidade
 * institucional, mesma ordem de contexto, mesma tipografia e regra.
 * Par do rodapé comum (lib/pdf/rodapeDocumento): a natureza declarada
 * no cabeçalho é a mesma do rodapé.
 *
 * Regras de verdade:
 * - escola e logótipo só quando vêm dos metadados canónicos (nunca
 *   inventados; o fallback genérico "Escola" é omitido);
 * - província/município só dos códigos canónicos da escola
 *   (`escolas.provincia_codigo/municipio_codigo`, Lei 8/25) ou de
 *   nomes validados no catálogo; sem dado, a linha é omitida, nunca
 *   impressa como "Governo da Província de —";
 * - alinhamento institucional centrado em todos os geradores;
 * - contexto só com valores reais, sempre na mesma ordem canónica;
 * - conferência e acompanhamento nunca se apresentam como oficiais.
 */

/** Linhas de tutela institucional já usadas pelos documentos oficiais. */
export type TutelaDocumento = "ministerio" | "provincial" | null;

export type ContextoDocumentoItem = {
  rotulo: string;
  valor?: string | number | null;
};

export type CabecalhoDocumentoDados = {
  /** Nome da escola vindo dos metadados canónicos; omitido se ausente. */
  escola?: string | null;
  /** Logótipo/brasão canónico da escola; omitido se ausente. */
  logoUrl?: string | null;
  /** Província canónica da escola; validada no catálogo Lei 8/25. */
  provincia?: string | null;
  /** Município canónico; designação só com par válido e certificada. */
  municipio?: string | null;
  /** Códigos Lei 8/25 guardados na escola; têm precedência sobre nomes. */
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
  tutela?: TutelaDocumento;
  /** Título do documento, ex.: "Mini-Pauta", "Boletim Trimestral". */
  documento: string;
  subtitulo?: string | null;
  natureza: NaturezaDocumento;
  /** Contexto académico; ordenado aqui, valores ausentes omitidos. */
  contexto?: ContextoDocumentoItem[];
};

/** Ordem única do contexto em todos os documentos. */
export const ORDEM_CONTEXTO_DOCUMENTO = [
  "Ano lectivo",
  "Curso",
  "Classe",
  "Turma",
  "Turno",
  "Sala",
  "Disciplina",
  "Professor",
  "Trimestre",
  "Período",
  "Aluno",
  "Processo",
  "Matrículas",
  "Modo",
  "Excluídos",
] as const;

const limpo = (valor?: string | number | null) => {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).trim();
  return texto && texto !== "—" && texto !== "-" ? texto : null;
};

/** O fallback genérico dos builders antigos não é identidade. */
const escolaCanonica = (valor?: string | null) => {
  const texto = limpo(valor);
  return texto && texto.toLowerCase() !== "escola" ? texto : null;
};

export type CabecalhoDocumentoLinhas = {
  /** Ex.: ["República de Angola", "Ministério da Educação"]. */
  tutela: string[];
  escola: string | null;
  logoUrl: string | null;
  titulo: string;
  subtitulo: string | null;
  /** Mesmo rótulo de natureza do rodapé comum. */
  natureza: string;
  /** "Ano lectivo: 2026 • Turma: 10ª A • …" só com valores reais. */
  contexto: string | null;
  /** Identificação das páginas de continuação (cabeçalho compacto). */
  continuacao: string;
};

export function linhasCabecalhoDocumento(
  dados: CabecalhoDocumentoDados,
): CabecalhoDocumentoLinhas {
  const escola = escolaCanonica(dados.escola);
  const porCodigos = resolverTerritorioEscola(dados.provinciaCodigo, dados.municipioCodigo);
  const provincia = porCodigos.provincia ?? limpo(dados.provincia);
  const municipio = porCodigos.municipio ?? limpo(dados.municipio);
  // Tutela territorial só com geografia validada no catálogo Lei 8/25
  // (resolver único): província conhecida entra com a preposição
  // canónica; município só com par válido E designação certificada
  // (fail-closed enquanto não certificada). Geografia desconhecida ou
  // inválida omite a linha — nunca se inventa autoridade nem se
  // concatena "Governo da Província de <texto livre>".
  const rotuloProvincial = provincialLabel(provincia);
  const designacaoMunicipal =
    rotuloProvincial && provincia && municipio
      ? findMunicipality(provincia, municipio)?.proposedDesignation ?? null
      : null;
  // Formato institucional centrado: República, Ministério, Governo
  // Provincial e Administração Municipal (esta só com designação
  // registada) quando a geografia da escola está validada.
  // Modelo escolar de Benguela/Benguela confirmado pelo Complexo Escolar
  // Privado Zinga (pauta final 2025/2026) e nomenclatura municipal
  // documentada no Diário da República, II Série n.º 36, 15-03-2022,
  // despacho 213/22: https://www.irsea.gov.ao/wp-content/uploads/2022/05/Instrutivo-n%C2%BA-2-22-Revis%C3%B5es-Parciais-das-Tarifas-e-RAR.pdf#page=13
  // Só o par canónico confirmado pode adoptar estas linhas sectoriais.
  // Não altera o catálogo de Administração Municipal nem as outras tutelas.
  const tutelaEducacaoBenguela =
    porCodigos.provinciaCodigo === "AOBLA16" &&
    porCodigos.municipioCodigo === "AOBLA1601";

  const tutela =
    dados.tutela === "ministerio" && tutelaEducacaoBenguela
      ? [
          "República de Angola",
          "Ministério da Educação",
          "Governo da Província de Benguela",
          "Direcção Municipal da Educação de Benguela",
        ]
      : dados.tutela === "ministerio"
      ? [
          "República de Angola",
          "Ministério da Educação",
          rotuloProvincial ? `Governo Provincial ${rotuloProvincial}` : null,
          designacaoMunicipal,
        ].filter((linha): linha is string => Boolean(linha))
      : dados.tutela === "provincial"
        ? [
            "República de Angola",
            rotuloProvincial ? `Governo Provincial ${rotuloProvincial}` : null,
            designacaoMunicipal,
            "Gabinete Provincial da Educação",
          ].filter((linha): linha is string => Boolean(linha))
        : [];

  const vistos = new Set<string>();
  const itens = (dados.contexto ?? [])
    .map((item) => ({ rotulo: item.rotulo.trim(), valor: limpo(item.valor) }))
    .filter((item) => {
      if (!item.rotulo || !item.valor || vistos.has(item.rotulo)) return false;
      vistos.add(item.rotulo);
      return true;
    })
    .sort((a, b) => {
      const ordem = (rotulo: string) => {
        const indice = (ORDEM_CONTEXTO_DOCUMENTO as readonly string[]).indexOf(rotulo);
        return indice === -1 ? ORDEM_CONTEXTO_DOCUMENTO.length : indice;
      };
      return ordem(a.rotulo) - ordem(b.rotulo);
    });
  const contexto = itens.length
    ? itens.map((item) => `${item.rotulo}: ${item.valor}`).join(" • ")
    : null;

  return {
    tutela,
    escola,
    logoUrl: limpo(dados.logoUrl),
    titulo: dados.documento,
    subtitulo: limpo(dados.subtitulo),
    natureza: ROTULO_NATUREZA[dados.natureza],
    contexto,
    continuacao: [escola, dados.documento, contexto].filter(Boolean).join(" • "),
  };
}

/** Geometria única do cabeçalho (pt), igual em A4/A3, retrato/paisagem. */
export const CABECALHO_GEOMETRIA = {
  /** Distância do topo da página ao cabeçalho compacto fixo. */
  top: 18,
  /** Margem lateral do compacto, independente do padding do conteúdo. */
  lateral: 24,
  /** Altura do cabeçalho compacto de continuação (duas linhas + regra). */
  alturaCompacta: 30,
  /**
   * Padding superior que a página deve reservar quando monta o
   * compacto fixo, para o conteúdo das continuações nunca ficar
   * por baixo dele.
   */
  reservaTopo: 56,
  /** Caixa do logótipo no cabeçalho completo (proporção preservada). */
  logo: 42,
} as const;

/**
 * Local de emissão validado territorialmente: município só com par
 * província/município válido no catálogo, senão província conhecida,
 * senão null (omitir). Nunca a província/naturalidade do aluno nem
 * uma capital por omissão.
 */
export function localEmissaoValidado(
  provincia?: string | null,
  municipio?: string | null,
): string | null {
  const prov = limpo(provincia);
  const mun = limpo(municipio);
  if (prov && mun && findMunicipality(prov, mun)) return mun;
  if (prov && provincialLabel(prov)) return prov;
  return null;
}
