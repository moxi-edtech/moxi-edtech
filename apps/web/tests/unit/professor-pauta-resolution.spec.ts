import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { classifyPautaRefusal } from '../../src/lib/professor/pauta-resolution'
import { selectPublishedOfferings, selectTeacherCanonicalAssignments } from '../../src/lib/professor/select-canonical-assignments'
import { readTeacherAssignments } from '../../src/lib/professor/read-teacher-assignments'
import { handleProfessorPautaGet } from '../../src/lib/professor/pauta-get'

/**
 * Testes comportamentais do GET da pauta com Supabase falso: executam o
 * handler real (contexto académico, resolvedor canónico, classificação de
 * recusa e leitor oficial) contra tabelas em memória. Nenhum cenário é
 * provado por presença de strings no código-fonte; a única guarda de texto
 * é a do Service Worker, assinalada como guarda.
 */

const E1 = '11111111-1111-4111-8111-111111111111'
const E2 = '22222222-2222-4222-8222-222222222222'
const A1 = '33333333-3333-4333-8333-333333333333'
const A0 = '44444444-4444-4444-8444-444444444444'
const CUR1 = '55555555-5555-4555-8555-555555555555'
const CUR_OLD = '66666666-6666-4666-8666-666666666666'
const CUR_DRAFT = '77777777-7777-4777-8777-777777777777'
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const T2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const T3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const T_OUTRA_ESCOLA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9'
const D1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const D2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const M1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const M2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'
const TD1 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
const TD2 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2'
const TD3 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3'

type Row = Record<string, any>

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = []
  private orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }> = []
  private limitCount: number | null = null
  private rangeBounds: [number, number] | null = null
  private countExact = false
  constructor(private db: FakeDb, private table: string) {}
  select(_columns?: string, opts?: { count?: string }) {
    this.countExact = opts?.count === 'exact'
    return this
  }
  private field(row: Row, column: string) {
    return column.split('.').reduce<any>((acc, part) => acc?.[part], row)
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => this.field(row, column) === value)
    return this
  }
  neq(column: string, value: unknown) {
    this.filters.push((row) => this.field(row, column) !== value)
    return this
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(this.field(row, column)))
    return this
  }
  order(column: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({ column, ascending: opts?.ascending ?? true, nullsFirst: opts?.nullsFirst })
    return this
  }
  limit(count: number) { this.limitCount = count; return this }
  range(from: number, to: number) { this.rangeBounds = [from, to]; return this }
  private execute() {
    const failure = this.db.failures.get(this.table)
    if (failure) return { data: null, count: null, error: failure }
    let rows = (this.db.tables[this.table] ?? []).filter((row) => this.filters.every((f) => f(row)))
    const count = this.countExact ? rows.length : null
    for (const order of [...this.orders].reverse()) {
      rows = [...rows].sort((a, b) => {
        const av = this.field(a, order.column); const bv = this.field(b, order.column)
        if (av == null && bv == null) return 0
        if (av == null) return order.nullsFirst ? -1 : 1
        if (bv == null) return order.nullsFirst ? 1 : -1
        const cmp = av < bv ? -1 : av > bv ? 1 : 0
        return order.ascending ? cmp : -cmp
      })
    }
    if (this.rangeBounds) rows = rows.slice(this.rangeBounds[0], this.rangeBounds[1] + 1)
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount)
    return { data: rows, count, error: null }
  }
  async maybeSingle() {
    const { data, error } = this.execute()
    if (error) return { data: null, error }
    if (!data || data.length === 0) return { data: null, error: null }
    if (data.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
    return { data: data[0], error: null }
  }
  then(resolve: (value: any) => void, reject?: (reason: any) => void) {
    return Promise.resolve(this.execute()).then(resolve, reject)
  }
}

class FakeDb {
  tables: Record<string, Row[]> = {}
  failures = new Map<string, { code: string; message: string }>()
  user: { id: string } | null = null
  accessEscolas = new Set<string>()
  regime: Row = { escala: 'quantitativa_secundario' }
  auth = {
    getUser: async () => ({ data: { user: this.user }, error: null }),
  }
  from(table: string) { return new FakeQuery(this, table) }
  async rpc(name: string, args?: Row) {
    if (name === 'has_access_to_escola_fast') return { data: this.accessEscolas.has(args?.p_escola_id), error: null }
    if (name === 'get_my_escola_id') return { data: [...this.accessEscolas][0] ?? null, error: null }
    if (name === 'resolve_regime_academico') return { data: this.regime, error: null }
    return { data: null, error: { code: 'PGRST202', message: `rpc ${name} não simulada` } }
  }
}

