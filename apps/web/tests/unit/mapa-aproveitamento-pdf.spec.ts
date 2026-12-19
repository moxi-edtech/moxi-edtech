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
