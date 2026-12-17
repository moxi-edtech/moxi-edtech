import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { planTurmaModalBatch, selectedProfessorForLegacyId } from '../../src/lib/professores/turma-modal-assignment'
import { resolveSubjectOwners } from '../../src/lib/professores/assignment-owners'
import type { AssignmentCandidate } from '../../src/lib/professores/assignment-candidates'
import { DEFAULT_TEACHER_WORKLOAD, parseTeacherWorkload } from '../../src/lib/professores/teacher-workload-form'

const candidates: AssignmentCandidate[] = [
  { turma_id: '8-A', nome: '8.ª Classe A', turno: 'Manhã', curso_matriz_id: 'bio-8', professor_id: null },
  { turma_id: '5-A', nome: '5.ª Classe A', turno: 'Manhã', curso_matriz_id: 'bio-5', professor_id: null },
  { turma_id: '9-A', nome: '9.ª Classe A', turno: 'Tarde', curso_matriz_id: 'bio-9', professor_id: null },
]
const teacher = { user_id: 'profile-joao', professor_id: 'legacy-joao', nome: 'João' }
const args = {
  turmaId: '8-A',
  cursoMatrizId: 'bio-8',
  assignedProfessorId: null,
  selectedProfessor: teacher,
  candidates,
  selectedTurmaIds: ['8-A', '5-A', '9-A'],
}

describe('Turmas: atribuição múltipla no modal contextual', () => {
  it('constrói um único lote para 5.ª, 8.ª e 9.ª, respeitando a matriz de cada turma', () => {
    assert.deepEqual(planTurmaModalBatch(args), [
      { turma_id: '8-A', curso_matriz_id: 'bio-8' },
      { turma_id: '5-A', curso_matriz_id: 'bio-5' },
      { turma_id: '9-A', curso_matriz_id: 'bio-9' },
    ])
  })

  it('mantém atribuição já existente na turma de origem e inclui apenas turmas livres', () => {
    const occupied = candidates.map((item) => item.turma_id === '8-A' ? { ...item, professor_id: 'legacy-joao' } : item)
    assert.deepEqual(planTurmaModalBatch({
      ...args, assignedProfessorId: 'legacy-joao', candidates: occupied,
      selectedTurmaIds: ['5-A', '9-A'],
    }), [
      { turma_id: '5-A', curso_matriz_id: 'bio-5' },
      { turma_id: '9-A', curso_matriz_id: 'bio-9' },
    ])
  })

  it('impede trocar o docente da origem em lote', () => {
    assert.throws(() => planTurmaModalBatch({
      ...args, assignedProfessorId: 'legacy-outro',
      candidates: [{ ...candidates[0], professor_id: 'legacy-outro' }, ...candidates.slice(1)],
    }), /outro professor/)
  })

  it('bloqueia mudanças concorrentes da origem', () => {
    assert.throws(() => planTurmaModalBatch({
      ...args, candidates: [{ ...candidates[0], professor_id: 'legacy-outro' }, ...candidates.slice(1)],
    }), /mudou/)
  })

  it('não inclui turma de outro ano ou oferta diferente da matriz publicada', () => {
    assert.throws(() => planTurmaModalBatch({
      ...args, candidates: candidates.filter((item) => item.turma_id !== '8-A'),
    }), /matriz publicada/)
    assert.throws(() => planTurmaModalBatch({
      ...args, candidates: [{ ...candidates[0], curso_matriz_id: 'draft-bio-8' }, ...candidates.slice(1)],
    }), /matriz publicada/)
  })

  it('rejeita seleção que omite a turma atual ainda livre', () => {
    assert.throws(() => planTurmaModalBatch({
      ...args, selectedTurmaIds: ['5-A'],
    }), /turma de origem/)
  })

  it('bloqueia turmas já atribuídas a outro docente', () => {
    assert.throws(() => planTurmaModalBatch({
      ...args, candidates: [...candidates.slice(0, 2), { ...candidates[2], professor_id: 'outro' }],
    }), /já tem professor/)
  })

  it('rejeita duplicados, turmas desconhecidas e lotes acima de 30', () => {
    assert.throws(() => planTurmaModalBatch({ ...args, selectedTurmaIds: ['8-A', '8-A'] }), /repetidas/)
    assert.throws(() => planTurmaModalBatch({ ...args, selectedTurmaIds: ['8-A', '10-A'] }), /disponível/)
    assert.throws(() => planTurmaModalBatch({
      ...args, selectedTurmaIds: ['8-A', ...Array.from({ length: 30 }, (_, index) => 'extra-' + index)],
    }), /entre 1 e 30/)
  })

  it('usa exclusivamente user_id na API e professor_id canónico para comparar vínculos', () => {
    const found = selectedProfessorForLegacyId('legacy-joao', [
      { user_id: 'outro-profile', professor_id: 'legacy-outro' }, teacher,
    ])
    assert.equal(found?.user_id, 'profile-joao')
    assert.equal(selectedProfessorForLegacyId('profile-joao', [teacher]), null)
    assert.equal(selectedProfessorForLegacyId(null, [teacher]), null)
    assert.throws(() => planTurmaModalBatch({ ...args, selectedProfessor: { professor_id: 'legacy-joao' } }), /professor válido/)
  })
})

