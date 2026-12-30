import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { runBoletimBatch } from '../../src/lib/documentos/boletim-batch'
import { HorarioPdfError, renderHorarioTurmaPdfBuffer } from '../../src/lib/horarios/renderHorarioTurmaPdf'

/**
 * P0 parciais de geradores: boletins em lote, horário publicado e cache.
 * Comportamental com Supabase falso; a única guarda de texto é a do SW.
 */

type Row = Record<string, any>

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = []
  private orders: Array<{ column: string; ascending: boolean }> = []
  private limitCount: number | null = null
  private rangeBounds: [number, number] | null = null
  private countExact = false
  private insertRow: Row | null = null
  constructor(private db: FakeDb, private table: string) {}
  select(_c?: string, opts?: { count?: string }) { this.countExact = opts?.count === 'exact'; return this }
  insert(row: Row) { this.insertRow = row; return this }
  eq(col: string, val: any) { this.filters.push((r) => r[col] === val); return this }
  in(col: string, vals: any[]) { this.filters.push((r) => vals.includes(r[col])); return this }
  order(col: string, opts?: { ascending?: boolean }) { this.orders.push({ column: col, ascending: opts?.ascending !== false }); return this }
  limit(n: number) { this.limitCount = n; return this }
  range(from: number, to: number) { this.rangeBounds = [from, to]; return this }
  private rows() {
    let rows = (this.db.tables[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)))
    for (const o of [...this.orders].reverse()) {
      rows = [...rows].sort((a, b) => {
        const cmp = String(a[o.column] ?? '').localeCompare(String(b[o.column] ?? ''))
        return o.ascending ? cmp : -cmp
      })
    }
    return rows
  }
  private exec() {
    if (this.db.failTables.has(this.table)) return { data: null, count: null, error: { message: 'boom', code: 'XX000' } }
    if (this.insertRow) {
      if (this.db.failInsertFor.has(this.insertRow.aluno_id)) return { data: null, count: null, error: { message: 'insert boom', code: 'XX000' } }
      const row = { id: `doc-${this.db.tables[this.table].length + 1}`, ...this.insertRow }
      this.db.tables[this.table].push(row)
      return { data: row, count: null, error: null }
    }
    const all = this.rows()
    let page = all
    if (this.rangeBounds) page = all.slice(this.rangeBounds[0], this.rangeBounds[1] + 1)
    if (this.limitCount !== null) page = page.slice(0, this.limitCount)
    return { data: page, count: this.countExact ? all.length : null, error: null }
  }
  async maybeSingle() { const r = this.exec(); return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error } }
  async single() { const r = this.exec(); return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error } }
  then(resolve: any, reject: any) { return Promise.resolve(this.exec()).then(resolve, reject) }
}

class FakeDb {
  tables: Record<string, Row[]> = {}
  failTables = new Set<string>()
  failInsertFor = new Set<string>()
  deniedAccessFor = new Set<string>()
  rpcCalls: string[] = []
  from(table: string) { this.tables[table] ??= []; return new FakeQuery(this, table) }
  async rpc(name: string, args: Row) {
    this.rpcCalls.push(name)
    if (name === 'documento_individual_acesso') {
      return { data: { granted: !this.deniedAccessFor.has(args.p_aluno_id) }, error: null }
    }
    if (name === 'next_documento_numero') return { data: 42, error: null }
    return { data: null, error: { message: 'rpc desconhecida' } }
  }
}

