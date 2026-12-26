import React from "react";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { CabecalhoDocumento } from "@/templates/pdf/CabecalhoDocumento";
import { RodapeDocumento } from "@/templates/pdf/RodapeDocumento";
import type { LinhaMapaEstatistico, ParMF } from "@/lib/pdf/mapa-estatistico";

/**
 * Mapa Estatístico de Aproveitamento (PDF, browser) — modelo da escola
 * «Estatística Compilada»: área > classe > turma, pares MF/F de
 * Matriculados, Avaliados, Positivas, Negativas, Desistidos, Anulados,
 * Transferidos, Aproveitamento % e Rendimento %, com TOTAL por classe
 * e TOTAL DA ÁREA. Agregação em lib/pdf/mapa-estatistico; aqui só
 * apresentação, cabeçalho/rodapé comuns e natureza oficial.
 */

export type MapaEstatisticoDados = {
  natureza?: "oficial";
  escola?: string | null;
  logoUrl?: string | null;
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
  periodo?: string | null;
  anoLectivo?: string | null;
  linhas: LinhaMapaEstatistico[];
  emissao?: string;
};

const VERDE = "#1F6B3B";
const VERDE_ESCURO = "#14532d";
const ARDOSIA_900 = "#0f172a";
const ARDOSIA_500 = "#64748b";
const LINHA = "#cbd5e1";
const FUNDO_TOTAL = "#e7f0ea";
const FUNDO_AREA = "#cfe3d6";

const COLUNAS: Array<{ rotulo: string; campo: keyof LinhaMapaEstatistico; percentagem?: boolean }> = [
  { rotulo: "Matriculados", campo: "matriculados" },
  { rotulo: "Avaliados", campo: "avaliados" },
  { rotulo: "Positivas", campo: "positivas" },
  { rotulo: "Negativas", campo: "negativas" },
  { rotulo: "Desistidos", campo: "desistidos" },
  { rotulo: "Anulados", campo: "anulados" },
  { rotulo: "Transferidos", campo: "transferidos" },
  { rotulo: "Aproveitamento", campo: "aproveitamento", percentagem: true },
  { rotulo: "Rendimento", campo: "rendimento", percentagem: true },
];

const LARGURAS = { area: 150, classe: 62, turma: 92, par: 46 };
export const MAPA_ESTATISTICO_LINHAS_POR_PAGINA = 26;

const s = StyleSheet.create({
  page: { padding: 30, paddingBottom: 46, fontSize: 9, fontFamily: "Helvetica", color: ARDOSIA_900 },
  subdireccao: {
    textAlign: "center",
    fontSize: 9,
    fontWeight: "bold",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: ARDOSIA_500,
    marginBottom: 8,
  },
  tabela: { borderTopWidth: 1, borderLeftWidth: 1, borderColor: LINHA },
  linha: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: LINHA,
    minHeight: 22,
    alignItems: "center",
  },
  cabecalho: { backgroundColor: VERDE, minHeight: 26 },
  subCabecalho: { backgroundColor: VERDE_ESCURO, minHeight: 18 },
  celula: {
    borderRightWidth: 0.5,
    borderRightColor: LINHA,
    paddingVertical: 3,
    paddingHorizontal: 2,
    textAlign: "center",
    fontSize: 9,
  },
  celulaCabecalho: { color: "#ffffff", fontWeight: "bold", fontSize: 8, textTransform: "uppercase" },
  esquerda: { textAlign: "left", paddingHorizontal: 5 },
  total: { backgroundColor: FUNDO_TOTAL, fontWeight: "bold" },
  totalArea: { backgroundColor: FUNDO_AREA, fontWeight: "bold" },
  nota: { marginTop: 8, fontSize: 7.5, color: ARDOSIA_500, lineHeight: 1.5 },
  vazio: { fontSize: 10, color: ARDOSIA_500, marginTop: 12 },
});

const fmt = (valor: number | null, percentagem?: boolean) => {
  if (valor === null || !Number.isFinite(valor)) return "—";
  const texto = Number.isInteger(valor) ? String(valor) : valor.toFixed(1).replace(".", ",");
  return percentagem ? `${texto}%` : texto;
};

