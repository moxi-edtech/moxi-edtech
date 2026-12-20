import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  resolverTerritorioEscola,
  validarTerritorioEscola,
} from '../../src/lib/documentos/escolaTerritorio'
import {
  MUNICIPALITY_COUNT,
  PROVINCES,
  municipalitiesOfProvince,
} from '../../src/lib/documentos/territorialMunicipalities'

describe('território canónico da escola (Lei 8/25)', () => {
  it('catálogo completo: 21 províncias, 326 municípios', () => {
    assert.equal(PROVINCES.length, 21)
    assert.equal(MUNICIPALITY_COUNT, 326)
    assert.equal(municipalitiesOfProvince('AOHLA18').length, 23)
  })

  it('resolve códigos para nomes do catálogo', () => {
    assert.deepEqual(resolverTerritorioEscola('AOHLA18', 'AOHLA1804'), {
      provinciaCodigo: 'AOHLA18',
      municipioCodigo: 'AOHLA1804',
      provincia: 'Huíla',
      municipio: 'Lubango',
    })
  })

  it('ausente ou inválido omite, nunca inventa', () => {
    for (const [prov, mun] of [[null, null], ['', ''], ['AOXXX99', 'AOXXX9901'], [null, 'AOHLA1804']]) {
      const t = resolverTerritorioEscola(prov, mun)
      assert.equal(t.provincia, null)
      assert.equal(t.municipio, null)
    }
    // Município de outra província não resolve; província fica.
    const t = resolverTerritorioEscola('AOBLA16', 'AOHLA1804')
    assert.equal(t.provincia, 'Benguela')
    assert.equal(t.municipio, null)
    assert.equal(t.municipioCodigo, null)
  })

  it('escrita: par válido guarda, inválido e cruzado recusam', () => {
    const ok = validarTerritorioEscola({ provinciaCodigo: 'aohla18', municipioCodigo: 'aohla1804' })
    assert.equal(ok.ok, true)
    if (ok.ok) assert.equal(ok.territorio.municipio, 'Lubango')
    assert.equal(validarTerritorioEscola({ provinciaCodigo: 'AOXXX99', municipioCodigo: null }).ok, false)
    const cruzado = validarTerritorioEscola({ provinciaCodigo: 'AOBLA16', municipioCodigo: 'AOHLA1804' })
    assert.equal(cruzado.ok, false)
    if (!cruzado.ok) assert.equal(cruzado.status, 400)
    assert.equal(validarTerritorioEscola({ provinciaCodigo: null, municipioCodigo: 'AOHLA1804' }).ok, false)
  })

  it('alterar território registado exige confirmação explícita', () => {
    const actual = resolverTerritorioEscola('AOBLA16', 'AOBLA1601')
    const semConfirmar = validarTerritorioEscola({
      provinciaCodigo: 'AOHLA18', municipioCodigo: 'AOHLA1804', actual,
    })
    assert.equal(semConfirmar.ok, false)
    if (!semConfirmar.ok) assert.equal(semConfirmar.status, 409)
    const confirmado = validarTerritorioEscola({
      provinciaCodigo: 'AOHLA18', municipioCodigo: 'AOHLA1804', actual, confirmarAlteracao: true,
    })
    assert.equal(confirmado.ok, true)
    // Mesmo valor não pede confirmação.
    assert.equal(validarTerritorioEscola({
      provinciaCodigo: 'AOBLA16', municipioCodigo: 'AOBLA1601', actual,
    }).ok, true)
  })
})
