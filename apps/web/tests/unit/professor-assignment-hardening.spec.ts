import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { selectTeacherAgendaRows } from '../../src/lib/professor/select-agenda-rows'
import { reconcileMissingTeachers } from '../../src/lib/horarios/reconcile-missing-teachers'
import { selectTeacherCanonicalAssignments } from '../../src/lib/professor/select-canonical-assignments'
import { buildTeacherAssignmentCandidates } from '../../src/lib/professores/assignment-candidates'

const turma = (id: string, classe_id: string) => ({
  id, nome: id, turno: 'M', curso_id: 'curso-escola', classe_id,
})
const matrix = (id: string, courseYear: string, classe_id: string) => ({
  id, curso_curriculo_id: courseYear, curso_id: 'curso-escola',
  classe_id, ativo: true,
})
const offer = (turma_id: string, curso_matriz_id: string, professor_id: string | null = null) => ({
  turma_id, curso_matriz_id, professor_id,
})
const base = {
  turmas: [turma('5-M-A', '5'), turma('8-T-A', '8'), turma('9-M-A', '9')],
  currentPublishedCurriculoIds: ['pub-5', 'pub-8', 'pub-9'],
  matrizes: [matrix('bio-5', 'pub-5', '5'), matrix('bio-8', 'pub-8', '8'), matrix('bio-9', 'pub-9', '9')],
  ofertas: [offer('5-M-A', 'bio-5'), offer('8-T-A', 'bio-8'), offer('9-M-A', 'bio-9')],
  links: [] as Array<{ turma_id: string; professor_id: string | null }>,
}

describe('Professor: atribuição múltipla por ano e versão curricular', () => {
  it('oferece a mesma disciplina nas 5ª, 8ª e 9ª classes, mantendo as matrizes corretas', () => {
    const result = buildTeacherAssignmentCandidates(base)
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.deepEqual(result.items.map((x) => [x.turma_id, x.curso_matriz_id]), [
      ['5-M-A', 'bio-5'], ['8-T-A', 'bio-8'], ['9-M-A', 'bio-9'],
    ])
  })

  it('não reaproveita versões antigas, draft ou matrizes de outras classes', () => {
    const result = buildTeacherAssignmentCandidates({
      ...base,
      matrizes: [
        ...base.matrizes,
        matrix('old-5', 'pub-2025', '5'),
        matrix('draft-8', 'draft-2026', '8'),
        matrix('wrong-class', 'pub-5', '9'),
      ],
      ofertas: [
        ...base.ofertas,
        offer('5-M-A', 'old-5'),
        offer('8-T-A', 'draft-8'),
        offer('5-M-A', 'wrong-class'),
      ],
    })
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.items.length, 3)
    assert.equal(result.items[0].curso_matriz_id, 'bio-5')
  })

  it('marca atribuições existentes como ocupadas, inclusive em vínculo partilhado', () => {
    const result = buildTeacherAssignmentCandidates({
      ...base,
      ofertas: [
        offer('5-M-A', 'bio-5', 'docente-outro'),
        offer('8-T-A', 'bio-8'),
        offer('9-M-A', 'bio-9'),
      ],
      links: [{ turma_id: '8-T-A', professor_id: 'outro-partilhado' }],
    })
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.items[0].professor_id, 'docente-outro')
    assert.equal(result.items[1].professor_id, 'outro-partilhado')
    assert.equal(result.items[2].professor_id, null)
  })

  it('não escolhe arbitrariamente quando duas matrizes publicadas disputam a mesma turma', () => {
    const result = buildTeacherAssignmentCandidates({
      ...base,
      matrizes: [...base.matrizes, matrix('bio-5-duplicate', 'pub-5', '5')],
      ofertas: [...base.ofertas, offer('5-M-A', 'bio-5-duplicate')],
    })
    assert.deepEqual(result, { ok: false, reason: 'DUPLICATE_PUBLISHED_OFFERING' })
  })
})

const migration = readFileSync(new URL('../../../../supabase/migrations/20271117110000_assign_professor_multiplas_turmas.sql', import.meta.url), 'utf8')

describe('RPC: contratos de segurança antes da homologação Postgres', () => {
  it('serializa chamadas individuais e em lote com a MESMA chave da escola', () => {
    const key = /hashtextextended\('klasse:teacher-assign:' \|\| p_escola_id::text, 0\)/g
    assert.equal([...migration.matchAll(key)].length, 2)
    assert.match(migration, /FOR UPDATE OF td/)
  })
  it('não substitui vínculo existente e torna o upsert condicional', () => {
    assert.match(migration, /ASSIGN_PROF_ALREADY_ASSIGNED/)
    assert.match(migration, /ON CONFLICT ON CONSTRAINT uq_tdp_unique_escola/)
    assert.match(migration, /WHERE public\.turma_disciplinas_professores\.professor_id = EXCLUDED\.professor_id/)
    assert.doesNotMatch(migration, /DO UPDATE SET\s+professor_id = EXCLUDED\.professor_id/)
  })
  it('confere publicação e ano escolar na RPC, não apenas no browser', () => {
    assert.match(migration, /tu\.session_id = v_ano_id/)
    assert.match(migration, /cc\.status = 'published'/)
    assert.match(migration, /cc\.ano_letivo_id = v_ano_id/)
    assert.match(migration, /GROUP BY td\.turma_id, cm\.disciplina_id/)
    assert.match(migration, /v_carga_atual \+ v_carga_nova > v_carga_maxima/)
  })
  it('confere horários publicados entre turmas por dia e intervalo sobreposto', () => {
    assert.match(migration, /ov\.status = 'publicada'/)
    assert.match(migration, /os\.dia_semana = ts\.dia_semana/)
    assert.match(migration, /os\.inicio < ts\.fim AND ts\.inicio < os\.fim/)
  })
  it('autorização da Secretaria existe no DB sem conceder direito anónimo', () => {
    assert.match(migration, /'secretaria'/)
    assert.match(migration, /REVOKE ALL ON FUNCTION public\.assign_professor_turmas_disciplina_batch/)
  })
})

