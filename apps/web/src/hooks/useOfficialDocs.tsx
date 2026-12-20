'use client'

import { pdf } from '@react-pdf/renderer'
import { MiniPautaV2 } from '@/templates/pdf/ministerio/MiniPautaV2'
import { PautaTrimestralV1 } from '@/templates/pdf/ministerio/PautaTrimestralV1'
import { CertificadoBatchV1, type CertificadoSnapshot } from '@/templates/pdf/ministerio/CertificadoBatchV1'
import { BoletimBatchV1, type BoletimSnapshot } from '@/templates/pdf/ministerio/BoletimBatchV1'
import { notaParaExtensoPTAO } from '@/lib/academico/extenso'

type NotaTrimestre = {
  componentes?: Record<string, number | null>
  mac: number | null
  npt: number | null
  mt: number | null
}

export type MiniPautaPayload = {
  metadata: {
    provincia: string
    municipio?: string
    provinciaCodigo?: string | null
    municipioCodigo?: string | null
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
  alunos: Array<{
    id: string
    numero: number
    nome: string
    genero: 'M' | 'F'
    trim1: NotaTrimestre
    trim2: NotaTrimestre
    trim3: NotaTrimestre
    mfd: number | null
    obs: string
  }>
}

export type TrimestreNumero = 1 | 2 | 3

const downloadBlob = (blob: Blob, filename: string) => {
  if (typeof window === 'undefined') return
  const url = window.URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.URL.revokeObjectURL(url)
}

const buildQrDataUrl = (value: string) =>
  `https://quickchart.io/qr?text=${encodeURIComponent(value)}&margin=1&size=240`

export const useOfficialDocs = () => {
  const gerarMiniPauta = async (payload: MiniPautaPayload, filename?: string) => {
    const blob = await pdf(<MiniPautaV2 {...payload} />).toBlob()
    downloadBlob(blob, filename ?? `MiniPauta_${payload.metadata.disciplina}_${Date.now()}.pdf`)
    return blob
  }

  const gerarPautaTrimestral = async (
    payload: MiniPautaPayload,
    trimestre: TrimestreNumero,
    filename?: string
  ) => {
    const blob = await pdf(
      <PautaTrimestralV1 metadata={payload.metadata} alunos={payload.alunos} trimestre={trimestre} />
    ).toBlob()
    downloadBlob(blob, filename ?? `PautaTrimestral_${payload.metadata.disciplina}_${Date.now()}.pdf`)
    return blob
  }

  const gerarCertificadoBatch = async (turmaId: string, alunosIds: string[] = []) => {
    const res = await fetch('/api/secretaria/documentos/certificado/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turma_id: turmaId, alunos_ids: alunosIds }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.ok) throw new Error(json?.error || 'Falha ao carregar certificados')

    const snapshots = ((json?.snapshots || []) as CertificadoSnapshot[]).map((item) => {
      const mediaFinal = typeof item.media_final === 'number' ? item.media_final : null
      return {
        ...item,
        media_extenso:
          item.media_extenso ?? (typeof mediaFinal === 'number' ? notaParaExtensoPTAO(mediaFinal) : null),
        qrCodeDataUrl: item.hash_validacao ? buildQrDataUrl(item.hash_validacao) : null,
      }
    })

    const blob = await pdf(<CertificadoBatchV1 snapshots={snapshots} />).toBlob()
    downloadBlob(blob, `Certificados_${turmaId}_${Date.now()}.pdf`)
    return blob
  }

  const gerarBoletimBatch = async (turmaId: string, alunosIds: string[] = [], anoLetivoId?: string) => {
    if (!anoLetivoId) throw new Error('Seleccione o ano lectivo antes de gerar boletins.')
    const res = await fetch('/api/secretaria/documentos/boletim/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turma_id: turmaId, alunos_ids: alunosIds, ano_letivo_id: anoLetivoId }),
    })
    const json = await res.json().catch(() => null)
    const failures = Array.isArray(json?.failures) ? json.failures : []
    if (!json || (!json.ok && !(json.snapshots?.length > 0))) {
      const detalhe = failures.length ? ` (${failures.length} aluno(s) sem boletim: ${failures.map((f: any) => f.motivo).filter(Boolean).join(' ')})` : ''
      throw new Error(`${json?.error || 'Falha ao carregar boletins'}${detalhe}`)
    }

    const snapshots = ((json?.snapshots || []) as BoletimSnapshot[]).map((item) => {
      const mediaFinal = typeof item.media_final === 'number' ? item.media_final : null
      return {
        ...item,
        media_extenso:
          item.media_extenso ?? (typeof mediaFinal === 'number' ? notaParaExtensoPTAO(mediaFinal) : null),
        qrCodeDataUrl: item.hash_validacao ? buildQrDataUrl(item.hash_validacao) : null,
      }
    })

    const blob = await pdf(<BoletimBatchV1 snapshots={snapshots} />).toBlob()
    downloadBlob(blob, `${failures.length ? 'Boletins_INCOMPLETO' : 'Boletins'}_${turmaId}_${Date.now()}.pdf`)
    if (failures.length) {
      throw new Error(`Lote incompleto: ${snapshots.length} boletim(ns) gerado(s), ${failures.length} falha(s). Repetir o lote reutiliza os já emitidos.`)
    }
    return blob
  }

  return { gerarMiniPauta, gerarPautaTrimestral, gerarCertificadoBatch, gerarBoletimBatch }
}