let userSeq = 0
function makeDb(mutate?: (db: FakeDb) => void) {
  const db = new FakeDb()
  const userId = `user-${++userSeq}`
  db.user = { id: userId }
  db.accessEscolas.add(E1)
  const turma = (id: string, escola = E1) => ({
    id, escola_id: escola, nome: id, curso_id: 'curso-1', classe_id: 'classe-10',
    ano_letivo: 2026, ano_letivo_id: A1, session_id: A1, status_fecho: null, status_validacao: 'ativo',
  })
  db.tables = {
    anos_letivos: [
      { id: A1, escola_id: E1, ano: 2026, data_inicio: '2026-02-01', data_fim: '2026-12-15', ativo: true },
      { id: A0, escola_id: E1, ano: 2025, data_inicio: '2025-02-01', data_fim: '2025-12-15', ativo: false },
    ],
    turmas: [turma(T1), turma(T2), turma(T3), turma(T_OUTRA_ESCOLA, E2)],
    professores: [
      { id: 'prof-1', profile_id: userId, escola_id: E1 },
      { id: 'prof-2', profile_id: 'outro-user', escola_id: E1 },
    ],
    curso_curriculos: [
      { id: CUR1, escola_id: E1, ano_letivo_id: A1, status: 'published' },
      { id: CUR_OLD, escola_id: E1, ano_letivo_id: A0, status: 'published' },
      { id: CUR_DRAFT, escola_id: E1, ano_letivo_id: A1, status: 'draft' },
    ],
    curso_matriz: [
      { id: M1, escola_id: E1, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: D1, curso_curriculo_id: CUR1, ativo: true, avaliacao_mode: null, avaliacao_modelo_id: null, avaliacao_disciplina_id: null },
    ],
    turma_disciplinas: [
      { id: TD1, escola_id: E1, turma_id: T1, curso_matriz_id: M1, professor_id: 'prof-1', avaliacao_modelo_snapshot: null },
    ],
    disciplinas_catalogo: [
      { id: D1, escola_id: E1, nome: 'Matemática' },
      { id: D2, escola_id: E1, nome: 'Física' },
    ],
    configuracoes_escola: [
      { escola_id: E1, avaliacao_config: [
        { code: 'MAC', peso: 1, ativo: true },
        { code: 'NPP', peso: 1, ativo: true },
        { code: 'NPT', peso: 1, ativo: true },
      ], modelo_avaliacao: null },
    ],
    matriculas: [
      { id: 'mat-1', escola_id: E1, turma_id: T1, session_id: A1, ativo: true, aluno_id: 'aluno-1', numero_chamada: 1,
        alunos: { id: 'aluno-1', nome: 'Ana', profile_id: null, profiles: null } },
      { id: 'mat-2', escola_id: E1, turma_id: T1, session_id: A1, ativo: true, aluno_id: 'aluno-2', numero_chamada: 2,
        alunos: { id: 'aluno-2', nome: 'Bruno', profile_id: null, profiles: null } },
    ],
    notas: [
      { id: 'n1', escola_id: E1, matricula_id: 'mat-1', valor: 14, is_isento: false, updated_at: null,
        avaliacoes: { trimestre: 1, turma_disciplina_id: TD1, tipo: 'MAC', nome: 'MAC', peso: 1, ano_letivo: 2026 } },
      { id: 'n2', escola_id: E1, matricula_id: 'mat-1', valor: 12, is_isento: false, updated_at: null,
        avaliacoes: { trimestre: 1, turma_disciplina_id: TD1, tipo: 'NPP', nome: 'NPP', peso: 1, ano_letivo: 2026 } },
      { id: 'n3', escola_id: E1, matricula_id: 'mat-1', valor: 16, is_isento: false, updated_at: null,
        avaliacoes: { trimestre: 1, turma_disciplina_id: TD1, tipo: 'NPT', nome: 'NPT', peso: 1, ano_letivo: 2026 } },
    ],
    escolas: [{ id: E1, nome: 'Colégio Zinga', logo_url: 'https://example.invalid/logo.png' }],
    profiles: [
      { user_id: userId, nome: 'Professora Marta' },
      { user_id: 'diretor-user', nome: 'Director Paulo' },
    ],
    escola_users: [{ escola_id: E1, user_id: 'diretor-user', papel: 'diretor_pedagogico' }],
  }
  mutate?.(db)
  return db
}

