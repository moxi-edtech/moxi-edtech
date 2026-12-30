import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'
import { z } from 'zod'
import { isTeacherAssignmentBusy, retryContendedTeacherAssignment } from '../../src/lib/professores/teacher-assignment-concurrency'

const busy = { data: null, error: { code: 'PT409', message: 'TEACHER_ASSIGNMENT_BUSY' } }
const success = { data: [{ mode: 'created' }], error: null }

test('initial lock miss retries with the same request and stops after the first committed result', async () => {
  const waits: number[] = []
  let calls = 0
  const result = await retryContendedTeacherAssignment<typeof busy | typeof success>(
    async () => ++calls < 3 ? busy : success,
    { enabled: true, sleep: async ms => { waits.push(ms) } },
  )
  assert.equal(result, success)
  assert.equal(calls, 3)
  assert.deepEqual(waits, [100, 250])
  const handler = readFileSync(new URL('../../src/lib/professores/atribuir-professor.server.ts', import.meta.url), 'utf8')
  assert.equal(handler.match(/await dispatchProfessorNotificacao\(/g)?.length, 1)
  assert.match(handler, /if \(professorProfileId && rpcRow\?\.mode === 'created'\) \{\s*await dispatchProfessorNotificacao/)
  assert.ok(handler.indexOf('const { data: rpcRows') < handler.indexOf('await dispatchProfessorNotificacao'))
})

test('sustained contention stays bounded; ineligible pathways never retry', async () => {
  for (const enabled of [true, false]) {
    let calls = 0
    const result = await retryContendedTeacherAssignment(async () => { calls++; return busy }, {
      enabled, sleep: async () => {},
    })
    assert.equal(result, busy)
    assert.equal(calls, enabled ? 3 : 1)
  }
})

test('never replays stale state, permissions, network errors or a disconnected request', async () => {
  const errors = [
    { code: 'PT409', message: 'TEACHER_PROPOSAL_CHANGED' },
    { code: 'PT409', message: 'HORARIO_SYNC_SLOT_UNRESOLVED' },
    { code: '40001', message: 'HORARIO_RETRY: recarregue' },
    { code: '42501', message: 'PEDAGOGICAL_ASSIGNMENT_ONLY' },
    { code: '504', message: 'upstream timeout' },
    { code: '', message: 'fetch failed' },
    { code: 'PT409', message: 'not TEACHER_ASSIGNMENT_BUSY' },
  ]
  for (const error of errors) {
    let calls = 0
    assert.deepEqual(await retryContendedTeacherAssignment(async () => { calls++; return { data: null, error } }, {
      enabled: true, sleep: async () => assert.fail('cannot replay an ambiguous or permanent failure'),
    }), { data: null, error })
    assert.equal(calls, 1)
  }
  let calls = 0
  const abort = new AbortController()
  await retryContendedTeacherAssignment(async () => { calls++; return busy }, {
    enabled: true, signal: abort.signal, sleep: async () => abort.abort(),
  })
  assert.equal(calls, 1)
})


test('canonical POST sends exactly one notification after contended success and none after a stale result', async () => {
  const source = readFileSync(new URL('../../src/lib/professores/atribuir-professor.server.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const init = runInThisContext('(function(require, exports, process) {' + compiled + '})')
  const actor = 'a7000000-0000-4000-8000-000000000020'
  const teacher = 'a7000000-0000-4000-8000-000000000024'
  const school = 'a7000000-0000-4000-8000-000000000001'
  const turma = 'a7000000-0000-4000-8000-000000000005'
  const matrix = 'a7000000-0000-4000-8000-000000000014'
  const rows: Record<string, unknown> = {
    profiles: { role: 'diretor_pedagogico' }, professores: { id: teacher },
    turmas: { id: turma, nome: 'Turma de ensaio' }, curso_matriz: { disciplina_id: matrix },
  }
  for (const scenario of ['transient', 'sustained', 'stale', 'unresolved-slot', 'joint-pedagogical', 'joint-director', 'joint-denied'] as const) {
    const joint = scenario.startsWith('joint-')
    const role = scenario === 'joint-director' ? 'diretor' : 'diretor_pedagogico'
    const sent: unknown[] = []
    const invocations: { name: string; args: unknown }[] = []
    const permissions: string[] = []
    const exports: { handleAtribuirProfessor?: (req: Request, ctx: unknown) => Promise<Response> } = {}
    const dependencies: Record<string, unknown> = {
      'next/server': { NextResponse: { json: Response.json.bind(Response) } },
      zod: { z },
      '@/lib/institutional-access/authority.server': {
        hasPedagogicalCapability: async () => { permissions.push('academic'); return true },
        readInstitutionalAuthority: async (_client: unknown, schoolId: string, actorId: string) => {
          assert.equal(schoolId, school)
          assert.equal(actorId, actor)
          return { membershipRole: role, capabilities: scenario === 'joint-denied' ? ['teachers.assign'] : ['teachers.assign', 'schedules.sync_assignments'] }
        },
      },
      '@/lib/escola/disciplinas': { authorizeTeacherManage: async () => { permissions.push('teacher'); return { allowed: scenario === 'joint-director' } } },
      '@/lib/tenant/resolveEscolaIdForUser': { resolveEscolaIdForUser: async () => school },
      '@/utils/formatters': { formatTurmaNomeHumano: () => '' },
      '@/lib/professores/joint-assignment': { jointRepairPlan: () => null },
      '@/lib/notificacoes/dispatchProfessorNotificacao': { dispatchProfessorNotificacao: async (a: unknown) => { sent.push(a) } },
      './teacher-assignment-concurrency': {
        isTeacherAssignmentBusy,
        retryContendedTeacherAssignment: <R extends { data: unknown, error: { code: string, message: string } | null }>(
          call: () => Promise<R>, opts: { enabled: boolean, signal?: AbortSignal },
        ) => retryContendedTeacherAssignment(call, { ...opts, sleep: async () => {} }),
      },
      '@/lib/supabaseServer': {
        supabaseServerTyped: async () => ({
          auth: { getUser: async () => { permissions.push('authenticated'); return { data: { user: { id: actor } } } } },
          from: (table: string) => {
            const query = { select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) }
            return query
          },
          rpc: async (name: string, args: unknown) => {
            invocations.push({ name, args })
            if (scenario === 'unresolved-slot') return { data: null, error: { code: 'PT409', message: 'HORARIO_SYNC_SLOT_UNRESOLVED' } }
            if (scenario === 'stale') return { data: null, error: { code: 'PT409', message: 'TEACHER_PROPOSAL_CHANGED' } }
            if (scenario === 'transient' && invocations.length === 2) return { data: [{ mode: 'created', professor_profile_id: teacher }], error: null }
            return busy
          },
        }),
      },
    }
    init((key: string) => { assert.ok(key in dependencies, key); return dependencies[key] }, exports, { env: { ...process.env, KLASSE_INSTITUTIONAL_PORTAL: scenario === 'joint-director' ? 'false' : 'true' } })
    assert.ok(exports.handleAtribuirProfessor)
    const request = new Request('https://app.example.test/api/atribuicao', {
      method: 'POST',
      body: JSON.stringify({ curso_matriz_id: matrix, professor_id: teacher,
        ...(joint ? { confirmacao_ajuste_conjunto: 'a'.repeat(32) } : {}) }),
    })
    const response = await exports.handleAtribuirProfessor(request, { escolaId: school, params: Promise.resolve({ id: turma }) })
    const body = await response.json()
    assert.deepEqual(permissions, scenario === 'joint-director'
      ? ['authenticated', 'teacher'] : ['authenticated', 'teacher', 'academic'])
    assert.equal(invocations.length, scenario === 'transient' ? 2 : scenario === 'sustained' ? 3 : scenario === 'joint-denied' ? 0 : 1)
    assert.equal(sent.length, scenario === 'transient' ? 1 : 0)
    if (scenario === 'transient') {
      assert.equal(response.status, 200)
      assert.equal(body.ok, true)
      assert.deepEqual(invocations[0], invocations[1])
    } else if (scenario === 'sustained') {
      assert.equal(response.status, 409)
      assert.equal(body.code, 'TEACHER_ASSIGNMENT_BUSY')
      assert.doesNotMatch(body.error, /proposta mudou/i)
    } else if (scenario === 'unresolved-slot') {
      assert.equal(response.status, 409)
      assert.equal(body.code, 'HORARIO_SYNC_SLOT_UNRESOLVED')
      assert.match(body.error, /reveja o quadro/i)
    } else if (scenario === 'stale') {
      assert.equal(response.status, 409)
      assert.match(body.error, /proposta mudou/i)
    } else {
      assert.equal(response.status, 409)
      if (scenario !== 'joint-denied') assert.equal(invocations[0].name, 'pedagogical_joint_coordinated_v1')
    }
  }
})
