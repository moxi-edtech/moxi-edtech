import React from "react";
import { Image, StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  CABECALHO_GEOMETRIA,
  linhasCabecalhoDocumento,
  type CabecalhoDocumentoDados,
} from "@/lib/pdf/cabecalhoDocumento";

/**
 * Cabeçalho comum (React-PDF) de todos os documentos académicos.
 *
 * Par do RodapeDocumento: mesma identidade, mesma ordem de contexto,
 * mesma tipografia e regra em A4/A3, retrato ou paisagem — para os
 * documentos parecerem da mesma família. O conteúdo vem do contrato
 * único em lib/pdf/cabecalhoDocumento (partilhado com os geradores
 * pdf-lib).
 *
 * - `variante="completo"`: primeira página, em fluxo — tutela, escola
 *   e logótipo canónicos, título, natureza e contexto.
 * - `variante="compacto"`: páginas de continuação. Por omissão é fixo
 *   e só aparece da segunda página em diante (`fixo`), para nenhuma
 *   página ficar órfã de documento/turma/contexto; a página deve
 *   reservar CABECALHO_GEOMETRIA.reservaTopo de padding superior.
 *   Em documentos paginados por chunks (pautas geral/anual) monta-se
 *   em fluxo nas páginas seguintes com `fixo={false}`.
 *
 * Cores: tokens KLASSE mapeados para PDF (verde da marca e ardósia),
 * os mesmos do rodapé comum e do quadro de horários.
 */
const VERDE = "#1F6B3B";
const ARDOSIA_900 = "#0f172a";
const ARDOSIA_700 = "#334155";
const ARDOSIA_500 = "#64748b";
const LINHA = "#cbd5e1";
const AMBAR = "#b45309";

const s = StyleSheet.create({
  completo: {
    borderBottomWidth: 1.5,
    borderBottomColor: VERDE,
    paddingBottom: 8,
    marginBottom: 12,
    fontFamily: "Helvetica",
  },
  // Formato institucional angolano: identidade centrada, logótipo
  // centrado acima das linhas de tutela.
  linhaIdentidade: {
    alignItems: "center",
  },
  logo: {
    width: CABECALHO_GEOMETRIA.logo,
    height: CABECALHO_GEOMETRIA.logo,
    objectFit: "contain",
    marginBottom: 4,
  },
  identidade: {
    alignItems: "center",
  },
  tutela: {
    fontSize: 7.5,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: ARDOSIA_500,
    marginBottom: 1,
    textAlign: "center",
  },
  escola: {
    fontSize: 13,
    fontWeight: "bold",
    textTransform: "uppercase",
    color: ARDOSIA_900,
    textAlign: "center",
  },
  natureza: {
    fontSize: 7,
    fontWeight: "bold",
    letterSpacing: 0.4,
    textTransform: "uppercase",
    textAlign: "center",
    marginTop: 4,
  },
  titulo: {
    fontSize: 15,
    fontWeight: "bold",
    textTransform: "uppercase",
    color: ARDOSIA_900,
    marginTop: 8,
    textAlign: "center",
  },
  subtitulo: {
    fontSize: 9,
    color: ARDOSIA_700,
    marginTop: 2,
    textAlign: "center",
  },
  contexto: {
    fontSize: 8.5,
    color: ARDOSIA_700,
    marginTop: 4,
    textAlign: "center",
  },
  compactoFixo: {
    position: "absolute",
    top: CABECALHO_GEOMETRIA.top,
    left: CABECALHO_GEOMETRIA.lateral,
    right: CABECALHO_GEOMETRIA.lateral,
    fontFamily: "Helvetica",
  },
  compactoFluxo: {
    marginBottom: 10,
    fontFamily: "Helvetica",
  },
  compactoCaixa: {
    borderBottomWidth: 1,
    borderBottomColor: LINHA,
    paddingBottom: 5,
  },
  compactoLinha: {
    alignItems: "center",
  },
  continuacao: {
    fontSize: 7.5,
    fontWeight: "bold",
    color: ARDOSIA_700,
    textAlign: "center",
    height: 10,
    overflow: "hidden",
  },
  contextoCompacto: {
    fontSize: 7.5,
    color: ARDOSIA_500,
    marginTop: 2,
    textAlign: "center",
    height: 10,
    overflow: "hidden",
  },
});

type Props = CabecalhoDocumentoDados & {
  variante?: "completo" | "compacto";
  /** Compacto fixo só da 2ª página em diante (omissão). */
  fixo?: boolean;
  /** Família tipográfica do documento (certificado mantém Times). */
  fonte?: "Helvetica" | "Times-Roman";
};

export function CabecalhoDocumento({
  variante = "completo",
  fixo = true,
  fonte,
  ...dados
}: Props) {
  const linhas = linhasCabecalhoDocumento(dados);
  const corNatureza = dados.natureza === "oficial" ? VERDE : AMBAR;
  const fonteStyle = { fontFamily: fonte ?? "Helvetica" };

  if (variante === "compacto") {
    const caixa = (
      <View style={s.compactoCaixa}>
        <View style={s.compactoLinha}>
          <Text style={s.continuacao}>
            {[linhas.escola, linhas.titulo].filter(Boolean).join(" • ")} (continuação)
          </Text>
          <Text style={[s.natureza, { color: corNatureza }]}>{linhas.natureza}</Text>
        </View>
        {linhas.contexto ? <Text style={s.contextoCompacto}>{linhas.contexto}</Text> : null}
      </View>
    );
    if (!fixo) return <View style={[s.compactoFluxo, fonteStyle]}>{caixa}</View>;
    return (
      <View
        fixed
        style={[s.compactoFixo, fonteStyle]}
        render={({ pageNumber }: { pageNumber: number }) =>
          pageNumber > 1 ? caixa : null
        }
      />
    );
  }

  return (
    <View style={[s.completo, fonteStyle]}>
      <View style={s.linhaIdentidade}>
        {linhas.logoUrl ? <Image src={linhas.logoUrl} style={s.logo} /> : null}
        <View style={s.identidade}>
          {linhas.tutela.map((linha) => (
            <Text key={linha} style={s.tutela}>
              {linha}
            </Text>
          ))}
          {linhas.escola ? <Text style={s.escola}>{linhas.escola}</Text> : null}
        </View>
      </View>
      <Text style={s.titulo}>{linhas.titulo}</Text>
      {linhas.subtitulo ? <Text style={s.subtitulo}>{linhas.subtitulo}</Text> : null}
      {linhas.contexto ? <Text style={s.contexto}>{linhas.contexto}</Text> : null}
      <Text style={[s.natureza, { color: corNatureza }]}>{linhas.natureza}</Text>
    </View>
  );
}
