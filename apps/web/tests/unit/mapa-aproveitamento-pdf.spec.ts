import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { siglasUnicasMapa } from '../../src/lib/pdf/mapa-aproveitamento'

/**
 * Mapa de Aproveitamento legível (David, 2026-12-19: «layout muito
 * ruim, nada humanamente legível»): tabela A3 paisagem, uma linha por
 * aluno e uma coluna por disciplina — nunca texto corrido com «|».
 */
const fonte = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const template = fonte('src/templates/pdf/MapaAproveitamento.tsx')
const ui = fonte('src/app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui.tsx')

describe('mapa de aproveitamento PDF legível', () => {
  it('siglas sem duplicados, da palavra que distingue o nome', () => {
    assert.deepEqual(
      siglasUnicasMapa([
        { sigla: 'LÍN', nome: 'Língua Portuguesa' },
        { sigla: 'MAT', nome: 'Matemática' },
        { sigla: 'LÍN', nome: 'Língua Inglesa' },
      ]),
      ['LÍN', 'MAT', 'ING'],
    )
  })

  it('tabela A3 paisagem com cabeçalho repetido e legenda', () => {
    assert.match(template, /size="A3" orientation="landscape"/)
    assert.match(template, /Nome do aluno/)
    assert.match(template, /Legenda: \{legenda\}/)
    assert.match(template, /MAPA_ALUNOS_POR_PAGINA = 22/)
    assert.match(template, /MAPA_ALUNOS_PAGINA_CONTINUACAO = 26/)
    // corpo legível: células a 9pt (legenda pode ser menor)
    assert.match(template, /celula: \{[\s\S]*?fontSize: 9,/)
    // o formato antigo não volta: disciplinas concatenadas com pipes
    assert.doesNotMatch(template + ui, /join\(" \| "\)/)
    assert.doesNotMatch(ui, /Processo: \{/)
  })

  it('download usa o template com identidade e território da escola', () => {
    assert.match(ui, /MapaAproveitamentoPdf natureza="oficial"/)
    assert.match(ui, /escola=\{data\?\.escola\?\.nome\}/)
    assert.match(ui, /provinciaCodigo=\{data\?\.escola\?\.provincia_codigo\}/)
    assert.match(template, /CabecalhoDocumento/)
    assert.match(template, /RodapeDocumento/)
    assert.match(template, /natureza="oficial"/)
  })
})

import { agruparMapaEstatistico, linhaTurmaMapaEstatistico } from '../../src/lib/pdf/mapa-estatistico'

describe('mapa estatístico de aproveitamento (modelo Estatística Compilada)', () => {
  const turma = (area: string, classe: string, nome: string) => ({
    area, classe, turma: nome,
    matriculas: [
      { sexo: 'F', status: 'ativa' }, { sexo: 'F', status: 'ativa' },
      { sexo: 'M', status: 'ativa' }, { sexo: 'M', status: 'transferida' },
      { sexo: 'F', status: 'cancelada' },
    ],
    colunas: [{ key: 'mat' }, { key: 'por' }, { key: 'sem' }],
    linhas: [
      { matricula_id: '1', sexo: 'F', notas: { mat: 12, por: 8, sem: null } },
      { matricula_id: '2', sexo: 'F', notas: { mat: 14, por: 15, sem: null } },
      { matricula_id: '3', sexo: 'M', notas: { mat: 6, por: 9, sem: null } },
    ],
  })

  it('positivas/negativas são média entre disciplinas das contagens', () => {
    const l = linhaTurmaMapaEstatistico(turma('Ciências Humanas', '10.ª Classe', 'A'))
    // mat: pos 2 neg 1 · por: pos 1 neg 2 · sem notas não entra
    assert.equal(l.positivas.mf, 1.5)
    assert.equal(l.negativas.mf, 1.5)
    assert.equal(l.positivas.f, 1.5)
    assert.equal(l.avaliados.mf, 3)
    assert.equal(l.matriculados.mf, 5)
    assert.equal(l.matriculados.f, 3)
    assert.equal(l.anulados.mf, 1)
    assert.equal(l.transferidos.mf, 1)
    assert.equal(l.desistidos.mf, 0) // 5 - (3 + 1 + 1)
    assert.equal(l.aproveitamento.mf, 50)
    assert.equal(l.rendimento.mf, 30)
  })

  it('agrupa área > classe > turma com TOTAL e TOTAL DA ÁREA', () => {
    const linhas = agruparMapaEstatistico([
      turma('Ciências Humanas', '10.ª Classe', 'B'),
      turma('Ciências Humanas', '10.ª Classe', 'A'),
      turma('Ciências Humanas', '11.ª Classe', 'A'),
    ])
    assert.deepEqual(linhas.map((l) => `${l.classe}/${l.turma}/${l.tipo}`), [
      '10.ª Classe/A/turma', '10.ª Classe/B/turma', '10.ª Classe/TOTAL/total-classe',
      '11.ª Classe/A/turma', '11.ª Classe/TOTAL/total-classe', '/TOTAL DA ÁREA/total-area',
    ])
    const totalArea = linhas[linhas.length - 1]
    assert.equal(totalArea.matriculados.mf, 15)
    assert.equal(totalArea.aproveitamento.mf, 50)
  })

  it('turma sem notas: positivas em branco, nunca zero inventado', () => {
    const semNotas = { ...turma('X', '10.ª Classe', 'A'), linhas: [] }
    const l = linhaTurmaMapaEstatistico(semNotas)
    assert.equal(l.positivas.mf, null)
    assert.equal(l.avaliados.mf, null)
    assert.equal(l.aproveitamento.mf, null)
  })
})

describe('mapa estatístico visível em Relatórios (DG, Pedagógico e Secretaria)', () => {
  it('cartão próprio no topo, antes do mapa da turma, sem gate de papel', () => {
    const estatistico = ui.indexOf('Mapa Estatístico de Aproveitamento')
    const turma = ui.indexOf('Mapa de Aproveitamento da Turma')
    assert.ok(estatistico >= 0 && turma > estatistico, 'estatístico primeiro e visível')
    assert.match(ui, /Descarregar mapa estatístico \(PDF\)/)
    // mesmo cliente montado na Direcção (DG+DP) e na Secretaria: sem
    // condição de papel a esconder o cartão a quem já entra na tela
    assert.doesNotMatch(ui, /diretor_pedagogico|membershipRole|reports\.academic/)
  })
})