const portalAssignmentsRoute = readFileSync(
  new URL('../../src/lib/professor/read-teacher-assignments.ts', import.meta.url), 'utf8',
)
describe('Portal do Professor: matriz do ano selecionado', () => {
  it('não converte uma ligação histórica em matriz atual por ordenação de UUID', () => {
    assert.match(portalAssignmentsRoute, /\.eq\('ano_letivo_id', academicContext\.anoLetivoId\)/)
    assert.match(portalAssignmentsRoute, /\.eq\('status', 'published'\)/)
    assert.match(portalAssignmentsRoute, /publishedCurriculoSet\.has\(row\.curso_curriculo_id\)/)
    assert.match(portalAssignmentsRoute, /canonicalByKey\.has\(/)
    assert.match(portalAssignmentsRoute, /\.in\('curso_curriculo_id', publishedCurriculoIds\)/)
  })
})

describe('Agenda: regressão da aula fantasma e reconciliação de docentes', () => {
  const versions = new Map([['v-current', '8-A']])
  const allowed = new Map([['8-A:quimica', true]])
  const current = { turma_id: '8-A', disciplina_id: 'quimica', versao_id: 'v-current', professor_id: 'teacher' }
  it('exclui a aula publicada de 2025, tempo sem professor, outro docente e versão de outra turma', () => {
    assert.deepEqual(selectTeacherAgendaRows([
      { ...current, turma_id: '10-A-2025', versao_id: 'v-old' },
      { ...current, professor_id: null },
      { ...current, professor_id: 'other' },
      { ...current, turma_id: '9-A' },
      { ...current, disciplina_id: 'historia' },
      { ...current, turma_id: null },
      current,
    ], versions, allowed, 'teacher'), [current])
  })
  it('não inventa uma aula quando o docente está atribuído mas ainda não foi agendado', () => {
    assert.deepEqual(selectTeacherAgendaRows([{ ...current, professor_id: null }], versions, allowed, 'teacher'), [])
  })
  it('preenche apenas tempos vazios com fontes concordantes, preservando salas, tempos e outros docentes', () => {
    const rows = [
      { slot_id: '1', disciplina_id: 'quimica', professor_id: null, sala_id: 'sala1' },
      { slot_id: '2', disciplina_id: 'quimica', professor_id: 'other', sala_id: null },
      { slot_id: '3', disciplina_id: 'historia', professor_id: null, sala_id: null },
      { slot_id: '4', disciplina_id: 'matematica', professor_id: null, sala_id: null },
      { slot_id: '5', disciplina_id: 'biologia', professor_id: null, sala_id: null },
    ]
    const owners = [
      { disciplina_id: 'quimica', canonical: 'teacher', legacy: 'teacher' },
      { disciplina_id: 'historia', canonical: 'teacher', legacy: 'other' },
      { disciplina_id: 'matematica', canonical: 'teacher', legacy: 'teacher' },
      { disciplina_id: 'matematica', canonical: 'other', legacy: 'other' },
      { disciplina_id: 'biologia', canonical: null, legacy: 'teacher' },
    ]
    const result = reconcileMissingTeachers(rows, owners)
    assert.equal(result.filled, 1)
    assert.deepEqual(result.items, [{ ...rows[0], professor_id: 'teacher' }, ...rows.slice(1)])
    assert.equal(rows[0].professor_id, null)
    assert.equal(reconcileMissingTeachers(result.items, owners).filled, 0)
  })
  it('um vínculo legado não concede a disciplina atribuída explicitamente a outro professor', () => {
    assert.deepEqual(selectTeacherCanonicalAssignments({
      professorId: 'teacher',
      classes: [{ id: '8-A', nome: '8-A', curso_id: 'curso', classe_id: '8', status_fecho: null }],
      matrices: [{ id: 'mat', curso_id: 'curso', classe_id: '8', disciplina_id: 'quimica', curso_curriculo_id: 'pub' }],
      links: [{ id: 'td', turma_id: '8-A', curso_matriz_id: 'mat', professor_id: 'other' }],
      subjects: [{ id: 'quimica', nome: 'Química' }],
      alternate: [{ turma_id: '8-A', disciplina_id: 'quimica' }],
      publishedCurriculumIds: new Set(['pub']),
    }), [])
  })
})
