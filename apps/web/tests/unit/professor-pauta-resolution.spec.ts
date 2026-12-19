import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { classifyPautaResolution, selectPublishedOfferings } from '../../src/lib/professor/pauta-resolution'
import { selectTeacherCanonicalAssignments } from '../../src/lib/professor/select-canonical-assignments'

const route = readFileSync(new URL('../../src/app/api/professor/pauta/route.ts', import.meta.url), 'utf8')
const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
const workspace = readFileSync(new URL('../../src/components/professor/ProfessorGradesWorkspace.tsx', import.meta.url), 'utf8')

const turma = { id: 'turma-a', curso_id: 'curso-1', classe_id: 'classe-10' }
const published = new Set(['curriculo-2026'])
const matrix = (id: string, curriculo: string, disciplina = 'matematica') => ({
  id, curso_id: 'curso-1', classe_id: 'classe-10', disciplina_id: disciplina,
  curso_curriculo_id: curriculo, ativo: true,
})
const link = (id: string, turma_id: string, curso_matriz_id: string, professor_id: string | null) => ({
  id, turma_id, curso_matriz_id, professor_id,
})
const offerings = (matrices: ReturnType<typeof matrix>[], links: ReturnType<typeof link>[], ids = published) =>
  selectPublishedOfferings({ turma, disciplinaId: 'matematica', publishedCurriculumIds: ids, matrices, links })

