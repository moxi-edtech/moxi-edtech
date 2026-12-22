import React from 'react'
import { Page, Text, View, Document, Image } from '@react-pdf/renderer'
import { medStyles as s } from './styles'
import { RodapeDocumento } from '../RodapeDocumento'
import { CabecalhoDocumento } from '../CabecalhoDocumento'

interface NotaTrimestre {
  componentes?: Record<string, number | null>
  mac: number | null
  npp?: number | null
  npt: number | null
  mt: number | null
}

interface AlunoPauta {
  id: string
  numero: number
  nome: string
  genero: 'M' | 'F'
  trim1: NotaTrimestre
  trim2: NotaTrimestre
  trim3: NotaTrimestre
  mfd: number | null
  obs: string
}

interface MiniPautaProps {
  metadata: {
    provincia: string
    provinciaCodigo?: string | null
    municipioCodigo?: string | null
    municipio?: string
    escola: string
    anoLectivo: string
    turma: string
    disciplina: string
    professor: string
    diretor: string
    emissao: string
    hash: string
    brasaoUrl?: string
    qrCodeDataUrl?: string
    trimestresAtivos?: Array<1 | 2 | 3>
    mostrarTrimestresInativos?: boolean
    conferencia?: boolean
    componentesPorTrimestre?: Partial<Record<1 | 2 | 3, string[]>>
    notaCorte?: number | null
  }
  alunos: AlunoPauta[]
}

const formatNota = (valor: number | null) => {
  if (valor === null || Number.isNaN(valor)) return '-'
  return valor % 1 === 0 ? String(valor) : valor.toFixed(1)
}

type PdfStyle = (typeof s)[keyof typeof s]

const getNotaStyle = (valor: number | null, isBold = false, corte: number | null = null): PdfStyle[] => {
  const styles: PdfStyle[] = []
  if (isBold) styles.push(s.bold)
  if (typeof valor === 'number' && corte !== null && valor < corte) styles.push(s.redText)
  return styles
}

const mapTrimestre = (aluno: AlunoPauta, trimestre: 1 | 2 | 3) => {
  if (trimestre === 1) return aluno.trim1
  if (trimestre === 2) return aluno.trim2
  return aluno.trim3
}

/** Paginação explícita: completo na 1ª página, compacto nas restantes. */
const paginarAlunos = <T,>(alunos: T[]): T[][] => {
  if (!alunos.length) return [[]]
  const paginas: T[][] = [alunos.slice(0, 18)]
  for (let i = 18; i < alunos.length; i += 21) paginas.push(alunos.slice(i, i + 21))
  return paginas
}