const modal = readFileSync(
  new URL('../../src/components/secretaria/TurmaAtribuirProfessoresModal.tsx', import.meta.url), 'utf8',
)
describe('Modal: integração com API existente e ausência de substituição implícita', () => {
  it('usa a API transacional, restringe atribuição simples e permite recarregar estado', () => {
    assert.match(modal, /\/professores\/atribuicoes-em-massa/)
    assert.match(modal, /planTurmaModalBatch/)
    assert.match(modal, /replace_existing: false/)
    assert.doesNotMatch(modal, /replace_existing: true/)
    assert.match(modal, /await refreshDisciplinas\(\)/)
    assert.match(modal, /sourceAlreadyAssigned/)
  })
})


const teachersRoute = readFileSync(
  new URL('../../src/app/api/secretaria/professores/route.ts', import.meta.url), 'utf8',
)
const singleAssignRoute = readFileSync(
  new URL('../../src/app/api/secretaria/turmas/[id]/atribuir-professor/route.ts', import.meta.url), 'utf8',
)
const readDisciplinasRoute = readFileSync(
  new URL('../../src/app/api/secretaria/turmas/[id]/disciplinas/route.ts', import.meta.url), 'utf8',
)
describe('Secretaria: paginação e autorização consistentes', () => {
  it('não pagina novamente depois de aplicar limit/offset no banco', () => {
    assert.match(teachersRoute, /const paged = filtered/)
    assert.doesNotMatch(teachersRoute, /filtered\.slice\(from, from \+ pageSize\)/)
  })
  it('permite atribuição e leitura ao papel Secretaria sem conceder edição curricular', () => {
    assert.match(singleAssignRoute, /authorizeTeacherManage\(supabase as any, escolaId, user.id\)/)
    assert.match(readDisciplinasRoute, /authorizeTeacherManage\(supabase as any, escolaId, user.id\)/)
  })
})

const replaceRoute = readFileSync(
  new URL('../../src/app/api/escolas/[id]/professores/trocar-atribuicao/route.ts', import.meta.url), 'utf8',
)
const replaceMigration = readFileSync(
  new URL('../../../../supabase/migrations/20271117172000_trocar_professor_turma_disciplina_atomic.sql', import.meta.url), 'utf8',
)

