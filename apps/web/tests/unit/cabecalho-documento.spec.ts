import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  CABECALHO_GEOMETRIA,
  linhasCabecalhoDocumento,
} from '../../src/lib/pdf/cabecalhoDocumento'

/**
 * Cabeçalho comum dos documentos académicos: um contrato, uma
 * identidade, contexto sempre na mesma ordem — para não parecerem
 * documentos diferentes. Comportamental no contrato; guarda de uso
 * partilhado nos geradores (presença do componente, ausência dos
 * cabeçalhos divergentes antigos).
 */

describe('contrato do cabeçalho comum', () => {
  it('identidade, título, natureza e contexto na ordem canónica', () => {
    const linhas = linhasCabecalhoDocumento({
      tutela: 'provincial',
      provincia: 'Benguela',
      escola: 'Colégio Zinga',
      logoUrl: 'https://example.test/logo.png',
      documento: 'Mini-Pauta',
      natureza: 'oficial',
      contexto: [
        { rotulo: 'Disciplina', valor: 'Matemática' },
        { rotulo: 'Turma', valor: '10ª A' },
        { rotulo: 'Ano lectivo', valor: 2026 },
        { rotulo: 'Professor', valor: 'Professora Marta' },
      ],
    })
    assert.deepEqual(linhas.tutela, [
      'República de Angola',
      'Governo da Província de Benguela',
      'Gabinete Provincial da Educação',
    ])
    assert.equal(linhas.escola, 'Colégio Zinga')
    assert.equal(linhas.titulo, 'Mini-Pauta')
    assert.equal(linhas.natureza, 'Documento oficial')
    assert.equal(
      linhas.contexto,
      'Ano lectivo: 2026 • Turma: 10ª A • Disciplina: Matemática • Professor: Professora Marta',
    )
    assert.match(linhas.continuacao, /Colégio Zinga • Mini-Pauta/)
  })

  it('sem província canónica omite a linha, nunca "Província de —"', () => {
    for (const provincia of ['—', '', null, undefined]) {
      const linhas = linhasCabecalhoDocumento({
        tutela: 'provincial',
        provincia,
        escola: 'Colégio Zinga',
        documento: 'Pauta de Classificação do 1º Trimestre',
        natureza: 'oficial',
      })
      assert.deepEqual(linhas.tutela, [
        'República de Angola',
        'Gabinete Provincial da Educação',
      ])
      assert.doesNotMatch(linhas.tutela.join(' '), /Província de —/)
    }
  })

  it('não inventa escola: fallback genérico e ausências são omitidos', () => {
    for (const escola of ['Escola', '—', '', null, undefined]) {
      const linhas = linhasCabecalhoDocumento({
        escola,
        documento: 'Mapa de Aproveitamento',
        natureza: 'acompanhamento',
        contexto: [
          { rotulo: 'Turma', valor: '—' },
          { rotulo: 'Período', valor: null },
          { rotulo: 'Matrículas', valor: 0 },
        ],
      })
      assert.equal(linhas.escola, null)
      assert.equal(linhas.logoUrl, null)
      assert.equal(linhas.contexto, 'Matrículas: 0')
      assert.doesNotMatch(linhas.continuacao, /Escola/)
    }
  })

  it('conferência e acompanhamento nunca se dizem oficiais', () => {
    for (const natureza of ['conferencia', 'acompanhamento'] as const) {
      const linhas = linhasCabecalhoDocumento({
        escola: 'Colégio Zinga',
        documento: 'Mini-Pauta de Conferência',
        natureza,
      })
      assert.match(linhas.natureza, /Não oficial/)
      assert.doesNotMatch(linhas.natureza, /^Documento oficial/)
    }
  })

  it('tutela do ministério e geometria única de continuação', () => {
    const linhas = linhasCabecalhoDocumento({
      tutela: 'ministerio',
      escola: 'Colégio Zinga',
      documento: 'Certificado',
      subtitulo: 'I Ciclo do Ensino Secundário Geral',
      natureza: 'oficial',
    })
    assert.deepEqual(linhas.tutela, ['República de Angola', 'Ministério da Educação'])
    assert.equal(linhas.subtitulo, 'I Ciclo do Ensino Secundário Geral')
    assert.ok(CABECALHO_GEOMETRIA.reservaTopo > CABECALHO_GEOMETRIA.top + CABECALHO_GEOMETRIA.alturaCompacta - 6)
    assert.equal(CABECALHO_GEOMETRIA.lateral, 24)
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
]

const GERADORES_PDF_LIB = [
  'src/lib/pdf/documentTemplate.ts',
  'src/lib/documentos/nominalA4.ts',
]

describe('uso partilhado do cabeçalho', () => {
  it('todos os templates React-PDF montam o CabecalhoDocumento comum', () => {
    for (const ficheiro of GERADORES_REACT_PDF) {
      const fonte = readFileSync(new URL(`../../${ficheiro}`, import.meta.url), 'utf8')
      assert.match(fonte, /CabecalhoDocumento/, ficheiro)
      assert.doesNotMatch(
        fonte,
        /headerWrapper|Governo Provincial de \{|Governo da Província de \{|Quadro de Horários Oficial/,
        ficheiro,
      )
    }
  })

  it('geradores pdf-lib usam o mesmo contrato de conteúdo', () => {
    for (const ficheiro of GERADORES_PDF_LIB) {
      const fonte = readFileSync(new URL(`../../${ficheiro}`, import.meta.url), 'utf8')
      assert.match(fonte, /linhasCabecalhoDocumento/, ficheiro)
    }
  })

  it('builders não inventam província nem escola genérica', () => {
    for (const ficheiro of [
      'src/lib/pedagogico/pauta-geral.ts',
      'src/lib/documentos/listaNominalPdf.ts',
      'src/lib/aluno/boletimPdf.ts',
    ]) {
      const fonte = readFileSync(new URL(`../../${ficheiro}`, import.meta.url), 'utf8')
      assert.doesNotMatch(fonte, /provincia: "—"|\?\? "Escola"/, ficheiro)
    }
  })
})