const E = 'escola-1'; const T = 'turma-1'; const ANO = 'ano-1'
function boletimDb() {
  const db = new FakeDb()
  db.tables = {
    matriculas: [
      { id: 'm1', aluno_id: 'a1', status: 'ativo', escola_id: E, turma_id: T, session_id: ANO, alunos: { nome: 'Ana', nome_completo: 'Ana Manuel' } },
      { id: 'm2', aluno_id: 'a2', status: 'concluido', escola_id: E, turma_id: T, session_id: ANO, alunos: { nome: 'Bruno', nome_completo: 'Bruno José' } },
      { id: 'm3', aluno_id: 'a3', status: 'transferido', escola_id: E, turma_id: T, session_id: ANO, alunos: { nome: 'Carla' } },
    ],
    turma_disciplinas: [
      { id: 'td1', escola_id: E, turma_id: T, conta_para_media_med: true, curso_matriz: { disciplina_id: 'd1', disciplinas_catalogo: { nome: 'Matemática' } } },
      { id: 'td2', escola_id: E, turma_id: T, conta_para_media_med: false, curso_matriz: { disciplina_id: 'd2', disciplinas_catalogo: { nome: 'Música' } } },
    ],
    vw_boletim_por_matricula: [
      { matricula_id: 'm1', disciplina_id: 'd1', trimestre: 1, nota_final: 15, escola_id: E },
      { matricula_id: 'm1', disciplina_id: 'd1', trimestre: 2, nota_final: 16, escola_id: E },
      { matricula_id: 'm2', disciplina_id: 'd1', trimestre: 3, nota_final: 14, escola_id: E },
    ],
    documentos_emitidos: [],
  }
  return db
}
const batchInput = (db: FakeDb, alunosIds?: string[]) => ({
  supabase: db, escolaId: E, escolaNome: 'Colégio Zinga',
  turma: { id: T, nome: '10ª A', classeNome: '10ª', cursoNome: 'Ciências', anoLetivo: 2026 },
  anoLetivoId: ANO, alunosIds, userId: 'u1',
})

describe('boletim em lote', () => {
  it('emite boletim_trimestral em frequência e no fecho, com manifesto completo', async () => {
    const db = boletimDb()
    const { status, payload } = await runBoletimBatch(batchInput(db))
    assert.equal(status, 200)
    assert.equal(payload.ok, true)
    assert.equal(payload.total, 2)
    assert.equal(payload.snapshots.length, 2)
    assert.equal(db.tables.documentos_emitidos.length, 2)
    assert.ok(db.tables.documentos_emitidos.every((d) => d.tipo === 'boletim_trimestral'))
    const ana = payload.snapshots.find((s: Row) => s.aluno_id === 'a1')
    assert.equal(ana.escola_nome, 'Colégio Zinga')
    assert.equal(ana.disciplinas[0].t1, 15)
    assert.equal(ana.disciplinas[0].t2, 16)
    assert.equal(ana.resultado, null)
    const bruno = payload.snapshots.find((s: Row) => s.aluno_id === 'a2')
    assert.equal(bruno.resultado, 'Concluído')
  })

  it('acesso negado num aluno: pré-voo não emite nenhum', async () => {
    const db = boletimDb(); db.deniedAccessFor.add('a2')
    const { status, payload } = await runBoletimBatch(batchInput(db))
    assert.equal(status, 422)
    assert.equal(payload.failures[0].etapa, 'acesso')
    assert.equal(db.tables.documentos_emitidos.length, 0)
  })

  it('aluno seleccionado inelegível entra no manifesto, sem emissão', async () => {
    const db = boletimDb()
    const { status, payload } = await runBoletimBatch(batchInput(db, ['a1', 'a3']))
    assert.equal(status, 422)
    assert.ok(payload.failures.some((f: Row) => f.aluno_id === 'a3' && f.etapa === 'elegibilidade'))
    assert.equal(db.tables.documentos_emitidos.length, 0)
  })

  it('repetir o lote reutiliza os boletins já emitidos (idempotente)', async () => {
    const db = boletimDb()
    await runBoletimBatch(batchInput(db))
    const again = await runBoletimBatch(batchInput(db))
    assert.equal(again.status, 200)
    assert.equal(db.tables.documentos_emitidos.length, 2)
  })

  it('falha de emissão num aluno: 207 com manifesto, outro preparado', async () => {
    const db = boletimDb(); db.failInsertFor.add('a2')
    const { status, payload } = await runBoletimBatch(batchInput(db))
    assert.equal(status, 207)
    assert.equal(payload.ok, false)
    assert.equal(payload.preparados, 1)
    assert.equal(payload.failures[0].etapa, 'emissao')
  })

  it('erro de consulta é 503, nunca lista parcial', async () => {
    const db = boletimDb(); db.failTables.add('matriculas')
    const { status } = await runBoletimBatch(batchInput(db))
    assert.equal(status, 503)
  })
})

