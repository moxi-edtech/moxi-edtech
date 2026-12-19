import React from "react"
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer"
import type { PautaAnualPayload } from "@/lib/pedagogico/pauta-anual-types"
import { RodapeDocumento } from "../RodapeDocumento"
import { CabecalhoDocumento } from "../CabecalhoDocumento"

type Props = PautaAnualPayload

const ROWS_PER_PAGE = 18

const s = StyleSheet.create({
  page: {
    padding: 18,
    paddingBottom: 46,
    fontSize: 7,
    fontFamily: "Helvetica",
  },
  table: {
    width: "100%",
    borderWidth: 1,
    borderColor: "#1f2937",
    marginTop: 6,
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#1f2937",
    alignItems: "center",
  },
  cell: {
    borderRightWidth: 1,
    borderRightColor: "#1f2937",
    paddingVertical: 2,
    paddingHorizontal: 2,
    justifyContent: "center",
  },
  cellHeader: {
    fontWeight: "bold",
    textAlign: "center",
  },
  cellCenter: {
    textAlign: "center",
  },
  disciplinaHeader: {
    backgroundColor: "#f8fafc",
  },
  rotatedContainer: {
    width: "100%",
    height: 90,
    borderBottomWidth: 1,
    borderBottomColor: "#1f2937",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: 4,
  },
  rotatedText: {
    fontSize: 7,
    textTransform: "uppercase",
    transform: "rotate(-90deg)",
    width: 90,
    textAlign: "left",
  },
  gradesWrapper: {
    flexDirection: "row",
    width: "100%",
    height: 16,
  },
  gradeCell: {
    flex: 1,
    borderRightWidth: 1,
    borderRightColor: "#1f2937",
    justifyContent: "center",
    alignItems: "center",
  },
  fixedHeaderCell: {
    height: 106,
    justifyContent: "center",
  },
  footer: {
    marginTop: 10,
    fontSize: 7,
  },
  assinaturaRow: {
    marginTop: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },
  assinaturaBox: {
    flex: 1,
    borderTopWidth: 1,
    borderTopColor: "#1f2937",
    paddingTop: 4,
    textAlign: "center",
    fontSize: 7,
  },
})

const chunkRows = <T,>(rows: T[], size: number) => {
  const chunks: T[][] = []
  for (let i = 0; i < rows.length; i += size) {
    chunks.push(rows.slice(i, i + size))
  }
  return chunks
}

const toPercent = (value: number) => `${value.toFixed(2)}%`

