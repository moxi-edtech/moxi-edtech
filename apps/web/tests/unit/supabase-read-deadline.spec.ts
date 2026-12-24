import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { withSupabaseReadDeadline, SupabaseReadInterrupted, ASSIGNMENT_READ_DEADLINE_MS } from '../../src/lib/supabase-read-deadline'
import { createAuthRefreshFetch } from '../../../../packages/auth-middleware/src/refresh-singleflight'

const base = 'https://example.test'
const noNetwork = () => { throw new Error('Unexpected network') }
const timeout = (e: unknown) => e instanceof SupabaseReadInterrupted && e.code === 'SUPABASE_READ_TIMEOUT'
const cancelled = (e: unknown) => e instanceof SupabaseReadInterrupted && e.code === 'SUPABASE_READ_CANCELLED'

test('success or explicit denial remains unchanged', async () => {
  for (const status of [200,401,403,409]) {
    const result = new Response('unchanged', { status })
    assert.equal(await withSupabaseReadDeadline(new AbortController().signal, async () => result), result)
  }
  assert.ok(ASSIGNMENT_READ_DEADLINE_MS < 20_000)
})

test('network wait expires and aborts underlying fetch, no caller retry or authority fallback network', async () => {
  let starts = 0, aborted = 0
  let finish!: () => void
  const done = new Promise<void>(r => { finish = r })
  const mockFetch: typeof fetch = async (_input, init) => {
    starts++
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      signal?.addEventListener('abort', () => { aborted++; reject(signal.reason) }, { once: true })
    })
  }
  await assert.rejects(withSupabaseReadDeadline(new AbortController().signal, async signal => {
    const fetcher = createAuthRefreshFetch(base, mockFetch, signal)
    try {
      await fetcher(base + '/rest/v1/rpc/klasse_institutional_membership_authority', { method:'POST' })
    } catch {
      // Supabase SDK / existing helper may convert the abort to a denial:
      // even a subsequent fallback is refused before network dispatch.
      await assert.rejects(fetcher(base + '/rest/v1/profiles'))
      finish()
    }
    return new Response('must not escape timeout', { status: 403 })
  }, 20), timeout)
  await done
  assert.equal(starts, 1)
  assert.equal(aborted, 1)
})

test('aborted inbound request never starts operation', async () => {
  const parent = new AbortController()
  parent.abort()
  await assert.rejects(withSupabaseReadDeadline(parent.signal, async () => noNetwork()), cancelled)
})

test('inbound disconnect cancels the active request and settles route', async () => {
  const parent = new AbortController()
  let observed: AbortSignal | undefined
  const operation = withSupabaseReadDeadline(parent.signal, async signal => {
    observed = signal
    return new Promise<never>(() => {})
  }, 1000)
  await Promise.resolve()
  parent.abort()
  await assert.rejects(operation, cancelled)
  assert.equal(observed?.aborted, true)
})

test('deadline also bounds waiting for response body or a non-cooperative SDK promise', async () => {
  await assert.rejects(withSupabaseReadDeadline(new AbortController().signal,
    async () => new Promise<never>(() => {}), 20), timeout)
})

test('ordinary errors propagate unmodified', async () => {
  const expected = Error('ordinary error')
  await assert.rejects(withSupabaseReadDeadline(new AbortController().signal, async () => { throw expected }), e => e === expected)
})

test('only assignment modal opts into the original typed client and deadline; 503 is not a permission change', () => {
  const route = readFileSync(new URL('../../src/app/api/secretaria/turmas/[id]/disciplinas/route.ts',import.meta.url),'utf8')
  const client = readFileSync(new URL('../../src/lib/supabaseServer.ts',import.meta.url),'utf8')
  assert.match(route, /searchParams\.get\('view'\) !== 'atribuicoes'/)
  assert.match(route, /withSupabaseReadDeadline\(req\.signal,/)
  assert.match(route, /supabaseServerTyped<any>\(signal\)/)
  assert.match(route, /ASSIGNMENT_READ_FAILED[\s\S]*?status: 503/)
  assert.match(route, /hasPedagogicalCapabilities\(supabase, escolaId, \['classes.read','teachers.read','teachers.assign'\], user.id\)/)
  assert.match(client, /web_supabase_server_typed[^\n]*\n\s*\}\), requestSignal\)/)
})
