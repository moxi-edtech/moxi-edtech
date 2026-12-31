import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib'
import { PAUTA_ROWS_PER_PAGE, renderPautaAnualPdf, renderPautaGeralPdf } from '../../src/lib/pedagogico/pauta-pdf'
import type { PautaGeralPayload } from '../../src/lib/pedagogico/pauta-geral-types'
import type { PautaAnualPayload } from '../../src/lib/pedagogico/pauta-anual-types'

/**
 * Pauta geral e pauta anual geradas no servidor com pdf-lib: o
 * React-PDF falha no Worker em produção (como no horário, #796) e o
 * processador nativo está desactivado. Trimestral A4 paisagem adaptativa;
 * anual A3, cabeçalho ministerial e rodapé oficial do contrato comum.
 */

const DISCIPLINAS = [
  'Língua Portuguesa', 'Matemática', 'Inglês', 'História', 'Geografia',
  'Biologia', 'Química', 'Física', 'Educação Física', 'Filosofia',
  'Economia', 'Contabilidade', 'Informática', 'Empreendedorismo',
].map((nome, i) => ({ id: `d${i + 1}`, nome }))

const metadata = {
  provincia: 'Benguela',
  municipio: 'Benguela',
  escola: 'Colégio Makuntima Zinga',
  anoLectivo: '2026/2027',
  turma: '12.ª A',
  curso: 'Ciências Económicas e Jurídicas',
  classe: '12.ª',
  turno: 'Manhã',
  emissao: '19/12/2026 15:00',
  diretorTurma: '',
  subDirector: '',
  diretorGeral: '',
  local: 'Benguela',
}

function payloadGeral(totalAlunos: number): PautaGeralPayload {
  return {
    metadata: { ...metadata, trimestre: '1' },
    disciplinas: DISCIPLINAS,
    alunos: Array.from({ length: totalAlunos }, (_, i) => ({
      aluno_id: `a${i + 1}`,
      numero: i + 1,
      nome: `Aluno Número ${i + 1} dos Santos Miguel`,
      idade: 17,
      sexo: i % 2 ? 'F' : 'M',
      disciplinas: Object.fromEntries(
        DISCIPLINAS.map((d) => [d.id, { mac: 12, npt: 14, mt: 13 }]),
      ),
      obs: '-',
    })),
  }
}

function payloadAnual(totalAlunos: number): PautaAnualPayload {
  return {
    metadata,
    disciplinas: DISCIPLINAS,
    alunos: Array.from({ length: totalAlunos }, (_, i) => ({
      aluno_id: `a${i + 1}`,
      numero: i + 1,
      nome: `Aluno Número ${i + 1} dos Santos Miguel`,
      idade: 17,
      sexo: i % 2 ? 'F' : 'M',
      disciplinas: Object.fromEntries(
        DISCIPLINAS.map((d) => [d.id, { mt1: 12, mt2: 13, mt3: 14, mfd: 13 }]),
      ),
      resultado_final: 'Transita',
    })),
  }
}

async function verificarFormato(bytes: Uint8Array, paginasEsperadas: number, formato: "A4"|"A3") {
  assert.equal(Buffer.from(bytes.subarray(0, 4)).toString(), '%PDF')
  const doc = await PDFDocument.load(bytes)
  assert.equal(doc.getPageCount(), paginasEsperadas)
  const { width, height } = doc.getPage(0).getSize()
  assert.ok(Math.abs(width - (formato === "A4" ? 841.89 : 1190.55)) < 1, `largura ${formato} paisagem: ${width}`)
  assert.ok(Math.abs(height - (formato === "A4" ? 595.28 : 841.89)) < 1, `altura ${formato} paisagem: ${height}`)
}