export const MiniPautaV2: React.FC<MiniPautaProps> = ({ metadata, alunos }) => {
  const allTrimestres: Array<1 | 2 | 3> = [1, 2, 3]
  const ativos = metadata.trimestresAtivos?.length ? metadata.trimestresAtivos : allTrimestres
  const visiveis = metadata.mostrarTrimestresInativos ? allTrimestres : ativos

  const componentes = (t: 1 | 2 | 3) => [...(metadata.componentesPorTrimestre?.[t] ?? ["MAC", "NPT"]).filter(c => c !== "MT"), "MT"]
  const largura = `${60 / visiveis.length}%`
  const paginas = paginarAlunos(alunos)
  return (
    <Document title={`Mini-Pauta - ${metadata.turma} - ${metadata.disciplina}`}>
      {paginas.map((chunk, pageIndex) => (
      <Page key={`page-${pageIndex}`} size="A4" orientation="landscape" style={[s.page, { paddingTop: 56, paddingBottom: 46 }]}>
        <Text style={s.watermark}>{metadata.conferencia ? "NÃO OFICIAL" : "DOCUMENTO OFICIAL"}</Text>
        {pageIndex === 0 ? (
        <>

        <CabecalhoDocumento
          tutela="ministerio"
          provincia={metadata.provincia}
          municipio={metadata.municipio}
            provinciaCodigo={metadata.provinciaCodigo}
            municipioCodigo={metadata.municipioCodigo}
          escola={metadata.escola}
          logoUrl={metadata.brasaoUrl}
          documento={metadata.conferencia ? "Mini-Pauta de Conferência" : "Mini-Pauta"}
          natureza={metadata.conferencia ? "conferencia" : "oficial"}
          contexto={[
            { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
            { rotulo: "Turma", valor: metadata.turma },
            { rotulo: "Disciplina", valor: metadata.disciplina },
            { rotulo: "Professor", valor: metadata.professor },
          ]}
        />
        </>
        ) : (
        <CabecalhoDocumento
          variante="compacto"
          escola={metadata.escola}
          documento={metadata.conferencia ? "Mini-Pauta de Conferência" : "Mini-Pauta"}
          natureza={metadata.conferencia ? "conferencia" : "oficial"}
          contexto={[
            { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
            { rotulo: "Turma", valor: metadata.turma },
            { rotulo: "Disciplina", valor: metadata.disciplina },
          ]}
        />
        )}

        <View style={s.table}>
          <View style={[s.row, s.headerRow, { height: 25 }]}>
            <Text style={[s.cell, { width: '5%' }]}>Nº</Text>
            <Text style={[s.cell, s.cellLeft, { width: '25%' }]}>Nome Completo</Text>

            {visiveis.map((trimestre) => (
              <Text key={`trim-head-${trimestre}`} style={[s.cell, { width: largura }]}>
                {trimestre}º Trimestre
              </Text>
            ))}

            <Text style={[s.cell, { width: '10%' }]}>Final</Text>
          </View>

          <View style={[s.row, s.headerRow, { height: 15, backgroundColor: '#f3f4f6' }]}>
            <Text style={[s.cell, { width: '30%', borderRightWidth: 1 }]}></Text>

            {visiveis.map((trimestre) => (
              <View key={`trim-sub-${trimestre}`} style={{ width: largura, flexDirection: 'row' }}>
                {componentes(trimestre).map(c => <Text key={c} style={[s.cell, { width: `${100 / componentes(trimestre).length}%`, fontSize: 7 }]}>{c}</Text>)}
              </View>
            ))}

            <Text style={[s.cell, { width: '10%', fontSize: 7 }]}>MFD</Text>
          </View>

          {chunk.map((aluno, idx) => (
            <View key={aluno.id} style={[s.row, { backgroundColor: idx % 2 === 0 ? '#fff' : '#f9fafb' }]}>
              <Text style={[s.cell, { width: '5%' }]}>{aluno.numero}</Text>
              <Text style={[s.cell, s.cellLeft, { width: '25%' }]}>{aluno.nome}</Text>

              {visiveis.map((trimestre) => {
                const notas = mapTrimestre(aluno, trimestre)
                const ativo = ativos.includes(trimestre)
                const valueOrDash = (valor: number | null) => (ativo ? formatNota(valor) : '-')
                const styleOrMuted = (valor: number | null, bold = false) =>
                  ativo ? getNotaStyle(valor, bold, metadata.notaCorte ?? null) : []

                return (
                  <View key={`${aluno.id}-trim-${trimestre}`} style={{ width: largura, flexDirection: 'row' }}>
                    {componentes(trimestre).map(c => {
                      const valor = c === "MT" ? notas.mt : notas.componentes ? notas.componentes[c] ?? null : c === "MAC" ? notas.mac : c === "NPP" ? notas.npp ?? null : c === "NPT" ? notas.npt : null
                      return <Text key={c} style={[s.cell, { width: `${100 / componentes(trimestre).length}%` }, ...styleOrMuted(valor, c === "MT")]}>{valueOrDash(valor)}</Text>
                    })}
                  </View>
                )
              })}

              <Text style={[s.cell, s.bold, { width: '10%', fontSize: 10 }]}> {formatNota(aluno.mfd)}</Text>
            </View>
          ))}
        </View>

        {pageIndex === paginas.length - 1 ? (
        <View style={{ marginTop: 30, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <View style={{ flexDirection: 'row', gap: 40 }}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ borderBottomWidth: 1, width: 120, marginBottom: 4 }} />
              <Text>O Professor</Text>
            </View>
            <View style={{ alignItems: 'center' }}>
              <View style={{ borderBottomWidth: 1, width: 120, marginBottom: 4 }} />
              <Text>O Director Pedagógico</Text>
              <Text style={[s.bold, { fontSize: 8 }]}>{metadata.diretor}</Text>
            </View>
          </View>

          <View style={{ alignItems: 'center' }}>
            {!metadata.conferencia && metadata.qrCodeDataUrl ? (
              <>
                <Image src={metadata.qrCodeDataUrl} style={{ width: 40, height: 40, marginBottom: 2 }} />
                <Text style={{ fontSize: 6 }}>Validar autenticidade</Text>
              </>
            ) : null}
          </View>
        </View>
        ) : null}

        <RodapeDocumento
          escola={metadata.escola}
          documento={metadata.conferencia ? "Mini-Pauta de Conferência" : "Mini-Pauta"}
          natureza={metadata.conferencia ? "conferencia" : "oficial"}
          emissao={metadata.emissao}
          referencia={metadata.hash || null}
        />
      </Page>
      ))}
    </Document>
  )
}
