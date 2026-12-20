import React from "react"
import { Document, Page, StyleSheet, Text, View, Image } from '@react-pdf/renderer'
import { RodapeDocumento } from '../RodapeDocumento'
import { CabecalhoDocumento } from '../CabecalhoDocumento'

export type BoletimDisciplina = {
  nome: string
  conta_para_media_med: boolean
  t1?: number | null
  t2?: number | null
  t3?: number | null
}

export type BoletimSnapshot = {
  aluno_nome: string
  escola_nome?: string | null
  escola_provincia_codigo?: string | null
  escola_municipio_codigo?: string | null
  curso_nome?: string | null
  classe_nome?: string | null
  resultado?: string | null
  turma_nome?: string | null
  ano_letivo?: number | string | null
  media_final?: number | null
  media_extenso?: string | null
  hash_validacao?: string | null
  qrCodeDataUrl?: string | null
  disciplinas: BoletimDisciplina[]
}

const s = StyleSheet.create({
  page: { padding: 24, paddingBottom: 46, fontSize: 10, fontFamily: 'Helvetica' },
  row: { marginBottom: 4 },
  tableHeader: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#d1d5db', marginTop: 8, paddingBottom: 4 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#f1f5f9', paddingVertical: 4 },
})

/** Cada boletim pagina as suas disciplinas: completo na 1ª página do
 * aluno, compacto nas continuações do mesmo aluno — nunca no boletim
 * seguinte do lote. */
const paginarDisciplinas = (disciplinas: BoletimDisciplina[]): BoletimDisciplina[][] => {
  if (!disciplinas.length) return [[]]
  const paginas: BoletimDisciplina[][] = [disciplinas.slice(0, 20)]
  for (let i = 20; i < disciplinas.length; i += 28) paginas.push(disciplinas.slice(i, i + 28))
  return paginas
}

export function BoletimBatchV1({ snapshots }: { snapshots: BoletimSnapshot[] }) {
  return (
    <Document>
      {snapshots.flatMap((item, idx) => {
        const paginas = paginarDisciplinas(item.disciplinas)
        return paginas.map((chunk, pageIndex) => (
        <Page key={`${item.aluno_nome}-${idx}-${pageIndex}`} size="A4" style={s.page}>
          {pageIndex === 0 ? (
          <CabecalhoDocumento
            tutela="ministerio"
            provinciaCodigo={item.escola_provincia_codigo}
            municipioCodigo={item.escola_municipio_codigo}
            escola={item.escola_nome}
            documento="Boletim Trimestral"
            natureza="oficial"
            contexto={[
              { rotulo: "Ano lectivo", valor: item.ano_letivo },
              { rotulo: "Curso", valor: item.curso_nome },
              { rotulo: "Classe", valor: item.classe_nome },
              { rotulo: "Turma", valor: item.turma_nome },
              { rotulo: "Aluno", valor: item.aluno_nome },
            ]}
          />
          ) : (
          <CabecalhoDocumento
            variante="compacto"
            fixo={false}
            escola={item.escola_nome}
            documento="Boletim Trimestral"
            natureza="oficial"
            contexto={[
              { rotulo: "Turma", valor: item.turma_nome },
              { rotulo: "Aluno", valor: item.aluno_nome },
            ]}
          />
          )}
          {pageIndex === 0 && item.resultado ? <View style={s.row}><Text>Resultado: {item.resultado}</Text></View> : null}
          {pageIndex === 0 ? <View style={s.row}><Text>Média final: {item.media_final ?? '—'} ({item.media_extenso ?? '—'})</Text></View> : null}

          <View style={s.tableHeader}>
            <Text style={{ width: '52%' }}>Disciplina</Text>
            <Text style={{ width: '12%' }}>T1</Text>
            <Text style={{ width: '12%' }}>T2</Text>
            <Text style={{ width: '12%' }}>T3</Text>
            <Text style={{ width: '12%' }}>Conta p/ média</Text>
          </View>

          {chunk.map((d, i) => (
            <View key={`${d.nome}-${i}`} style={s.tableRow}>
              <Text style={{ width: '52%' }}>{d.nome}</Text>
              <Text style={{ width: '12%' }}>{d.t1 ?? '—'}</Text>
              <Text style={{ width: '12%' }}>{d.t2 ?? '—'}</Text>
              <Text style={{ width: '12%' }}>{d.t3 ?? '—'}</Text>
              <Text style={{ width: '12%' }}>{d.conta_para_media_med ? 'Sim' : 'Não'}</Text>
            </View>
          ))}

          {pageIndex === paginas.length - 1 ? (
          <View style={{ marginTop: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text>Hash validação: {item.hash_validacao ?? '—'}</Text>
            {item.qrCodeDataUrl ? <Image src={item.qrCodeDataUrl} style={{ width: 76, height: 76 }} /> : <Text>QR indisponível</Text>}
          </View>
          ) : null}
          <RodapeDocumento
            escola={item.escola_nome}
            documento="Boletim Trimestral"
            natureza="oficial"
            referencia={item.hash_validacao || null}
          />
        </Page>
        ))
      })}
    </Document>
  )
}