const reported404: string[] = []
function get(db: FakeDb, params: Record<string, string>) {
  const url = new URL('http://localhost/api/professor/pauta')
  for (const [key, value] of Object.entries({ escola_id: E1, turmaId: T1, disciplinaId: D1, ...params })) {
    url.searchParams.set(key, value)
  }
  return handleProfessorPautaGet(new Request(url), {
    supabase: db as any,
    reportProfessor404: (escolaId, route, response) => {
      reported404.push(`${escolaId}:${route}`)
      return response
    },
  })
}

describe('Pauta docente: GET comportamental com mock', () => {
  it('professor correctamente atribuído: 200 com notas e headers sem cache', async () => {
    const res = await get(makeDb(), { detalhado: '1', trimestre: '1' })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    assert.equal(res.headers.get('x-klasse-grade-max'), '20')
    const payload = await res.json()
    assert.equal(payload.length, 2)
    assert.deepEqual(
      { nome: payload[0].nome, mac: payload[0].mac, npp: payload[0].npp, npt: payload[0].npt, mt: payload[0].mt },
      { nome: 'Ana', mac: 14, npp: 12, npt: 16, mt: 14 },
    )
    assert.equal(payload[1].mt, null)
  })

  it('download da mini-pauta: conteúdo por trimestre a partir da mesma pauta', async () => {
    const res = await get(makeDb(), {})
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    const payload = await res.json()
    assert.deepEqual(payload[0].notas, { t1: 14, t2: null, t3: null })
    assert.equal(payload[0].nome, 'Ana')
  })

  it('metadados institucionais canónicos nos headers, sem invenção', async () => {
    const res = await get(makeDb(), { detalhado: '1', trimestre: '1' })
    assert.equal(res.status, 200)
    assert.equal(decodeURIComponent(res.headers.get('x-klasse-escola-nome') ?? ''), 'Colégio Zinga')
    assert.equal(decodeURIComponent(res.headers.get('x-klasse-professor-nome') ?? ''), 'Professora Marta')
    assert.equal(decodeURIComponent(res.headers.get('x-klasse-diretor-pedagogico-nome') ?? ''), 'Director Paulo')
    assert.ok(decodeURIComponent(res.headers.get('x-klasse-ano-lectivo') ?? '').includes('2026'))
  })

  it('turma com 60 alunos: roster e notas completos, sem limite de 50', async () => {
    const db = makeDb((d) => {
      for (let i = 3; i <= 60; i++) {
        d.tables.matriculas.push({ id: `mat-${i}`, escola_id: E1, turma_id: T1, session_id: A1, ativo: true,
          aluno_id: `aluno-${i}`, numero_chamada: i,
          alunos: { id: `aluno-${i}`, nome: `Aluno ${String(i).padStart(2, '0')}`, profile_id: null, profiles: null } })
        d.tables.notas.push({ id: `n60-${i}`, escola_id: E1, matricula_id: `mat-${i}`, valor: 10, is_isento: i === 60, updated_at: null,
          avaliacoes: { trimestre: 1, turma_disciplina_id: TD1, tipo: 'MAC', nome: 'MAC', peso: 1, ano_letivo: 2026 } })
      }
    })
    const res = await get(db, { detalhado: '1', trimestre: '1' })
    assert.equal(res.status, 200)
    const payload = await res.json()
    assert.equal(payload.length, 60)
    assert.equal(new Set(payload.map((row: any) => row.matricula_id)).size, 60)
    assert.equal(payload[59].numero_chamada, 60)
    assert.equal(payload[59].mac, 10)
    assert.equal(payload[59].is_isento, true)
    assert.equal(payload[0].is_isento, false)
  })

  it('professor sem atribuição (vínculo de outro): 403, não 404', async () => {
    const db = makeDb((d) => { d.tables.turma_disciplinas[0].professor_id = 'prof-2' })
    const res = await get(db, {})
    assert.equal(res.status, 403)
    assert.match((await res.json()).error, /não atribuído/)
  })

  it('atribuição revogada (professor removido): 403', async () => {
    const db = makeDb((d) => { d.tables.turma_disciplinas[0].professor_id = null })
    assert.equal((await get(db, {})).status, 403)
  })

  it('turma inexistente: 404 sem fuga de dados', async () => {
    const res = await get(makeDb(), { turmaId: '99999999-9999-4999-8999-999999999999' })
    assert.equal(res.status, 404)
    const body = await res.json()
    assert.ok(!JSON.stringify(body).includes('Ana'))
  })

  it('cross-tenant: turma de outra escola 404; escola sem acesso 404', async () => {
    assert.equal((await get(makeDb(), { turmaId: T_OUTRA_ESCOLA })).status, 404)
    assert.equal((await get(makeDb(), { escola_id: E2, turmaId: T_OUTRA_ESCOLA })).status, 404)
  })

  it('disciplina sem vínculo publicado na turma: 404', async () => {
    const res = await get(makeDb(), { disciplinaId: D2 })
    assert.equal(res.status, 404)
    assert.match((await res.json()).error, /não atribuída à turma/)
    assert.ok(reported404.some((entry) => entry.endsWith(':/api/professor/pauta')))
  })

  it('múltiplas versões: só a publicada do ano resolve; antiga/rascunho sozinhas dão 404', async () => {
    const extra = (d: FakeDb) => {
      d.tables.curso_matriz.push(
        { id: 'm-old', escola_id: E1, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: D1, curso_curriculo_id: CUR_OLD, ativo: true },
        { id: 'm-draft', escola_id: E1, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: D1, curso_curriculo_id: CUR_DRAFT, ativo: true },
      )
      d.tables.turma_disciplinas.push(
        { id: 'td-old', escola_id: E1, turma_id: T1, curso_matriz_id: 'm-old', professor_id: 'prof-1' },
        { id: 'td-draft', escola_id: E1, turma_id: T1, curso_matriz_id: 'm-draft', professor_id: 'prof-1' },
      )
    }
    assert.equal((await get(makeDb(extra), {})).status, 200)
    const onlyOld = makeDb((d) => {
      extra(d)
      d.tables.turma_disciplinas = d.tables.turma_disciplinas.filter((row) => row.id !== TD1)
    })
    assert.equal((await get(onlyOld, {})).status, 404)
  })

  it('dois vínculos publicados para a mesma disciplina: 409 ambíguo', async () => {
    const db = makeDb((d) => {
      d.tables.curso_matriz.push({ id: M2, escola_id: E1, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: D1, curso_curriculo_id: CUR1, ativo: true })
      d.tables.turma_disciplinas.push({ id: TD2, escola_id: E1, turma_id: T1, curso_matriz_id: M2, professor_id: 'prof-1' })
    })
    assert.equal((await get(db, {})).status, 409)
  })

  it('aulas conjuntas: 3 turmas resolvem cada uma pela sua atribuição', async () => {
    const db = makeDb((d) => {
      d.tables.turma_disciplinas.push(
        { id: TD2, escola_id: E1, turma_id: T2, curso_matriz_id: M1, professor_id: 'prof-1', avaliacao_modelo_snapshot: null },
        { id: TD3, escola_id: E1, turma_id: T3, curso_matriz_id: M1, professor_id: 'prof-1', avaliacao_modelo_snapshot: null },
      )
      for (const turmaId of [T2, T3]) {
        d.tables.matriculas.push({ id: `mat-${turmaId}`, escola_id: E1, turma_id: turmaId, session_id: A1, ativo: true,
          aluno_id: 'aluno-x', numero_chamada: 1, alunos: { id: 'aluno-x', nome: 'Carla', profile_id: null, profiles: null } })
      }
    })
    for (const turmaId of [T1, T2, T3]) {
      assert.equal((await get(db, { turmaId })).status, 200, turmaId)
    }
    const { items } = await readTeacherAssignments(db as any, db.user!.id, { escolaId: E1, anoLetivoId: A1 })
    assert.deepEqual(items.map((i) => i.turma.id).sort(), [T1, T2, T3].sort())
  })

  it('ano lectivo incorrecto: 409 CROSS_YEAR, nunca pauta de outro ano', async () => {
    const res = await get(makeDb(), { ano_letivo_id: A0 })
    assert.equal(res.status, 409)
    assert.equal((await res.json()).error, 'CROSS_YEAR_ENTITY_MISMATCH')
  })

  it('erro PostgREST nunca vira 404 nem expõe mensagem crua', async () => {
    for (const table of ['curso_curriculos', 'matriculas', 'notas', 'turmas']) {
      const db = makeDb((d) => d.failures.set(table, { code: 'XX000', message: 'segredo interno da base' }))
      const res = await get(db, {})
      assert.equal(res.status, 503, table)
      assert.ok(!(await res.text()).includes('segredo interno'), table)
    }
  })

  it('contagem exacta: truncagem na classificação é 503, nunca falso 403/404', async () => {
    const db = makeDb((d) => {
      d.tables.turma_disciplinas[0].professor_id = 'prof-2'
      for (let i = 0; i < 1001; i++) {
        d.tables.curso_matriz.push({ id: `m-extra-${i}`, escola_id: E1, curso_id: 'curso-1', classe_id: 'classe-10',
          disciplina_id: D1, curso_curriculo_id: CUR1, ativo: true })
      }
    })
    assert.equal((await get(db, {})).status, 503)
  })

  it('consistência selector↔leitor executando os dois caminhos', async () => {
    const db = makeDb((d) => {
      d.tables.curso_matriz.push({ id: M2, escola_id: E1, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: D2, curso_curriculo_id: CUR1, ativo: true })
      d.tables.turma_disciplinas.push({ id: TD2, escola_id: E1, turma_id: T1, curso_matriz_id: M2, professor_id: 'prof-2' })
    })
    const { items } = await readTeacherAssignments(db as any, db.user!.id, { escolaId: E1, anoLetivoId: A1 })
    assert.deepEqual(items.map((i) => i.turma_disciplina_id), [TD1])
    for (const item of items) {
      assert.equal((await get(db, { turmaId: item.turma.id, disciplinaId: item.disciplina.id })).status, 200)
    }
    // O que o selector não lista, o leitor recusa com a mesma semântica.
    assert.equal((await get(db, { disciplinaId: D2 })).status, 403)
  })
})

