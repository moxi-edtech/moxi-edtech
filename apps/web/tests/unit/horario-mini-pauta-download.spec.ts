import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { buildMiniPautaPayload, miniPautaFilename } from '../../src/lib/academico/mini-pauta-download'
import { calcularMtPorTrimestre } from '../../src/lib/academico/pauta-componentes'
import { lerDocumentoMiniPauta } from '../../src/lib/academico/mini-pauta-documento.server'
import { abreviaturasDisciplinas, nomeCurtoProfessor, renderHorarioTurmaPdfBuffer } from '../../src/lib/horarios/renderHorarioTurmaPdf'

/**
 * Horário publicado (impressão Director Pedagógico/DG/Secretaria) e
 * download da mini-pauta nos pontos contextuais. O horário gera no
 * servidor com pdf-lib: o React-PDF renderToBuffer falhou no Worker
 * em produção (2026-12-19T17:30Z, 503, erro vazio).
 */

type Row = Record<string, any>
class FakeQuery {
  private filters: Array<(row: Row) => boolean> = []
  private limitCount: number | null = null
  private rangeBounds: [number, number] | null = null
  private countExact = false
  constructor(private db: FakeDb, private table: string) {}
  select(_c?: string, opts?: { count?: string }) { this.countExact = opts?.count === 'exact'; return this }
  eq(col: string, val: any) { this.filters.push((r) => r[col] === val); return this }
  in(col: string, vals: any[]) { this.filters.push((r) => vals.includes(r[col])); return this }
  order() { return this }
  limit(n: number) { this.limitCount = n; return this }
  range(from: number, to: number) { this.rangeBounds = [from, to]; return this }
  private exec() {
    const all = (this.db.tables[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)))
    let page = all
    if (this.rangeBounds) page = all.slice(this.rangeBounds[0], this.rangeBounds[1] + 1)
    if (this.limitCount !== null) page = page.slice(0, this.limitCount)
    return { data: page, count: this.countExact ? all.length : null, error: null }
  }
  async maybeSingle() { const r = this.exec(); return { data: r.data[0] ?? null, error: null } }
  then(resolve: any, reject: any) { return Promise.resolve(this.exec()).then(resolve, reject) }
}
class FakeDb {
  tables: Record<string, Row[]> = {}
  from(table: string) { return new FakeQuery(this, table) }
}

const E = 'escola-1'
function horarioDb() {
  const db = new FakeDb()
  db.tables = {
    turmas: [{ id: 't1', escola_id: E, nome: 'ESG-8-M-A', turma_codigo: 'ESG-8-M-A', sala: null, turno: 'M', ano_letivo: 2026, ano_letivo_id: 'ano1', curso_id: 'c1', classe_id: 'cl1' }],
    horario_versoes: [{ id: 'v-pub', escola_id: E, turma_id: 't1', status: 'publicada', publicado_em: '2026-11-30' }],
    escolas: [{ id: E, nome: 'Escola KLASSE', logo_url: null, provincia_codigo: null, municipio_codigo: null }],
    cursos: [{ id: 'c1', escola_id: E, nome: 'Iº Ciclo do Secundário' }],
    classes: [{ id: 'cl1', escola_id: E, nome: '8ª Classe' }],
    quadro_horarios: [
      { id: 'q1', escola_id: E, turma_id: 't1', versao_id: 'v-pub', slot_id: 's1', disciplina_id: 'd1', professor_id: 'prof1', sala_id: 'sala1', aula_conjunta_turma_id: null },
      { id: 'q2', escola_id: E, turma_id: 't1', versao_id: 'v-pub', slot_id: 's2', disciplina_id: 'd2', professor_id: null, sala_id: null, aula_conjunta_turma_id: 't2' },
    ],
    professores: [{ id: 'prof1', escola_id: E, profile_id: 'u-prof' }],
    profiles: [{ user_id: 'u-prof', nome: 'Maria dos Santos Lima' }],
    salas: [{ id: 'sala1', escola_id: E, nome: '12' }],
    horario_slots: [
      { id: 's1', escola_id: E, dia_semana: 1, inicio: '07:30', fim: '08:15' },
      { id: 's2', escola_id: E, dia_semana: 2, inicio: '07:30', fim: '08:15' },
    ],
    disciplinas_catalogo: [
      { id: 'd1', escola_id: E, nome: 'Matemática' },
      { id: 'd2', escola_id: E, nome: 'Português' },
    ],
  }
  return db
}

