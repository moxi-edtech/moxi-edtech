import { strict as assert } from 'node:assert'
import { createWriteStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { finished } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import archiver from 'archiver'
import { PDFDocument } from 'pdf-lib'
import { renderPautaGeralPdf } from '../../src/lib/pedagogico/pauta-pdf'
import type { PautaGeralPayload } from '../../src/lib/pedagogico/pauta-geral-types'

const DISCIPLINAS = [
  'Língua Portuguesa', 'Matemática', 'Inglês', 'História', 'Geografia',
  'Biologia', 'Química', 'Física', 'Educação Física', 'Filosofia',
  'Economia', 'Contabilidade', 'Informática', 'Empreendedorismo',
].map((nome, i) => ({
  id: `d${i + 1}`,
  nome,
  // Comunicação Social / técnico: MAC/NPP/NPT; restantes MAC/NPT.
  componentes: i >= 11 ? ['MAC', 'NPP', 'NPT'] : ['MAC', 'NPT'],
}))

const metadata = {
  provincia: 'Benguela',
  municipio: 'Benguela',
  escola: 'Escola sintética de homologação',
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
        DISCIPLINAS.map((d) => [d.id, {
          mac: 12, npp: 11, npt: 14, mt: 13,
          componentes: Object.fromEntries(d.componentes.map((c) => [c, c === 'NPP' ? 11 : c === 'MAC' ? 12 : 14])),
        }]),
      ),
      obs: '-',
    })),
  }
}


async function main() {
  assert.ok(process.argv[2])
  process.chdir(process.argv[2])
  const pdf = await renderPautaGeralPdf(payloadGeral(60))
  const parsed = await PDFDocument.load(pdf)
  assert.equal(parsed.getPageCount(), 2)
  const dense = await PDFDocument.load(await renderPautaGeralPdf(payloadGeral(56)))
  assert.equal(dense.getPageCount(), 1)
  assert.deepEqual(dense.getPage(0).getSize(), { width: 841.89, height: 595.28 })
  for (const page of parsed.getPages()) {
    assert.ok(Math.abs(page.getWidth() - 841.89) < 1)
    assert.ok(Math.abs(page.getHeight() - 595.28) < 1)
  }
  const manifest = JSON.stringify({ synthetic: true, files: [
    { name: 'turma.pdf', sha256: createHash('sha256').update(pdf).digest('hex') },
  ] })
  await writeFile('turma.pdf', pdf)
  const zip = archiver('zip', { zlib: { level: 9 } })
  const output = createWriteStream('turmas.zip')
  zip.on('error', (err) => output.destroy(err))
  zip.pipe(output)
  zip.append(Buffer.from(pdf), { name: 'turma.pdf' })
  zip.append(manifest, { name: 'manifest.json' })
  await Promise.all([finished(output), zip.finalize()])
  console.log('Rendered 60 × 14 (mixed MAC/NPT + MAC/NPP/NPT) on 2 A4 landscape pages (56 × 14 fits one A4) and archived with SHA-256 manifest')
}
main().catch((err) => { console.error(err); process.exitCode = 1 })
