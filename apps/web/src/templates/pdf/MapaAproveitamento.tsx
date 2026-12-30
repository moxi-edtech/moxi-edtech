import React from "react";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { CabecalhoDocumento } from "@/templates/pdf/CabecalhoDocumento";
import { RodapeDocumento } from "@/templates/pdf/RodapeDocumento";
import { siglasUnicasMapa } from "@/lib/pdf/mapa-aproveitamento";

/**
 * Mapa de Aproveitamento (PDF, browser) — tabela legível em A3 paisagem,
 * como a pauta geral: uma linha por aluno, uma coluna por disciplina,
 * cabeçalho da tabela repetido em todas as páginas e legenda das siglas.
 *
 * Antes era texto corrido com «|» por aluno (nome, 14 disciplinas e média
 * na mesma frase), impossível de comparar entre alunos ou disciplinas.
 * Os dados e as estatísticas vêm prontos do leitor autorizado; este
 * template só apresenta — não calcula médias, negativas nem estados.
 */

export type MapaColuna = { id: string; key: string; sigla: string; nome: string };
export type MapaLinha = {
  matricula_id: string;
  numero_processo: string | null;
  nome_aluno: string;
  notas: Record<string, number | null>;
  estatisticas: { media_geral: number | null; qtd_negativas: number; status: string };
};

export type MapaAproveitamentoDados = {
  /** Natureza declarada pelo ponto de download; o mapa emitido é oficial. */
  natureza?: "oficial";
  escola?: string | null;
  logoUrl?: string | null;
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
  turma?: string | null;
  periodo?: string | null;
  colunas: MapaColuna[];
  linhas: MapaLinha[];
  emissao?: string;
};

const VERDE = "#1F6B3B";
const ARDOSIA_900 = "#0f172a";
const ARDOSIA_500 = "#64748b";
const LINHA = "#cbd5e1";
const ZEBRA = "#f1f5f9";
const VERMELHO = "#b91c1c";
const FUNDO_NEGATIVA = "#fef2f2";

/** Alunos por página: linha com nome em duas linhas continua a caber. */
export const MAPA_ALUNOS_POR_PAGINA = 22;
/** Páginas de continuação têm cabeçalho compacto: cabem mais alunos. */
export const MAPA_ALUNOS_PAGINA_CONTINUACAO = 26;

const s = StyleSheet.create({
  page: {
    padding: 30,
    paddingTop: 30,
    paddingBottom: 46,
    fontSize: 9,
    fontFamily: "Helvetica",
    color: ARDOSIA_900,
  },
  resumo: { flexDirection: "row", marginBottom: 8 },
  resumoItem: {
    borderWidth: 0.75,
    borderColor: LINHA,
    borderRadius: 4,
    paddingVertical: 3,
    paddingHorizontal: 8,
    marginRight: 6,
    fontSize: 8.5,
  },
  tabela: { borderTopWidth: 1, borderLeftWidth: 1, borderColor: LINHA },
  linha: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: LINHA,
    minHeight: 23,
    alignItems: "center",
  },
  cabecalhoTabela: { backgroundColor: VERDE, minHeight: 24 },
  celula: {
    borderRightWidth: 0.5,
    borderRightColor: LINHA,
    paddingVertical: 3,
    paddingHorizontal: 2,
    textAlign: "center",
    fontSize: 9,
  },
  celulaCabecalho: {
    color: "#ffffff",
    fontWeight: "bold",
    fontSize: 8,
    textTransform: "uppercase",
  },
  nome: { textAlign: "left", paddingHorizontal: 5, fontSize: 9 },
  processo: { color: ARDOSIA_500, fontSize: 8 },
  negativa: { color: VERMELHO, fontWeight: "bold", backgroundColor: FUNDO_NEGATIVA },
  media: { fontWeight: "bold" },
  situacao: { fontWeight: "bold", fontSize: 8 },
  legenda: { marginTop: 8, fontSize: 7.5, color: ARDOSIA_500, lineHeight: 1.5 },
  vazio: { fontSize: 10, color: ARDOSIA_500, marginTop: 12 },
});

const fmt = (n: number | null | undefined) =>
  typeof n === "number" && Number.isFinite(n) ? n.toFixed(1) : "—";

function corSituacao(status: string) {
  if (status === "Aprovado") return VERDE;
  if (status === "Recurso") return "#b45309";
  if (status === "Reprovado") return VERMELHO;
  return ARDOSIA_900;
}

