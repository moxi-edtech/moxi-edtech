import React from "react";
import { StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  RODAPE_GEOMETRIA,
  linhasRodapeDocumento,
  rotuloPagina,
  type RodapeDocumentoDados,
} from "@/lib/pdf/rodapeDocumento";

/**
 * Rodapé comum (React-PDF) de todos os documentos académicos.
 *
 * Fixo em todas as páginas, sempre na mesma posição e tipografia,
 * para os documentos parecerem da mesma família. O conteúdo vem do
 * contrato único em lib/pdf/rodapeDocumento (partilhado com os
 * geradores pdf-lib). A página que o monta deve reservar
 * RODAPE_GEOMETRIA.alturaReservada de padding inferior para o
 * conteúdo e as assinaturas nunca ficarem por baixo do rodapé.
 *
 * Cores: tokens KLASSE mapeados para PDF (verde da marca e ardósia),
 * os mesmos já usados no quadro de horários e no template
 * institucional pdf-lib — sem cores literais novas fora da família.
 */
const s = StyleSheet.create({
  rodape: {
    position: "absolute",
    bottom: RODAPE_GEOMETRIA.bottom,
    left: RODAPE_GEOMETRIA.lateral,
    right: RODAPE_GEOMETRIA.lateral,
    borderTopWidth: 0.5,
    borderTopColor: "#cbd5e1",
    paddingTop: 5,
    fontFamily: "Helvetica",
  },
  linha: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  identificacao: {
    fontSize: RODAPE_GEOMETRIA.fontSize,
    fontWeight: "bold",
    color: "#334155",
    flexShrink: 1,
    paddingRight: 12,
    height: 9,
    overflow: "hidden",
  },
  pagina: {
    fontSize: RODAPE_GEOMETRIA.fontSize,
    fontWeight: "bold",
    color: "#334155",
  },
  detalhe: {
    fontSize: RODAPE_GEOMETRIA.fontSize,
    color: "#64748b",
    flexShrink: 1,
    paddingRight: 12,
    marginTop: 2,
    height: 9,
    overflow: "hidden",
  },
  assinatura: {
    fontSize: RODAPE_GEOMETRIA.fontSize - 1,
    fontWeight: "bold",
    letterSpacing: 0.4,
    textTransform: "uppercase",
    color: "#1F6B3B",
    marginTop: 2,
    textAlign: "right",
  },
});

export function RodapeDocumento(dados: RodapeDocumentoDados) {
  const linhas = linhasRodapeDocumento(dados);
  return (
    <View fixed style={s.rodape}>
      <View style={s.linha}>
        <Text style={s.identificacao}>{linhas.identificacao}</Text>
        <Text
          style={s.pagina}
          render={({ pageNumber, totalPages }) => rotuloPagina(pageNumber, totalPages)}
        />
      </View>
      <View style={s.linha}>
        <Text style={s.detalhe}>{linhas.detalhe}</Text>
        <Text style={s.assinatura}>{linhas.assinatura}</Text>
      </View>
    </View>
  );
}