describe('pautas no servidor com pdf-lib', () => {
  it('pauta geral: 60 alunos x 14 disciplinas em duas páginas A4', async () => {
    assert.equal(PAUTA_ROWS_PER_PAGE, 18)
    await verificarFormato(await renderPautaGeralPdf(payloadGeral(60)), 2, "A4")
  })

  it('pauta geral técnica mista: NPP por disciplina em A4', async () => {
    const payload = payloadGeral(60)
    payload.disciplinas = DISCIPLINAS.map((d, i) => ({
      ...d,
      componentes: i >= 11 ? ['MAC', 'NPP', 'NPT'] : ['MAC', 'NPT'],
    }))
    for (const aluno of payload.alunos) {
      for (const disciplina of payload.disciplinas) {
        aluno.disciplinas[disciplina.id] = {
          mac: 12, npp: 11, npt: 14, mt: 13,
          componentes: Object.fromEntries(
            disciplina.componentes!.map((c) => [c, c === 'NPP' ? 11 : c === 'MAC' ? 12 : 14]),
          ),
        }
      }
    }
    await verificarFormato(await renderPautaGeralPdf(payload), 2, "A4")
    const pdf = readFileSync(new URL('../../src/lib/pedagogico/pauta-pdf.ts', import.meta.url), 'utf8')
    assert.match(pdf, /subRotulosDe/)
    assert.match(pdf, /disciplina\.componentes/)
  })

  it('currículo demasiado largo conserva A3 sem espremer os componentes', async () => {
    const payload = payloadGeral(56)
    payload.disciplinas = DISCIPLINAS.map(d => ({ ...d, componentes: ['MAC','NPP','NPT'] }))
    await verificarFormato(await renderPautaGeralPdf(payload), 4, "A3")
  })

  it('pauta anual: 60 alunos x 14 disciplinas em 4 páginas A3', async () => {
    await verificarFormato(await renderPautaAnualPdf(payloadAnual(60)), 4, "A3")
  })

  it('sem alunos continua a gerar uma página', async () => {
    await verificarFormato(await renderPautaGeralPdf(payloadGeral(0)), 1, "A4")
    await verificarFormato(await renderPautaAnualPdf(payloadAnual(0)), 1, "A3")
  })

  it('inclui o logótipo canónico da escola na pauta trimestral, conferência, modelo e anual', async (t) => {
    const schoolId = '11111111-1111-4111-8111-111111111111'
    const origin = 'https://storage.example.test'
    const logoUrl = origin + '/storage/v1/object/public/school-branding/escolas/' + schoolId + '/logo/brand.png'
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGOUz7ZmoCVgoqnpoxaMWjBqwagFoxaMWjBqwagFVAMA4ZMA9cqAG1EAAAAASUVORK5CYII=', 'base64')
    const priorPublic = process.env.NEXT_PUBLIC_SUPABASE_URL
    const priorServer = process.env.SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = origin
    process.env.SUPABASE_URL = origin
    let calls = 0
    t.mock.method(globalThis, 'fetch', async (input: URL | RequestInfo, options?: RequestInit) => {
      calls++
      assert.equal(String(input), logoUrl)
      assert.equal(options?.redirect, 'manual')
      assert.equal(options?.credentials, 'omit')
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    })
    const checkLogo = async (bytes: Uint8Array, pages: number) => {
      const doc = await PDFDocument.load(bytes)
      assert.equal(doc.getPageCount(), pages)
      for (const page of doc.getPages()) {
        const objects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
        assert.ok(objects?.keys().length, 'logótipo embutido em todas as páginas')
      }
    }
    try {
      const geral = payloadGeral(60)
      geral.metadata = { ...geral.metadata, escolaId: schoolId, logoUrl }
      await checkLogo(await renderPautaGeralPdf(geral), 2)
      for (const documentMode of ['conference', 'model'] as const) {
        const payload = payloadGeral(documentMode === 'model' ? 0 : 19)
        payload.metadata = { ...payload.metadata, escolaId: schoolId, logoUrl, documentMode }
        await checkLogo(await renderPautaGeralPdf(payload), 1)
      }
      const anual = payloadAnual(60)
      anual.metadata = { ...anual.metadata, escolaId: schoolId, logoUrl }
      await checkLogo(await renderPautaAnualPdf(anual), 4)
      assert.equal(calls, 4, 'um único pedido de imagem por documento, não por página')

      // A URL adulterada nunca pode fazer o Worker pedir o logo de outra escola.
      geral.metadata.logoUrl = logoUrl.replace(schoolId, '22222222-2222-4222-8222-222222222222')
      const doc = await PDFDocument.load(await renderPautaGeralPdf(geral))
      assert.equal(calls, 4)
      assert.equal(doc.getPageCount(), 2)
      assert.equal(doc.getPage(0).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0, 0)
    } finally {
      if (priorPublic === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = priorPublic
      if (priorServer === undefined) delete process.env.SUPABASE_URL
      else process.env.SUPABASE_URL = priorServer
    }
  })

  it('servidor das pautas sem React-PDF nem processador nativo', () => {
    for (const path of [
      '../../src/lib/pedagogico/pauta-geral.ts',
      '../../src/lib/pedagogico/pauta-anual.ts',
      '../../src/lib/pedagogico/pauta-pdf.ts',
    ]) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
      assert.ok(!source.includes('@react-pdf/renderer'), `${path} não usa React-PDF`)
      assert.ok(!source.includes('native-processor-client'), `${path} não usa o nativo`)
    }
    const geral = readFileSync(new URL('../../src/lib/pedagogico/pauta-geral.ts', import.meta.url), 'utf8')
    const anual = readFileSync(new URL('../../src/lib/pedagogico/pauta-anual.ts', import.meta.url), 'utf8')
    assert.ok(geral.includes('renderPautaGeralPdf'))
    assert.ok(anual.includes('renderPautaAnualPdf'))
    // A3 é opção; o formato por omissão dos outros documentos é A4.
    const template = readFileSync(new URL('../../src/lib/pdf/documentTemplate.ts', import.meta.url), 'utf8')
    assert.ok(template.includes('pageSize = "A4"'))
  })
})