describe('Troca explícita de docente: segurança e UI', () => {
  it('executa troca explícita num único clique sem substituir implicitamente', () => {
    assert.match(modal, /Trocar professor/)
    assert.doesNotMatch(modal, /Rever troca|Confirmar troca|replaceReviewed|classReviewed/)
    assert.match(modal, /onClick=\{\(\) => void handleReplace\(disc\)\}/)
    assert.match(modal, /expected: selected\.map/)
    assert.match(modal, /previousId === next\.professor_id/)
    assert.match(modal, /professor_anterior_id: previousId/)
    assert.match(modal, /professor_novo_user_id: next\.user_id/)
    assert.doesNotMatch(modal, /replace_existing: true/)
  })

  it('autentica escola e autoriza só operadores de docentes no endpoint', () => {
    assert.match(replaceRoute, /resolveEscolaIdForUser\(supabase as any, user.id, escolaId\)/)
    assert.match(replaceRoute, /authorizeTeacherManage\(supabase as any, escolaId, user.id\)/)
    assert.match(replaceRoute, /professor_anterior_id: UUID/)
    assert.match(replaceRoute, /professor_novo_user_id: UUID/)
    assert.match(replaceRoute, /\.eq\('escola_id', escolaId\)/)
    assert.match(replaceRoute, /trocar_professor_turma_disciplina_atomic/)
  })

  it('utiliza a mesma lock e CAS do modelo individual e em lote', () => {
    assert.match(replaceMigration, /klasse:teacher-assign:/)
    assert.match(replaceMigration, /TEACHER_REPLACE_PREVIOUS_MISMATCH/)
    assert.match(replaceMigration, /cc\.status = 'published'/)
    assert.match(replaceMigration, /tu\.session_id = v_ano_id/)
  })

  it('valida carga horária e horários publicados antes de alterar os vínculos', () => {
    assert.match(replaceMigration, /TEACHER_REPLACE_WORKLOAD_EXCEEDED/)
    assert.match(replaceMigration, /TEACHER_REPLACE_SCHEDULE_CONFLICT/)
    assert.match(replaceMigration, /ov\.status='publicada'/)
    assert.match(replaceMigration, /os\.inicio<ts\.fim AND ts\.inicio<os\.fim/)
  })

  it('preserva identificadores, historial de notas e auditoria no mesmo commit', () => {
    assert.match(replaceMigration, /UPDATE public\.turma_disciplinas_professores tdp/)
    assert.match(replaceMigration, /UPDATE public\.quadro_horarios qh/)
    assert.match(replaceMigration, /INSERT INTO public\.audit_logs/)
    assert.doesNotMatch(replaceMigration, /UPDATE public\.notas|DELETE FROM public\.notas/)
    assert.doesNotMatch(replaceMigration, /DELETE FROM public\.turma_disciplinas_professores/)
    assert.match(replaceMigration, /REVOKE ALL ON FUNCTION public\.trocar_professor_turma_disciplina_atomic/)
  })
})