describe('horário publicado para impressão', () => {
  it('gera PDF no servidor sem React-PDF (pdf-lib institucional)', async () => {
    const { buffer, filename } = await renderHorarioTurmaPdfBuffer({
      supabase: horarioDb(), escolaId: E, turmaId: 't1',
    })
    assert.equal(buffer.subarray(0, 4).toString(), '%PDF')
    assert.match(filename, /^Horario_ESG-8-M-A\.pdf$/)
    const source = readFileSync(new URL('../../src/lib/horarios/renderHorarioTurmaPdf.tsx', import.meta.url), 'utf8')
    assert.ok(!source.includes('@react-pdf/renderer'), 'servidor não usa React-PDF')
    assert.ok(source.includes('createInstitutionalPdf'))
    // Horário publicado é documento oficial, com legenda e professor.
    assert.ok(source.includes('natureza: "oficial"'))
    assert.ok(source.includes('Legenda:'))
    assert.ok(source.includes('professor_id'))
  })

  it('abreviaturas únicas do nome canónico e nome curto do professor', () => {
    const siglas = abreviaturasDisciplinas(['Matemática', 'Física', 'Filosofia', 'Português'])
    assert.equal(siglas.get('Matemática'), 'MAT')
    assert.notEqual(siglas.get('Física'), siglas.get('Filosofia'))
    assert.ok(siglas.get('Física')!.startsWith('FÍS') || siglas.get('Filosofia')!.startsWith('FIL'))
    assert.equal(nomeCurtoProfessor('Maria dos Santos Lima'), 'Maria Lima')
    assert.equal(nomeCurtoProfessor(''), '')
    assert.equal(nomeCurtoProfessor(null), '')
  })
})

