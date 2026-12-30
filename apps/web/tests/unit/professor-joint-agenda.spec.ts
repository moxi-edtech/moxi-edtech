import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { groupTeacherAgendaOccurrences } from '../../src/lib/professor/group-agenda-occurrences'
import { selectTeacherAgendaRows } from '../../src/lib/professor/select-agenda-rows'

function entry(turmaId: string, linkedTurmaId: string | null = null) {
  return {
    professorId: 'docente',
    linkedTurmaId,
    item: {
      turma_id: turmaId,
      slot_id: `tempo-${turmaId}`,
      disciplina_id: 'matematica-do-catalogo',
      disciplina_nome: 'Matemática',
      sala_id: null as string | null,
      dia_semana: 2,
      inicio: '09:10:00.000',
      fim: '09:55:00',
    },
  }
}

describe('Agenda do professor: ocorrência física publicada de aula conjunta', () => {
  it('deduplica uma ligação unilateral com dois tempos sem perder as referências de chamada', () => {
    const a = entry('a', 'b')
    const b = entry('b')
    b.item.inicio = '09:10'
    b.item.fim = '09:55:00.000000'

    const grouped = groupTeacherAgendaOccurrences([b, a])
    assert.deepEqual(grouped, [{ kind: 'joint', members: [a.item, b.item] }])
    assert.deepEqual(groupTeacherAgendaOccurrences([a, b]), grouped)
    assert.deepEqual(groupTeacherAgendaOccurrences([a, { ...b, linkedTurmaId: 'a' }]), grouped)
    assert.equal('linkedTurmaId' in grouped[0].members[0], false)
  })

  it('não agrupa coincidências sem vínculo explícito nem uma auto-ligação', () => {
    assert.deepEqual(groupTeacherAgendaOccurrences([entry('a'), entry('b')]).map(row => row.kind), ['individual', 'individual'])
    assert.deepEqual(groupTeacherAgendaOccurrences([entry('a', 'a'), entry('b')]).map(row => row.kind), ['individual', 'individual'])
  })

  it('exige dia, início e fim exactos, mesma disciplina canónica, mesma sala e mesmo professor', () => {
    const a = entry('a', 'b')
    const b = entry('b')
    for (const item of [
      { ...b.item, dia_semana: 3 },
      { ...b.item, inicio: '09:10:00.000001' },
      { ...b.item, fim: '10:00' },
      { ...b.item, disciplina_id: 'outra-matematica' },
      { ...b.item, sala_id: 'sala-a' },
    ]) assert.equal(groupTeacherAgendaOccurrences([a, { ...b, item }]).length, 2)
    assert.equal(groupTeacherAgendaOccurrences([a, { ...b, professorId: 'outro' }]).length, 2)
  })

  it('três turmas com a mesma âncora aparecem numa aula e preservam os três tempos', () => {
    const anchor = entry('b')
    const a = entry('a', 'b')
    const c = entry('c', 'b')
    const unrelated = entry('d')
    assert.deepEqual(groupTeacherAgendaOccurrences([c, a, anchor, unrelated]), [
      { kind: 'joint', members: [a.item, anchor.item, c.item] },
      { kind: 'individual', members: [unrelated.item] },
    ])
    assert.ok(groupTeacherAgendaOccurrences([a, c]).every(row => row.kind === 'individual'))
  })

  it('não adivinha ligações em cadeias, ciclos ou tempos duplicados', () => {
    for (const entries of [
      [entry('a', 'b'), entry('b', 'c'), entry('c', 'a')],
      [entry('a', 'b'), entry('b', 'c'), entry('c')],
      [entry('a', 'b'), entry('b'), entry('c', 'b'), entry('b')],
      [entry('a', 'b'), entry('b', 'c')],
      [entry('a', 'b'), entry('b'), { ...entry('b'), item: { ...entry('b').item, slot_id: 'tempo-b-duplicado' } }],
    ]) assert.ok(groupTeacherAgendaOccurrences(entries).every(row => row.kind === 'individual'))
  })

  it('não usa parceiros excluídos pelo contrato de agenda, nem revela referências a esses parceiros', () => {
    const a = entry('a', 'b')
    const b = entry('b')
    const joinedRows = [
      { ...a, ...a.item, versao_id: 'a-oficial', professor_id: 'docente' },
      { ...b, ...b.item, versao_id: 'b-rascunho', professor_id: 'docente' },
      { ...b, ...b.item, versao_id: 'a-oficial', professor_id: 'docente' },
      { ...b, ...b.item, versao_id: 'b-oficial', professor_id: 'outro' },
      { ...b, ...b.item, versao_id: 'b-oficial', professor_id: 'docente' },
    ]
    const versions = new Map([['a-oficial', 'a'], ['b-oficial', 'b']])
    const assignments = new Map([['a:matematica-do-catalogo', true]])
    assert.deepEqual(groupTeacherAgendaOccurrences(selectTeacherAgendaRows(joinedRows, versions, assignments, 'docente')), [
      { kind: 'individual', members: [a.item] },
    ])
    assignments.set('b:matematica-do-catalogo', true)
    assert.deepEqual(groupTeacherAgendaOccurrences(selectTeacherAgendaRows(joinedRows, versions, assignments, 'docente')), [
      { kind: 'joint', members: [a.item, b.item] },
    ])
  })
})