describe('Carga lectiva: edição contextual sem perder atribuição', () => {
  const editor = readFileSync(new URL('../../src/components/professores/TeacherWorkloadEditor.tsx', import.meta.url), 'utf8')
  const page = readFileSync(new URL('../../src/app/escola/[id]/(portal)/professores/page.tsx', import.meta.url), 'utf8')
  const workloadRoute = readFileSync(new URL('../../src/app/api/escolas/[id]/professores/[profileId]/carga-lectiva/route.ts', import.meta.url), 'utf8')
  it('mantém a edição da referência lectiva no perfil, fora da atribuição', () => {
    assert.match(page, /TeacherDirectoryPresentation/)
    assert.match(readFileSync(new URL("../../src/components/professores/TeacherDirectoryPresentation.tsx",import.meta.url),"utf8"), /<TeacherWorkloadEditor/)
    assert.doesNotMatch(modal, /<TeacherWorkloadEditor/)
    assert.match(editor, /Editar carga lectiva/)
    assert.match(editor, /\/carga-lectiva/)
    assert.match(editor, /parseTeacherWorkload/)
    assert.match(workloadRoute, /configure_teacher_workload_atomic/)
    assert.match(workloadRoute, /authorizeTeacherManage/)
  })
  it('mantém professor e disciplina seleccionados após bloqueio e só repete por acção explícita', () => {
    assert.match(modal, /setSingleRetry\(\{ matrizId: disc\.curso_matriz_id, userId: professor\.user_id/)
    assert.match(modal, /Tentar atribuir novamente/)
    assert.match(modal, /handleAssign\(disc, p\)/)
    assert.doesNotMatch(modal, /setClassReviewed|setReplaceReviewed|Rever troca|Confirmar troca/)
  })
})

describe('Cadastro docente: unidade lectiva explícita e carga contratual', () => {
  const page = readFileSync(new URL('../../src/components/professores/TeacherRegistrationForm.tsx', import.meta.url), 'utf8')
  const create = readFileSync(new URL('../../src/app/api/escolas/[id]/professores/create/route.ts', import.meta.url), 'utf8')
  it('preserva os 20 tempos anteriores como padrão, sem os reinterpretar como horas', () => {
    assert.deepEqual(parseTeacherWorkload(DEFAULT_TEACHER_WORKLOAD), {
      carga_lectiva_unidade: 'tempos', carga_lectiva_limite: 20, carga_contratual_minutos: null,
    })
  })
  it('converte horas efectivas e horas decimais em minutos, incluindo contrato opcional', () => {
    assert.deepEqual(parseTeacherWorkload({ unidade: 'minutos', limite: '20', contratual: '40' }), {
      carga_lectiva_unidade: 'minutos', carga_lectiva_limite: 1200, carga_contratual_minutos: 2400,
    })
    assert.equal(parseTeacherWorkload({ unidade: 'minutos', limite: '15.75', contratual: '' }).carga_lectiva_limite, 945)
    assert.equal(parseTeacherWorkload({ unidade: 'minutos', limite: '0.75', contratual: '' }).carga_lectiva_limite, 45)
    assert.equal(parseTeacherWorkload({ unidade: 'tempos', limite: '26', contratual: '20' }).carga_lectiva_limite, 26)
  })
  it('rejeita valores vazios, não finitos, tempos fraccionários e limites fora do intervalo', () => {
    for (const limite of ['', '0', '-1', 'NaN', 'Infinity', '1.5', '101']) {
      assert.throws(() => parseTeacherWorkload({ unidade: 'tempos', limite, contratual: '' }))
    }
    for (const limite of ['', '0', '-1', 'Infinity', '169']) {
      assert.throws(() => parseTeacherWorkload({ unidade: 'minutos', limite, contratual: '' }))
    }
    for (const contratual of ['0', '-1', 'Infinity', '169', '19']) {
      assert.throws(() => parseTeacherWorkload({ unidade: 'minutos', limite: '20', contratual }))
    }
  })
  it('liga os campos do cadastro à mesma RPC de persistência transaccional, sem pedido adicional', () => {
    assert.match(page, /parseTeacherWorkload\(teacherWorkload\)/)
    assert.match(page, /setTeacherWorkload\(DEFAULT_TEACHER_WORKLOAD\)/)
    assert.match(page, /carga_horaria_maxima: workload\.carga_lectiva_unidade === "tempos"/)
    assert.match(create, /carga_lectiva_unidade: z\.enum/)
    assert.match(create, /carga_lectiva_limite: body\.carga_lectiva_limite/)
    assert.match(create, /carga_contratual_minutos: body\.carga_contratual_minutos \?\? null/)
    assert.match(create, /create_or_update_professor_academico/)
  })
})

describe('Regressão: atribuição invisível e telemetria', () => {
  it('mantém três disciplinas ocupadas mesmo sem metadados de perfil', () => {
    const links = ['historia', 'matematica', 'quimica'].flatMap(subjectId => [
      { subjectId, professorId: 'teacher' },
      { subjectId, professorId: 'teacher' },
    ])
    const { owners, conflicts } = resolveSubjectOwners(links)
    assert.equal(owners.size, 3)
    for (const link of links) assert.equal(owners.get(link.subjectId), 'teacher')
    assert.equal(conflicts.size, 0)
    assert.equal(owners.get('fisica'), undefined)
  })
  it('mantém um vínculo apenas legado ou apenas canónico e não escolhe entre donos divergentes', () => {
    const result = resolveSubjectOwners([
      { subjectId: 'legacy-only', professorId: null },
      { subjectId: 'legacy-only', professorId: 'teacher' },
      { subjectId: 'canonical-only', professorId: 'teacher' },
      { subjectId: 'conflict', professorId: 'teacher' },
      { subjectId: 'conflict', professorId: 'other' },
    ])
    assert.equal(result.owners.get('legacy-only'), 'teacher')
    assert.equal(result.owners.get('canonical-only'), 'teacher')
    assert.deepEqual([...result.conflicts], ['conflict'])
  })
  it('não apaga o ID atribuído por falha de enriquecimento ou por matriz antiga', () => {
    assert.match(readDisciplinasRoute, /resolveSubjectOwners\(\[/)
    assert.match(readDisciplinasRoute, /ownersBySubject\.get\(subject\) \?\? null/)
    assert.doesNotMatch(readDisciplinasRoute, /candidateProfessorId\s*&&\s*profRowById\.has/)
    assert.match(readDisciplinasRoute, /if \(conflicts\.size\)/)
    assert.match(readDisciplinasRoute, /ASSIGNMENT_READ_FAILED/)
    assert.match(modal, /currentTeacher\?\.nome \|\| "Professor atribuído"/)
  })
  it('delega repetição à RPC e regista erros sem escrever um evento inexistente', () => {
    assert.match(singleAssignRoute, /existingProfessorId !== professorId/)
    assert.match(singleAssignRoute, /assign_professor_turma_disciplina_atomic/)
    assert.match(singleAssignRoute, /rpcRow\?\.mode === 'created'/)
    assert.match(singleAssignRoute, /console\.error\(log\)/)
    assert.match(singleAssignRoute, /X-Correlation-ID/)
    assert.doesNotMatch(singleAssignRoute, /emitirEvento/)
  })
})

describe('Paridade da gestão de docentes', () => {
  const roster = readFileSync(new URL('../../src/app/escola/[id]/(portal)/professores/page.tsx', import.meta.url), 'utf8')
  const removeRoute = readFileSync(new URL('../../src/app/api/secretaria/turmas/[id]/disciplinas/[disciplinaId]/route.ts', import.meta.url), 'utf8')
  const removeWrapper = readFileSync(new URL('../../src/app/api/escolas/[id]/turmas/[turmaId]/disciplinas/[disciplinaId]/route.ts', import.meta.url), 'utf8')
  const candidate = readFileSync(new URL('../../../../supabase/migrations/20280106000000_teacher_assignment_pair_integrity.sql', import.meta.url), 'utf8')
  it('substitui pelo mesmo endpoint CAS da gestão de turma', () => {
    assert.match(roster, /professor_anterior_id: replaceAssignment\.professorId/)
    assert.match(roster, /professores\/trocar-atribuicao/)
    assert.doesNotMatch(roster, /replace_existing: replacingSelected/)
  })
  it('remove somente com o professor esperado e a escola explícita', () => {
    assert.match(roster, /professor_anterior_id: confirmRemove\.professorId/)
    assert.match(removeRoute, /authorizeTeacherManage/)
    assert.match(removeRoute, /remove_teacher_assignment_atomic/)
    assert.doesNotMatch(removeRoute, /\.delete\(/)
    assert.match(removeWrapper, /id: escolaId, turmaId, disciplinaId/)
  })
  it('candidato protege a representação auxiliar inclusive sem quadro publicado', () => {
    assert.match(candidate, /CREATE CONSTRAINT TRIGGER trg_teacher_assignment_pair_td/)
    assert.match(candidate, /CREATE CONSTRAINT TRIGGER trg_teacher_assignment_pair_tdp/)
    assert.match(candidate, /DEFERRABLE INITIALLY DEFERRED/)
    assert.match(candidate, /REVOKE TRUNCATE, TRIGGER/)
    assert.match(candidate, /TEACHER_REMOVE_PREVIOUS_MISMATCH/)
    assert.match(candidate, /TEACHER_REMOVE_METADATA_PROTECTED/)
    assert.doesNotMatch(candidate, /DELETE FROM public\.turma_disciplinas\s/)
  })
})