describe('mini-pauta nos pontos contextuais', () => {
  it('payload oficial só com o trimestre seleccionado, sem hash inventado', () => {
    const payload = buildMiniPautaPayload({
      documento: {
        escola: 'Escola KLASSE', logo: '', anoLectivo: '2026', professor: 'Prof. A',
        diretor: 'Dir. B', provincia: 'Benguela', municipio: 'Benguela',
        provinciaCodigo: 'AOBLA16', municipioCodigo: 'AOBLA1601',
      },
      turma: 'ESG-8-M-A', disciplina: 'Matemática', trimestre: 2,
      linhas: [{ id: 'a1', numero: 1, nome: 'Ana', mac1: 12, npt1: 14, mt1: 13 }],
      componentes: ['MAC', 'NPT'], notaCorte: 10, emissao: '19/12/2026',
    })
    assert.equal(payload.metadata.conferencia, false)
    assert.equal(payload.metadata.hash, '')
    assert.deepEqual(payload.metadata.trimestresAtivos, [2])
    assert.equal(payload.alunos[0].trim2.mt, 13)
    assert.equal(payload.alunos[0].trim1.mt, null)
    assert.equal(miniPautaFilename('ESG-8-M-A', 'Matemática', 2), 'MiniPauta_ESG-8-M-A_Matematica_2T.pdf')
  })

  it('MT: completo imprime (NPP incluído), incompleto fica em branco', () => {
    const base = {
      documento: null, turma: 'ESG-8-M-A', disciplina: 'Matemática', trimestre: 1 as const,
      componentes: ['MAC', 'NPP', 'NPT'],
      pesoPorTipo: { MAC: 1, NPP: 1, NPT: 1 }, mediaModo: 'legacy',
    }
    // Sem mt1 do leitor mas componentes completos: preview canónico.
    const completo = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 10, npt1: 14, mt1: null },
    ] })
    assert.equal(completo.alunos[0].trim1.mt, 12)
    assert.equal(completo.alunos[0].trim1.componentes?.NPP, 10)
    // mt1 do leitor manda, mesmo diferente do preview.
    const doLeitor = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 10, npt1: 14, mt1: 13 },
    ] })
    assert.equal(doLeitor.alunos[0].trim1.mt, 13)
    // Incompleto: branco honesto, sem média parcial inventada.
    const incompleto = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: null, npt1: 14, mt1: null },
    ] })
    assert.equal(incompleto.alunos[0].trim1.mt, null)
    // Isento nunca ganha MT.
    const isento = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 10, npt1: 14, mt1: 12, is_isento: true },
    ] })
    assert.equal(isento.alunos[0].trim1.mt, null)
  })

  it('MFD: três trimestres completos imprime, incompleto/diferido/isento em branco', () => {
    const base = {
      documento: null, turma: 'ESG-8-M-A', disciplina: 'Matemática', trimestre: 3 as const,
      componentes: ['MAC', 'NPP', 'NPT'],
      pesoPorTipo: { MAC: 1, NPP: 1, NPT: 1 }, mediaModo: 'legacy',
    }
    // MT seleccionado (T3) manda sobre o transportado: (12+14+13)/3 = 13.
    const completo = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 13, npt1: 14, mt1: 13, mt_trimestres: [12, 14, 9] },
    ] })
    assert.equal(completo.alunos[0].mfd, 13)
    // Trimestre em falta: branco honesto, sem média parcial.
    const incompleto = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 13, npt1: 14, mt1: 13, mt_trimestres: [12, null, 13] },
    ] })
    assert.equal(incompleto.alunos[0].mfd, null)
    // Sem transporte (leitor antigo): branco, nunca inventado.
    const semTransporte = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 13, npt1: 14, mt1: 13 },
    ] })
    assert.equal(semTransporte.alunos[0].mfd, null)
    // Diferido (classe de exame T3): MFD em branco.
    const diferido = buildMiniPautaPayload({ ...base, mediaModo: 'deferred', linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 13, npt1: 14, mt1: 13, mt_trimestres: [12, 14, 13] },
    ] })
    assert.equal(diferido.alunos[0].mfd, null)
    // Isento nunca ganha MFD.
    const isento = buildMiniPautaPayload({ ...base, linhas: [
      { id: 'a1', nome: 'Ana', mac1: 12, npp1: 13, npt1: 14, mt1: 13, mt_trimestres: [12, 14, 13], is_isento: true },
    ] })
    assert.equal(isento.alunos[0].mfd, null)
  })

  it('MT por trimestre do leitor: completo, incompleto e isento por trimestre', () => {
    const nota = (trimestre: number, tipo: string, valor: number | null, extra: object = {}) => ({
      valor, matricula_id: 'm1', avaliacoes: { trimestre, tipo }, ...extra,
    })
    const rows = [
      nota(1, 'MAC', 12), nota(1, 'NPP', 10), nota(1, 'NPT', 14),
      nota(2, 'MAC', 14), nota(2, 'NPT', 14),
      nota(3, 'MAC', 13, { is_isento: true }), nota(3, 'NPP', 13), nota(3, 'NPT', 13),
    ]
    const mts = calcularMtPorTrimestre(rows as any, () => ({
      componentesAtivos: ['MAC', 'NPP', 'NPT'],
      periodContract: false,
      averageMode: 'legacy',
      periodComponents: [] as any,
      pesoPorTipo: new Map([['MAC', 1], ['NPP', 1], ['NPT', 1]]),
    }))
    assert.deepEqual(mts.get('m1'), [12, null, null])
    // Transporte ligado nos leitores e nos pontos de download.
    const grid = readFileSync(new URL('../../src/app/api/secretaria/turmas/[id]/pauta-grid/route.ts', import.meta.url), 'utf8')
    assert.ok(grid.includes('mt_trimestres'), 'pauta-grid transporta MT dos trimestres')
    const professor = readFileSync(new URL('../../src/lib/professor/pauta-get.ts', import.meta.url), 'utf8')
    assert.ok(professor.includes('mt_trimestres'), 'leitor docente transporta MT dos trimestres')
    const workspace = readFileSync(new URL('../../src/components/academico/GradeEntryWorkspace.tsx', import.meta.url), 'utf8')
    assert.ok(workspace.includes('carregarMtTrimestresPedagogico'), 'DP carrega outros trimestres do mesmo leitor')
  })

  it('metadados canónicos: escola, território, professor atribuído e DP único', async () => {
    const db = new FakeDb()
    db.tables = {
      escolas: [{ id: E, nome: 'Colégio Zinga', logo_url: 'https://x/logo.png', provincia_codigo: 'AOBLA16', municipio_codigo: 'AOBLA1601' }],
      escola_users: [{ escola_id: E, user_id: 'u-dp', papel: 'diretor_pedagogico' }],
      turma_disciplinas: [{ id: 'td1', escola_id: E, professor_id: 'prof1' }],
      professores: [{ id: 'prof1', escola_id: E, profile_id: 'u-prof' }],
      profiles: [
        { user_id: 'u-dp', nome: 'Directora Pedagógica' },
        { user_id: 'u-prof', nome: 'Professor Um' },
      ],
    }
    const doc = await lerDocumentoMiniPauta(db, E, { turmaDisciplinaId: 'td1', anoLectivo: '2026' })
    assert.equal(doc.escola, 'Colégio Zinga')
    assert.equal(doc.provinciaCodigo, 'AOBLA16')
    assert.equal(doc.professor, 'Professor Um')
    assert.equal(doc.diretor, 'Directora Pedagógica')
  })

  it('sem território nem DP único, omite em vez de inventar', async () => {
    const db = new FakeDb()
    db.tables = {
      escolas: [{ id: E, nome: 'Escola KLASSE', logo_url: null, provincia_codigo: null, municipio_codigo: null }],
      escola_users: [
        { escola_id: E, user_id: 'u1', papel: 'diretor_pedagogico' },
        { escola_id: E, user_id: 'u2', papel: 'diretor_pedagogico' },
      ],
      profiles: [{ user_id: 'u1', nome: 'Um' }, { user_id: 'u2', nome: 'Dois' }],
    }
    const doc = await lerDocumentoMiniPauta(db, E, {})
    assert.equal(doc.provinciaCodigo, null)
    assert.equal(doc.diretor, '')
    assert.equal(doc.professor, '')
  })

  it('botão ligado em Lançar notas e no modal da turma; DG monta a mesma tela', () => {
    const workspace = readFileSync(new URL('../../src/components/academico/GradeEntryWorkspace.tsx', import.meta.url), 'utf8')
    assert.ok(workspace.includes('BaixarMiniPautaButton'))
    assert.ok(workspace.includes('Guarde as alterações antes de baixar a mini-pauta.'))
    const turma = readFileSync(new URL('../../src/components/secretaria/TurmaDetailClient.tsx', import.meta.url), 'utf8')
    assert.ok(turma.includes('BaixarMiniPautaButton'))
    const direccao = readFileSync(new URL('../../src/app/escola/[id]/direccao/page.tsx', import.meta.url), 'utf8')
    assert.ok(direccao.includes('contextoPortal="direcao-geral"'))
    const button = readFileSync(new URL('../../src/components/academico/BaixarMiniPautaButton.tsx', import.meta.url), 'utf8')
    assert.ok(button.includes('Baixar mini-pauta'))
    assert.ok(button.includes('gerarMiniPauta'), 'mesmo gerador canónico do professor')
  })
})