export function MapaEstatisticoPdf(dados: MapaEstatisticoDados) {
  const paginas: LinhaMapaEstatistico[][] = [];
  for (let i = 0; i < dados.linhas.length; i += MAPA_ESTATISTICO_LINHAS_POR_PAGINA) {
    paginas.push(dados.linhas.slice(i, i + MAPA_ESTATISTICO_LINHAS_POR_PAGINA));
  }
  if (!paginas.length) paginas.push([]);
  const tituloPeriodo = dados.periodo ? ` — ${dados.periodo}` : "";
  const tituloAno = dados.anoLectivo ? ` / ${dados.anoLectivo}` : "";

  return (
    <Document title="Mapa Estatístico de Aproveitamento">
      {paginas.map((pagina, indicePagina) => (
        <Page key={indicePagina} size="A3" orientation="landscape" style={s.page}>
          {indicePagina === 0 ? (
            <CabecalhoDocumento
              tutela="ministerio"
              escola={dados.escola}
              logoUrl={dados.logoUrl}
              provinciaCodigo={dados.provinciaCodigo}
              municipioCodigo={dados.municipioCodigo}
              documento={`Mapa Estatístico de Aproveitamento${tituloPeriodo}${tituloAno}`}
              natureza="oficial"
              contexto={[{ rotulo: "Período", valor: dados.periodo ?? "Todos" }]}
            />
          ) : (
            <CabecalhoDocumento
              variante="compacto"
              fixo={false}
              tutela="ministerio"
              escola={dados.escola}
              provinciaCodigo={dados.provinciaCodigo}
              municipioCodigo={dados.municipioCodigo}
              documento="Mapa Estatístico de Aproveitamento"
              natureza="oficial"
              contexto={[{ rotulo: "Período", valor: dados.periodo ?? "Todos" }]}
            />
          )}
          {indicePagina === 0 ? <Text style={s.subdireccao}>Subdirecção Pedagógica</Text> : null}

          {dados.linhas.length === 0 ? (
            <Text style={s.vazio}>Sem turmas no relatório.</Text>
          ) : (
            <View style={s.tabela}>
              <View style={[s.linha, s.cabecalho]}>
                <Text style={[s.celula, s.celulaCabecalho, s.esquerda, { width: LARGURAS.area }]}>Área</Text>
                <Text style={[s.celula, s.celulaCabecalho, { width: LARGURAS.classe }]}>Classe</Text>
                <Text style={[s.celula, s.celulaCabecalho, s.esquerda, { width: LARGURAS.turma }]}>Turma</Text>
                {COLUNAS.map((c) => (
                  <Text key={c.campo} style={[s.celula, s.celulaCabecalho, { width: LARGURAS.par * 2 }]}>
                    {c.rotulo}
                  </Text>
                ))}
              </View>
              <View style={[s.linha, s.subCabecalho]}>
                <Text style={[s.celula, s.celulaCabecalho, { width: LARGURAS.area }]}> </Text>
                <Text style={[s.celula, s.celulaCabecalho, { width: LARGURAS.classe }]}> </Text>
                <Text style={[s.celula, s.celulaCabecalho, { width: LARGURAS.turma }]}> </Text>
                {COLUNAS.map((c) => (
                  <React.Fragment key={c.campo}>
                    <Text style={[s.celula, s.celulaCabecalho, { width: LARGURAS.par }]}>MF</Text>
                    <Text style={[s.celula, s.celulaCabecalho, { width: LARGURAS.par }]}>F</Text>
                  </React.Fragment>
                ))}
              </View>
              {pagina.map((l, i) => {
                const global = indicePagina * MAPA_ESTATISTICO_LINHAS_POR_PAGINA + i;
                const anterior = dados.linhas[global - 1];
                const estiloTotal =
                  l.tipo === "total-area" || l.tipo === "total-geral"
                    ? s.totalArea
                    : l.tipo === "total-classe"
                      ? s.total
                      : {};
                return (
                  <View key={`${l.area}-${l.classe}-${l.turma}-${global}`} style={[s.linha, estiloTotal]} wrap={false}>
                    <Text style={[s.celula, s.esquerda, { width: LARGURAS.area }]}>
                      {l.tipo === "total-geral" ? "" : !anterior || anterior.area !== l.area ? l.area : ""}
                    </Text>
                    <Text style={[s.celula, { width: LARGURAS.classe }]}>
                      {l.tipo === "turma" && anterior?.classe === l.classe && anterior?.area === l.area
                        ? ""
                        : l.classe}
                    </Text>
                    <Text style={[s.celula, s.esquerda, { width: LARGURAS.turma }]}>{l.turma}</Text>
                    {COLUNAS.map((c) => {
                      const valor = l[c.campo] as ParMF;
                      return (
                        <React.Fragment key={c.campo}>
                          <Text style={[s.celula, { width: LARGURAS.par }]}>{fmt(valor.mf, c.percentagem)}</Text>
                          <Text style={[s.celula, { width: LARGURAS.par }]}>{fmt(valor.f, c.percentagem)}</Text>
                        </React.Fragment>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          )}
          <Text style={s.nota}>
            MF — total · F — feminino. Positivas/Negativas: média entre disciplinas das contagens de
            notas ≥ 10 / &lt; 10. Avaliados = Positivas + Negativas. Desistidos = Matriculados −
            (Avaliados + Anulados + Transferidos). Aproveitamento = Positivas/Avaliados ·
            Rendimento = Positivas/Matriculados.
          </Text>
          <RodapeDocumento
            escola={dados.escola}
            documento="Mapa Estatístico de Aproveitamento"
            natureza="oficial"
            emissao={dados.emissao}
          />
        </Page>
      ))}
    </Document>
  );
}