function horarioDb() {
  const db = new FakeDb()
  db.tables = {
    turmas: [{ id: T, escola_id: E, nome: '10ª A', turma_codigo: '10A', sala: 'S1', turno: 'Manhã', ano_letivo: 2026, ano_letivo_id: ANO, curso_id: 'c1', classe_id: 'cl1' }],
    horario_versoes: [
      { id: 'v-pub', escola_id: E, turma_id: T, status: 'publicada', publicado_em: '2026-01-01' },
      { id: 'v-draft', escola_id: E, turma_id: T, status: 'draft', publicado_em: null },
      { id: 'v-outra', escola_id: E, turma_id: 'turma-2', status: 'publicada', publicado_em: '2026-01-01' },
    ],
    escolas: [{ id: E, nome: 'Colégio Zinga' }],
    cursos: [{ id: 'c1', escola_id: E, nome: 'Ciências' }],
    classes: [{ id: 'cl1', escola_id: E, nome: '10ª' }],
    quadro_horarios: [{ id: 'q1', escola_id: E, turma_id: T, versao_id: 'v-pub', slot_id: 's1', disciplina_id: 'd1' }],
    horario_slots: [{ id: 's1', escola_id: E, dia_semana: 1, inicio: '07:00', fim: '07:45' }],
    disciplinas_catalogo: [{ id: 'd1', escola_id: E, nome: 'Matemática' }],
  }
  return db
}

describe('horário publicado', () => {
  it('versão publicada gera PDF real', async () => {
    const { buffer, filename } = await renderHorarioTurmaPdfBuffer({ supabase: horarioDb(), escolaId: E, turmaId: T, versaoId: 'v-pub', anoLetivoId: ANO })
    assert.equal(buffer.subarray(0, 5).toString(), '%PDF-')
    assert.match(filename, /Horario_/)
  })
  it('rascunho pedido é recusado 409, sem cair para outra versão', async () => {
    await assert.rejects(
      renderHorarioTurmaPdfBuffer({ supabase: horarioDb(), escolaId: E, turmaId: T, versaoId: 'v-draft' }),
      (e: any) => e instanceof HorarioPdfError && e.status === 409,
    )
  })
  it('versão de outra turma é recusada 409', async () => {
    await assert.rejects(
      renderHorarioTurmaPdfBuffer({ supabase: horarioDb(), escolaId: E, turmaId: T, versaoId: 'v-outra' }),
      (e: any) => e instanceof HorarioPdfError && e.status === 409,
    )
  })
  it('ano divergente é recusado 409', async () => {
    await assert.rejects(
      renderHorarioTurmaPdfBuffer({ supabase: horarioDb(), escolaId: E, turmaId: T, anoLetivoId: 'ano-errado' }),
      (e: any) => e instanceof HorarioPdfError && e.status === 409,
    )
  })
  it('erro de consulta é 503 sem mensagem crua', async () => {
    const db = horarioDb(); db.failTables.add('horario_versoes')
    await assert.rejects(
      renderHorarioTurmaPdfBuffer({ supabase: db, escolaId: E, turmaId: T }),
      (e: any) => e instanceof HorarioPdfError && e.status === 503 && !e.message.includes('boom'),
    )
  })
})

describe('cache autenticado (guarda de texto do SW)', () => {
  it('nenhuma rota /api/ é servida de cache partilhada', () => {
    const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
    assert.match(sw, /startsWith\("\/api\/"\)/)
    assert.doesNotMatch(sw, /stale-while-revalidate|isStudentOrPublicData/)
    assert.match(sw, /klasse-data-v4/)
  })
})
