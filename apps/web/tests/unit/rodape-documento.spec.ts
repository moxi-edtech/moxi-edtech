import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  ASSINATURA_PLATAFORMA,
  RODAPE_GEOMETRIA,
  linhasRodapeDocumento,
  rotuloPagina,
} from '../../src/lib/pdf/rodapeDocumento'

/**
 * Rodapé comum dos documentos académicos: um contrato, uma assinatura
 * da plataforma, paginação real — para não parecerem documentos
 * diferentes. Comportamental no contrato; guarda de uso partilhado
 * nos geradores (presença do componente, ausência dos rodapés antigos).
 */

describe('contrato do rodapé comum', () => {
  it('identifica escola e documento, natureza oficial e assinatura', () => {
    const linhas = linhasRodapeDocumento({
      escola: 'Colégio Zinga',
      documento: 'Mini-Pauta',
      natureza: 'oficial',
      emissao: '19/12/2026, 08:52',
      referencia: 'abc123',
    })
    assert.equal(linhas.identificacao, 'Colégio Zinga • Mini-Pauta')
    assert.equal(linhas.detalhe, 'Documento oficial • Emitido em 19/12/2026, 08:52 • Ref. abc123')
    assert.equal(linhas.assinatura, 'KLASSE · Plataforma de Gestão Escolar · www.klasse.ao')
    assert.equal(ASSINATURA_PLATAFORMA, linhas.assinatura)
  })

  it('conferência e acompanhamento nunca se dizem oficiais', () => {
    for (const natureza of ['conferencia', 'acompanhamento'] as const) {
      const linhas = linhasRodapeDocumento({ documento: 'Mini-Pauta', natureza })
      assert.match(linhas.detalhe, /Não oficial/)
      assert.doesNotMatch(linhas.detalhe, /^Documento oficial/)
    }
  })

  it('não inventa escola, emissão nem referência ausentes', () => {
    const linhas = linhasRodapeDocumento({
      escola: '—',
      documento: 'Mapa de Aproveitamento',
      natureza: 'acompanhamento',
      emissao: null,
      referencia: '',
    })
    assert.equal(linhas.identificacao, 'Mapa de Aproveitamento')
    assert.equal(linhas.detalhe, 'Documento de acompanhamento · Não oficial')
  })

  it('paginação é real, nunca fixa', () => {
    assert.equal(rotuloPagina(1, 1), 'Página 1 de 1')
    assert.equal(rotuloPagina(2, 3), 'Página 2 de 3')
    assert.equal(rotuloPagina(40, 40), 'Página 40 de 40')
  })

  it('geometria única reserva espaço para não sobrepor conteúdo', () => {
    assert.ok(RODAPE_GEOMETRIA.alturaReservada > RODAPE_GEOMETRIA.bottom + 22)
    assert.equal(RODAPE_GEOMETRIA.fontSize, 7)
  })
})

const GERADORES_REACT_PDF = [
  'src/templates/pdf/ministerio/MiniPautaV2.tsx',
  'src/templates/pdf/ministerio/PautaTrimestralV1.tsx',
  'src/templates/pdf/ministerio/PautaGeralV1.tsx',
  'src/templates/pdf/ministerio/PautaAnualV1.tsx',
  'src/templates/pdf/ministerio/BoletimBatchV1.tsx',
  'src/templates/pdf/ministerio/CertificadoBatchV1.tsx',
  'src/templates/pdf/ministerio/DeclaracaoMatriculaV1.tsx',
  'src/templates/pdf/horarios/QuadroHorario.tsx',
  'src/app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui.tsx',
  'src/components/layout/operacoes/LessonPlanDocument.tsx',
]

const GERADORES_PDF_LIB = [
  'src/lib/pdf/documentTemplate.ts',
  'src/lib/documentos/nominalA4.ts',
]

describe('uso partilhado do rodapé', () => {
  it('todos os templates React-PDF montam o RodapeDocumento comum', () => {
    for (const ficheiro of GERADORES_REACT_PDF) {
      const fonte = readFileSync(new URL(`../../${ficheiro}`, import.meta.url), 'utf8')
      assert.match(fonte, /RodapeDocumento|KLASSE · Plataforma de Gestão Escolar · www\.klasse\.ao/, ficheiro)
      assert.doesNotMatch(fonte, /Página 1 de 1|Powered by KLASSE|Processado pelo Sistema KLASSE/, ficheiro)
    }
  })

  it('geradores pdf-lib usam o mesmo contrato de conteúdo', () => {
    for (const ficheiro of GERADORES_PDF_LIB) {
      const fonte = readFileSync(new URL(`../../${ficheiro}`, import.meta.url), 'utf8')
      assert.match(fonte, /linhasRodapeDocumento/, ficheiro)
      assert.match(fonte, /rotuloPagina/, ficheiro)
      assert.doesNotMatch(fonte, /Gerado pelo KLASSE \|/, ficheiro)
    }
  })
})