export function PautaAnualV1({ metadata, disciplinas, alunos, qualitativa = false }: Props) {
  const fixedWidth = 6 + 28 + 5 + 4 + 10
  const disciplinaWidth = disciplinas.length > 0 ? (100 - fixedWidth) / disciplinas.length : 0
  const pages = alunos.length ? chunkRows(alunos, ROWS_PER_PAGE) : [[]]

  return (
    <Document>
      {pages.map((pageRows, pageIndex) => (
        <Page key={`page-${pageIndex}`} size="A3" orientation="landscape" style={s.page}>
          <CabecalhoDocumento
            variante={pageIndex === 0 ? "completo" : "compacto"}
            fixo={false}
            tutela="ministerio"
            provincia={metadata.provincia}
          municipio={metadata.municipio}
            provinciaCodigo={metadata.provinciaCodigo}
            municipioCodigo={metadata.municipioCodigo}
            escola={metadata.escola}
            documento="Pauta Final de Classificação"
            natureza="oficial"
            contexto={[
              { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
              { rotulo: "Curso", valor: metadata.curso },
              { rotulo: "Classe", valor: metadata.classe },
              { rotulo: "Turma", valor: metadata.turma },
              { rotulo: "Turno", valor: metadata.turno },
            ]}
          />

          <View style={s.table}>
            <View style={[s.row, s.disciplinaHeader]} wrap={false}>
              <View style={[s.cell, s.fixedHeaderCell, { width: toPercent(6) }]}> 
                <Text style={[s.cellHeader, s.cellCenter]}>Nº</Text>
              </View>
              <View style={[s.cell, s.fixedHeaderCell, { width: toPercent(28) }]}> 
                <Text style={[s.cellHeader, s.cellCenter]}>Nome Completo do Aluno</Text>
              </View>
              <View style={[s.cell, s.fixedHeaderCell, { width: toPercent(5) }]}> 
                <Text style={[s.cellHeader, s.cellCenter]}>Idade</Text>
              </View>
              <View style={[s.cell, s.fixedHeaderCell, { width: toPercent(4) }]}> 
                <Text style={[s.cellHeader, s.cellCenter]}>Sexo</Text>
              </View>
              {disciplinas.map((disciplina) => (
                <View key={disciplina.id} style={[s.cell, { width: toPercent(disciplinaWidth), paddingHorizontal: 0, paddingVertical: 0 }]}> 
                  <View style={s.rotatedContainer}>
                    <Text style={s.rotatedText}>{disciplina.nome}</Text>
                  </View>
                  <View style={s.gradesWrapper}>
                    {[
                      "MT1",
                      "MT2",
                      "MT3",
                      qualitativa ? "S / NS" : "MFD",
                    ].map((label) => (
                      <View
                        key={`${disciplina.id}-${label}`}
                        style={[
                          s.gradeCell,
                          { flex: 1 },
                          (label === "MFD" || label === "S / NS") ? { borderRightWidth: 0 } : {},
                        ]}
                      >
                        <Text style={[s.cellHeader, s.cellCenter]}>{label}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
              <View style={[s.cell, s.fixedHeaderCell, { width: toPercent(10), borderRightWidth: 0 }]}> 
                <Text style={[s.cellHeader, s.cellCenter]}>Resultado Final</Text>
              </View>
            </View>

            {pageRows.map((aluno) => (
              <View key={aluno.aluno_id} style={s.row} wrap={false}>
                <View style={[s.cell, { width: toPercent(6) }]}>
                  <Text style={[s.cellCenter]}>{String(aluno.numero).padStart(2, "0")}</Text>
                </View>
                <View style={[s.cell, { width: toPercent(28) }]}>
                  <Text>{aluno.nome}</Text>
                </View>
                <View style={[s.cell, { width: toPercent(5) }]}>
                  <Text style={[s.cellCenter]}>{aluno.idade}</Text>
                </View>
                <View style={[s.cell, { width: toPercent(4) }]}>
                  <Text style={[s.cellCenter]}>{aluno.sexo}</Text>
                </View>
                {disciplinas.map((disciplina) => {
                  const notas = aluno.disciplinas[disciplina.id]
                  const values = [notas?.mt1 ?? "-", notas?.mt2 ?? "-", notas?.mt3 ?? "-", notas?.mfd ?? "-"]
                  return (
                    <View key={`${aluno.aluno_id}-${disciplina.id}`} style={{ flexDirection: "row", width: toPercent(disciplinaWidth) }}>
                      {values.map((valor, idx) => (
                        <View
                          key={`${aluno.aluno_id}-${disciplina.id}-${idx}`}
                          style={[
                            s.cell,
                            { flex: 1 },
                            idx === values.length - 1 ? { borderRightWidth: 0 } : {},
                          ]}
                        >
                          <Text style={[s.cellCenter]}>{valor}</Text>
                        </View>
                      ))}
                    </View>
                  )
                })}
                <View style={[s.cell, { width: toPercent(10), borderRightWidth: 0 }]}> 
                  <Text style={[s.cellCenter]}>{aluno.resultado_final}</Text>
                </View>
              </View>
            ))}
          </View>

          {pageRows.length === 0 && <Text>Não existem alunos neste documento.</Text>}
          <View style={s.footer}>
            {alunos.some(aluno=>Object.values(aluno.disciplinas).some(nota=>nota.mt1==="NF")) && <Text>NF — Não frequenta</Text>}
            <Text>Local e Data: {metadata.local}, aos ____ de ____________ de 20__</Text>
            <View style={s.assinaturaRow}>
              <Text style={s.assinaturaBox}>O(A) Director(a) de Turma</Text>
              <Text style={s.assinaturaBox}>O(A) Sub-director(a) Pedagógico(a)</Text>
              <Text style={s.assinaturaBox}>O(A) Director(a) Geral</Text>
            </View>
          </View>
          <RodapeDocumento
            escola={metadata.escola}
            documento="Pauta Final de Classificação"
            natureza="oficial"
            emissao={metadata.emissao || null}
          />
        </Page>
      ))}
    </Document>
  )
}