describe('Pauta docente: resolução canónica', () => {
  it('professor correctamente atribuído resolve', () => {
    const found = offerings([matrix('m1', 'curriculo-2026')], [link('td1', 'turma-a', 'm1', 'prof-1')])
    assert.equal(found.length, 1)
    assert.deepEqual(classifyPautaResolution({ resolved: true, offerings: found }), { kind: 'ok' })
  })

  it('professor sem atribuição: vínculo existe, 403 (não 404)', () => {
    const found = offerings([matrix('m1', 'curriculo-2026')], [link('td1', 'turma-a', 'm1', 'prof-2')])
    const verdict = classifyPautaResolution({ resolved: false, offerings: found })
    assert.equal(verdict.kind, 'sem-atribuicao')
    assert.ok(verdict.kind !== 'ok' && verdict.status === 403)
  })

  it('atribuição revogada (professor removido) continua 403', () => {
    const found = offerings([matrix('m1', 'curriculo-2026')], [link('td1', 'turma-a', 'm1', null)])
    assert.equal(classifyPautaResolution({ resolved: false, offerings: found }).kind, 'sem-atribuicao')
  })

  it('disciplina inexistente/não vinculada à turma: 404', () => {
    assert.equal(classifyPautaResolution({ resolved: false, offerings: [] }).kind, 'disciplina-nao-vinculada')
    const other = offerings([matrix('m1', 'curriculo-2026', 'fisica')], [link('td1', 'turma-a', 'm1', 'prof-1')])
    assert.equal(other.length, 0)
  })

  it('disciplina em múltiplas versões: só a publicada do ano conta', () => {
    const found = offerings(
      [matrix('m-old', 'curriculo-2025'), matrix('m-draft', 'curriculo-rascunho'), matrix('m-new', 'curriculo-2026')],
      [link('td-old', 'turma-a', 'm-old', 'prof-1'), link('td-draft', 'turma-a', 'm-draft', 'prof-1'), link('td-new', 'turma-a', 'm-new', 'prof-1')],
    )
    assert.deepEqual(found.map((o) => o.turma_disciplina_id), ['td-new'])
  })

  it('ano lectivo incorrecto: currículo de outro ano não vincula', () => {
    const found = offerings([matrix('m1', 'curriculo-2026')], [link('td1', 'turma-a', 'm1', 'prof-1')], new Set(['curriculo-2025']))
    assert.equal(found.length, 0)
    assert.equal(classifyPautaResolution({ resolved: false, offerings: found }).kind, 'disciplina-nao-vinculada')
  })

  it('dois vínculos publicados para a mesma disciplina: 409 ambíguo, nunca escolha silenciosa', () => {
    const found = offerings(
      [matrix('m1', 'curriculo-2026'), matrix('m2', 'curriculo-2026')],
      [link('td1', 'turma-a', 'm1', 'prof-1'), link('td2', 'turma-a', 'm2', 'prof-1')],
    )
    const verdict = classifyPautaResolution({ resolved: false, offerings: found })
    assert.equal(verdict.kind, 'vinculo-ambiguo')
    assert.ok(verdict.kind !== 'ok' && verdict.status === 409)
  })

  it('aulas conjuntas/múltiplas turmas: cada turma resolve pela sua atribuição', () => {
    const classes = ['turma-a', 'turma-b', 'turma-c'].map((id) => ({
      id, nome: id, curso_id: 'curso-1', classe_id: 'classe-10', status_fecho: null,
    }))
    const items = selectTeacherCanonicalAssignments({
      professorId: 'prof-1', classes,
      links: classes.map((c, i) => link(`td${i}`, c.id, 'm1', 'prof-1')),
      matrices: [matrix('m1', 'curriculo-2026')],
      subjects: [{ id: 'matematica', nome: 'Matemática' }],
      publishedCurriculumIds: published,
    })
    assert.equal(items.length, 3)
    for (const item of items) {
      assert.equal(classifyPautaResolution({ resolved: true, offerings: [], turmaDisciplinaId: item.turma_disciplina_id }).kind, 'ok')
    }
  })

  it('consistência selector↔leitor: o que o selector lista é o que o resolvedor aceita', () => {
    const items = selectTeacherCanonicalAssignments({
      professorId: 'prof-1',
      classes: [{ ...turma, nome: '10ª A', status_fecho: null }],
      links: [link('td1', 'turma-a', 'm1', 'prof-1'), link('td2', 'turma-a', 'm2', 'prof-2')],
      matrices: [matrix('m1', 'curriculo-2026'), { ...matrix('m2', 'curriculo-2026'), disciplina_id: 'fisica' }],
      subjects: [{ id: 'matematica', nome: 'Matemática' }, { id: 'fisica', nome: 'Física' }],
      publishedCurriculumIds: published,
    })
    assert.deepEqual(items.map((i) => i.turma_disciplina_id), ['td1'])
    // A pauta usa resolveProfessorAcademicContext (mesma fonte) antes de
    // qualquer consulta a curso_matriz: sem pré-resolução divergente.
    assert.ok(route.indexOf('resolveProfessorAcademicContext({') < route.indexOf("from('curso_matriz')"))
    assert.ok(route.indexOf('resolveAcademicYearContext') < route.indexOf('resolveProfessorAcademicContext({'))
    assert.ok(route.includes('anoLetivoId: academicContext.anoLetivoId'))
    assert.ok(route.includes("requestedEscolaId: searchParams.get('escola_id')"))
  })

  it('turma inexistente/cross-tenant/ano errado: entidade validada no tenant e ano antes da pauta', () => {
    assert.ok(route.indexOf('assertAcademicYearEntity') < route.indexOf('resolveProfessorAcademicContext({'))
    assert.ok(route.includes("'Turma não encontrada'") && route.includes('status: 404'))
  })

  it('erro PostgREST nunca vira 404 nem expõe mensagem crua', () => {
    for (const name of ['turmaError', 'curriculosError', 'matricesError', 'linksError', 'matrizError', 'matriculasError', 'notasError', 'authError']) {
      assert.ok(route.includes(name), `falta tratamento de ${name}`)
    }
    assert.ok(!route.includes('matriculasError.message'))
    assert.ok(!route.includes('notasError.message'))
    assert.ok(!/const \{ data(?:: \w+)? \} = await admin/.test(route), 'maybeSingle sem error')
    assert.ok(route.includes("pautaError('Não foi possível consultar a pauta. Tente novamente.', 503)"))
    assert.ok(route.includes('TeacherAssignmentReadError'))
  })

  it('Service Worker: endpoints académicos do professor são network-only', () => {
    assert.ok(sw.includes('url.pathname.startsWith("/api/professor/")'))
    assert.ok(!sw.includes('PROFESSOR_CACHED_ENDPOINTS'))
    assert.ok(!sw.includes('"/api/professor/pauta"'))
    assert.ok(sw.includes('klasse-data-v3'))
  })

  it('download da mini-pauta só com pauta pronta e resposta sem cache', () => {
    assert.ok(workspace.includes('gerarMiniPauta'))
    assert.ok(workspace.includes('disabled={!pautaReady'))
    assert.ok(route.includes("'Cache-Control': 'private, no-store'"))
    assert.ok(route.includes("fetchCache = 'force-no-store'"))
  })
})
