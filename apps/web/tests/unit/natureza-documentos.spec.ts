import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { NATUREZA_DOCUMENTOS } from '../../src/lib/pdf/natureza-documentos'

/**
 * Natureza de cada documento: emitido de dados oficiais/publicados
 * é «Documento oficial» (David, 2026-12-19). Só acompanhamento o
 * que ainda não é emissão (boletim do aluno em curso, plano de aula
 * não aprovado) e conferência o rascunho explícito. Documento novo
 * entra na tabela e nesta guarda — nenhum default errado volta.
 */
const fonte = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('natureza dos documentos', () => {
  it('tabela completa: emitidos oficiais, só verdadeiros não oficiais', () => {
    assert.deepEqual({ ...NATUREZA_DOCUMENTOS }, {
      'mini-pauta': 'oficial',
      'pauta-trimestral': 'oficial',
      'pauta-geral': 'oficial',
      'pauta-anual': 'oficial',
      'boletim-lote': 'oficial',
      'boletim-aluno': 'acompanhamento',
      certificado: 'oficial',
      declaracao: 'oficial',
      horario: 'oficial',
      'mapa-aproveitamento': 'oficial',
      'lista-nominal': 'oficial',
      extracto: 'oficial',
      'cartao-estudante': 'oficial',
      'comprovativo-matricula': 'oficial',
      'ficha-inscricao': 'oficial',
      'plano-aula-aprovado': 'oficial',
      'plano-aula-rascunho': 'acompanhamento',
      'prova-publicada': 'oficial',
      'prova-conferencia': 'conferencia',
    })
  })

  it('geradores oficiais declaram oficial, sem conferência escondida', () => {
    const oficiais: Array<[string, string]> = [
      ['src/templates/pdf/ministerio/PautaGeralV1.tsx', 'natureza="oficial"'],
      ['src/templates/pdf/ministerio/PautaAnualV1.tsx', 'natureza="oficial"'],
      ['src/templates/pdf/ministerio/BoletimBatchV1.tsx', 'natureza="oficial"'],
      ['src/templates/pdf/ministerio/CertificadoBatchV1.tsx', 'natureza="oficial"'],
      ['src/templates/pdf/ministerio/DeclaracaoMatriculaV1.tsx', 'natureza="oficial"'],
      ['src/templates/pdf/horarios/QuadroHorario.tsx', 'natureza="oficial"'],
      ['src/lib/horarios/renderHorarioTurmaPdf.tsx', 'natureza: "oficial"'],
      ['src/lib/documentos/listaNominalPdf.ts', 'natureza: "oficial"'],
      ['src/lib/documentos/nominalA4.ts', 'natureza: "oficial"'],
      ['src/app/secretaria/documentos/_print/PrintLetterhead.tsx', 'natureza: "oficial"'],
      ['src/app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui.tsx', 'natureza="oficial"'],
    ]
    for (const [path, literal] of oficiais) {
      assert.ok(fonte(path).includes(literal), `${path} declara ${literal}`)
      assert.ok(!fonte(path).includes('natureza="acompanhamento"'), `${path} sem acompanhamento`)
      assert.ok(!fonte(path).includes('natureza="conferencia"'), `${path} sem conferência`)
    }
  })

  it('mini-pauta dos pontos de download é oficial, nunca conferência', () => {
    for (const path of [
      'src/lib/academico/mini-pauta-download.ts',
      'src/components/professor/ProfessorGradesWorkspace.tsx',
    ]) {
      assert.ok(!fonte(path).includes('conferencia: true'), `${path} sem conferencia:true`)
    }
    assert.ok(fonte('src/lib/academico/mini-pauta-download.ts').includes('conferencia: false'))
  })

  it('não oficiais verdadeiros continuam declarados como tal', () => {
    assert.ok(fonte('src/lib/aluno/boletimPdf.ts').includes('natureza: "acompanhamento"'))
    const plano = fonte('src/components/layout/operacoes/LessonPlanDocument.tsx')
    assert.ok(plano.includes('plan.status==="aprovado"?"oficial":"acompanhamento"'))
  })
})