export function MapaAproveitamentoPdf(dados: MapaAproveitamentoDados) {
  const { colunas, linhas } = dados;
  const paginas: MapaLinha[][] = [];
  let inicio = 0;
  while (inicio < linhas.length) {
    const tamanho = paginas.length === 0 ? MAPA_ALUNOS_POR_PAGINA : MAPA_ALUNOS_PAGINA_CONTINUACAO;
    paginas.push(linhas.slice(inicio, inicio + tamanho));
    inicio += tamanho;
  }
  if (!paginas.length) paginas.push([]);

  // Larguras fixas das colunas de identidade; as disciplinas dividem o resto.
  const larguraDisciplina = Math.max(34, Math.floor(600 / Math.max(1, colunas.length)));
  const larguras = {
    numero: 30,
    nome: 240,
    processo: 82,
    disciplina: larguraDisciplina,
    media: 54,
    negativas: 52,
    situacao: 88,
  };
  const siglas = siglasUnicasMapa(colunas);
  const legenda = colunas.map((c, i) => `${siglas[i]} — ${c.nome}`).join("  ·  ");
  const grupos = Array.from(new Set(linhas.map((l) => l.estatisticas.status)));

  return (
    <Document title="Mapa de Aproveitamento da Turma">
      {paginas.map((pagina, indicePagina) => (
        <Page key={indicePagina} size="A3" orientation="landscape" style={s.page}>
          {indicePagina === 0 ? (
            <CabecalhoDocumento
              tutela="ministerio"
              escola={dados.escola}
              logoUrl={dados.logoUrl}
              provinciaCodigo={dados.provinciaCodigo}
              municipioCodigo={dados.municipioCodigo}
              documento="Mapa de Aproveitamento da Turma"
              natureza="oficial"
              contexto={[
                { rotulo: "Turma", valor: dados.turma },
                { rotulo: "Período", valor: dados.periodo ?? "Todos" },
                { rotulo: "Matrículas", valor: linhas.length },
              ]}
            />
          ) : (
            <CabecalhoDocumento
              variante="compacto"
              fixo={false}
              tutela="ministerio"
              escola={dados.escola}
              provinciaCodigo={dados.provinciaCodigo}
              municipioCodigo={dados.municipioCodigo}
              documento="Mapa de Aproveitamento da Turma"
              natureza="oficial"
              contexto={[
                { rotulo: "Turma", valor: dados.turma },
                { rotulo: "Período", valor: dados.periodo ?? "Todos" },
              ]}
            />
          )}

          {indicePagina === 0 && grupos.length > 0 ? (
            <View style={s.resumo}>
              {grupos.map((g) => (
                <Text key={g} style={[s.resumoItem, { color: corSituacao(g) }]}>
                  {g}: {linhas.filter((l) => l.estatisticas.status === g).length}
                </Text>
              ))}
            </View>
          ) : null}

          {linhas.length === 0 ? (
            <Text style={s.vazio}>Sem matrículas no relatório.</Text>
          ) : (
            <View style={s.tabela}>
              <View style={[s.linha, s.cabecalhoTabela]}>
                <Text style={[s.celula, s.celulaCabecalho, { width: larguras.numero }]}>N.º</Text>
                <Text style={[s.celula, s.celulaCabecalho, s.nome, { width: larguras.nome }]}>Nome do aluno</Text>
                <Text style={[s.celula, s.celulaCabecalho, { width: larguras.processo }]}>Processo</Text>
                {colunas.map((c, i) => (
                  <Text key={c.key} style={[s.celula, s.celulaCabecalho, { width: larguras.disciplina }]}>
                    {siglas[i]}
                  </Text>
                ))}
                <Text style={[s.celula, s.celulaCabecalho, { width: larguras.media }]}>Média</Text>
                <Text style={[s.celula, s.celulaCabecalho, { width: larguras.negativas }]}>Neg.</Text>
                <Text style={[s.celula, s.celulaCabecalho, { width: larguras.situacao }]}>Situação</Text>
              </View>
              {pagina.map((l, i) => {
                const numero = paginas.slice(0, indicePagina).reduce((n, p) => n + p.length, 0) + i + 1;
                return (
                  <View
                    key={l.matricula_id}
                    style={[s.linha, i % 2 === 1 ? { backgroundColor: ZEBRA } : {}]}
                    wrap={false}
                  >
                    <Text style={[s.celula, { width: larguras.numero }]}>{numero}</Text>
                    <Text style={[s.celula, s.nome, { width: larguras.nome }]}>{l.nome_aluno}</Text>
                    <Text style={[s.celula, s.processo, { width: larguras.processo }]}>
                      {l.numero_processo || "—"}
                    </Text>
                    {colunas.map((c) => {
                      const nota = l.notas?.[c.key];
                      const negativa = typeof nota === "number" && nota < 10;
                      return (
                        <Text
                          key={c.key}
                          style={[
                            s.celula,
                            { width: larguras.disciplina },
                            negativa ? s.negativa : {},
                          ]}
                        >
                          {fmt(nota)}
                        </Text>
                      );
                    })}
                    <Text style={[s.celula, s.media, { width: larguras.media }]}>
                      {fmt(l.estatisticas.media_geral)}
                    </Text>
                    <Text
                      style={[
                        s.celula,
                        { width: larguras.negativas },
                        l.estatisticas.qtd_negativas > 0 ? s.negativa : {},
                      ]}
                    >
                      {l.estatisticas.qtd_negativas}
                    </Text>
                    <Text
                      style={[
                        s.celula,
                        s.situacao,
                        { width: larguras.situacao, color: corSituacao(l.estatisticas.status) },
                      ]}
                    >
                      {l.estatisticas.status}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {colunas.length > 0 ? <Text style={s.legenda}>Legenda: {legenda}</Text> : null}
          <RodapeDocumento
            escola={dados.escola}
            documento="Mapa de Aproveitamento da Turma"
            natureza="oficial"
            emissao={dados.emissao}
          />
        </Page>
      ))}
    </Document>
  );
}
