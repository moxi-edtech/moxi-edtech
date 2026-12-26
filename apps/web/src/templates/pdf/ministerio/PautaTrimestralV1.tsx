import React from 'react'
import { Page, Text, View, Document, Image } from '@react-pdf/renderer'
import { medStyles as s } from './styles'
import { RodapeDocumento } from '../RodapeDocumento'
import { CabecalhoDocumento } from '../CabecalhoDocumento'

type NotaTrimestre = {
  componentes?: Record<string, number | null>
  npp?: number | null
  mac: number | null
  npt: number | null
  mt: number | null
}

type AlunoPauta = {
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

type PautaTrimestralProps = {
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
    conferencia?: boolean
    componentesPorTrimestre?: Partial<Record<1 | 2 | 3, string[]>>
    notaCorte?: number | null
  }
  alunos: AlunoPauta[]
  trimestre: 1 | 2 | 3
}

const formatNota = (valor: number | null) => {
  if (valor === null || Number.isNaN(valor)) return '-'
  return valor % 1 === 0 ? String(valor) : valor.toFixed(1)
}

type PdfStyle = (typeof s)[keyof typeof s]

const getNotaStyle = (valor: number | null, isBold = false, notaCorte = 10): PdfStyle[] => {
  const styles: PdfStyle[] = []
  if (isBold) styles.push(s.bold)
  if (typeof valor === 'number' && valor < notaCorte) styles.push(s.redText)
  return styles
}

const getNotas = (aluno: AlunoPauta, trimestre: 1 | 2 | 3) => {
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

export const PautaTrimestralV1: React.FC<PautaTrimestralProps> = ({ metadata, alunos, trimestre }) => {
  const paginas = paginarAlunos(alunos)
  const columns = [...(metadata.componentesPorTrimestre?.[trimestre] ?? ['MAC', 'NPT']).filter(code => code !== 'MT'), 'MT']
  const gradeWidth = `${45 / columns.length}%`
  const notaCorte = metadata.notaCorte ?? 10
  return (
  <Document title={`Mini-Pauta Trimestral - ${metadata.turma} - ${metadata.disciplina}`}>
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
        documento={metadata.conferencia ? "Mini-Pauta Trimestral de Conferência" : "Mini-Pauta Trimestral"}
        natureza={metadata.conferencia ? "conferencia" : "oficial"}
        contexto={[
          { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
          { rotulo: "Turma", valor: metadata.turma },
          { rotulo: "Disciplina", valor: metadata.disciplina },
          { rotulo: "Professor", valor: metadata.professor },
          { rotulo: "Trimestre", valor: `${trimestre}º` },
        ]}
      />
      </>
      ) : (
      <CabecalhoDocumento
        variante="compacto"
        escola={metadata.escola}
        documento={metadata.conferencia ? "Mini-Pauta Trimestral de Conferência" : "Mini-Pauta Trimestral"}
        natureza={metadata.conferencia ? "conferencia" : "oficial"}
        contexto={[
          { rotulo: "Ano lectivo", valor: metadata.anoLectivo },
          { rotulo: "Turma", valor: metadata.turma },
          { rotulo: "Disciplina", valor: metadata.disciplina },
          { rotulo: "Trimestre", valor: `${trimestre}º` },
        ]}
      />
      )}

      <View style={s.table}>
        <View style={[s.row, s.headerRow, { height: 25 }]}>
          <Text style={[s.cell, { width: '6%' }]}>Nº</Text>
          <Text style={[s.cell, s.cellLeft, { width: '34%' }]}>Nome Completo</Text>
          {columns.map(code => <Text key={code} style={[s.cell, { width: gradeWidth }]}>{code}</Text>)}
          <Text style={[s.cell, { width: '15%' }]}>OBS</Text>
        </View>

        {chunk.map((aluno, idx) => {
          const notas = getNotas(aluno, trimestre)
          return (
            <View key={aluno.id} style={[s.row, { backgroundColor: idx % 2 === 0 ? '#fff' : '#f9fafb' }]}>
              <Text style={[s.cell, { width: '6%' }]}>{aluno.numero}</Text>
              <Text style={[s.cell, s.cellLeft, { width: '34%' }]}>{aluno.nome}</Text>
              {columns.map(code => {
                const value = code === 'MT' ? notas.mt : notas.componentes ? notas.componentes[code] ?? null :
                  code === 'MAC' ? notas.mac : code === 'NPP' ? notas.npp ?? null : code === 'NPT' ? notas.npt : null
                return <Text key={code} style={[s.cell, { width: gradeWidth }, ...(code === 'MT' ? [{ backgroundColor: '#f0fdf4' }] : []), ...getNotaStyle(value, code === 'MT', notaCorte)]}>{formatNota(value)}</Text>
              })}
              <Text style={[s.cell, { width: '15%' }]}>{aluno.obs || '-'}</Text>
            </View>
          )
        })}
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
        documento={metadata.conferencia ? "Mini-Pauta Trimestral de Conferência" : "Mini-Pauta Trimestral"}
        natureza={metadata.conferencia ? "conferencia" : "oficial"}
        emissao={metadata.emissao}
        referencia={metadata.hash || null}
      />
    </Page>
    ))}
  </Document>
  )
}