describe('Pauta docente: classificação unitária', () => {
  const turma = { id: T1, curso_id: 'curso-1', classe_id: 'classe-10' }
  const published = new Set([CUR1])
  const matrix = (id: string, curriculo: string, disciplina = D1) => ({
    id, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: disciplina,
    curso_curriculo_id: curriculo, ativo: true,
  })
  const link = (id: string, turma_id: string, curso_matriz_id: string) => ({ id, turma_id, curso_matriz_id })

  it('vínculos publicados: só matriz activa publicada do ano, sem professor transportado', () => {
    const found = selectPublishedOfferings({
      turma, disciplinaId: D1, publishedCurriculumIds: published,
      matrices: [matrix(M1, CUR1), matrix('m-old', CUR_OLD), { ...matrix(M2, CUR1), ativo: false }],
      links: [link(TD1, T1, M1), link(TD2, T1, 'm-old'), link(TD3, T1, M2)],
    })
    assert.deepEqual(found, [{ turma_disciplina_id: TD1, curso_matriz_id: M1 }])
    assert.equal(classifyPautaRefusal({ offerings: found }).kind, 'sem-atribuicao')
    assert.equal(classifyPautaRefusal({ offerings: [] }).kind, 'disciplina-nao-vinculada')
    assert.equal(classifyPautaRefusal({
      offerings: [...found, { turma_disciplina_id: TD2, curso_matriz_id: M2 }],
    }).kind, 'vinculo-ambiguo')
  })

  it('selector canónico e predicado partilham a mesma regra de vínculo', () => {
    const items = selectTeacherCanonicalAssignments({
      professorId: 'prof-1',
      classes: [{ id: T1, nome: '10ª A', curso_id: 'curso-1', classe_id: 'classe-10', status_fecho: null }],
      links: [
        { id: TD1, turma_id: T1, curso_matriz_id: M1, professor_id: 'prof-1' },
        { id: TD2, turma_id: T1, curso_matriz_id: M2, professor_id: 'prof-1' },
      ],
      matrices: [matrix(M1, CUR1), { ...matrix(M2, CUR1), disciplina_id: D2, ativo: false }],
      subjects: [{ id: D1, nome: 'Matemática' }, { id: D2, nome: 'Física' }],
      publishedCurriculumIds: published,
    })
    assert.deepEqual(items.map((i) => i.turma_disciplina_id), [TD1])
  })
})

describe('Pauta docente: guarda do Service Worker (texto, não cenário)', () => {
  it('endpoints académicos do professor são network-only', () => {
    const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
    assert.ok(sw.includes('url.pathname.startsWith("/api/")'))
    assert.ok(!sw.includes('PROFESSOR_CACHED_ENDPOINTS'))
    assert.ok(sw.includes('klasse-data-v4'))
  })
})
