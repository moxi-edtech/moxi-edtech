import assert from 'node:assert/strict'
import { test } from 'node:test'
import { POST } from '../app/api/leads/route'
import { CONFIRMATION_PATH, CONFIRMATION_COOKIE, validConfirmation } from '../app/lib/lead-confirmation'

test('the lead writer emits proof only after a successful insert and preserves the fallback', async () => {
  const origFetch = globalThis.fetch
  const names = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'KLASSE_LEAD_CONFIRMATION_SECRET'] as const
  const previous = names.map(name => process.env[name])
  const secret = 'test-secret-012345678901234567890123456789'
  process.env.SUPABASE_URL = 'https://example.invalid'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-key'
  process.env.KLASSE_LEAD_CONFIRMATION_SECRET = secret
  const body = { nome: 'Test', escola: 'Test', whatsapp: '900000000', email: 'test@example.invalid', utm: { utm_source: 'google', gclid: 'synthetic', email: 'not-allowed' } }
  const req = (ip: string, payload = body) => new Request('https://klasse.ao/api/leads', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(payload) })
  let calls = 0
  try {
    globalThis.fetch = async (_url, init) => {
      calls++
      const data = JSON.parse(String(init?.body))
      assert.deepEqual(data.metadata_json.utm, { utm_source: 'google', gclid: 'synthetic' })
      return new Response(null, { status: 201 })
    }
    const invalid = await POST(req('192.0.2.1', { ...body, email: '' }))
    assert.equal(invalid.status, 400)
    assert.equal(invalid.headers.get('set-cookie'), null)
    assert.equal(calls, 0)
    const ok = await POST(req('192.0.2.2'))
    const cookie = ok.headers.get('set-cookie')
    assert.ok(cookie)
    assert.equal((await ok.json()).confirmationUrl, CONFIRMATION_PATH)
    assert.equal(await validConfirmation(cookie.split(';')[0].slice(CONFIRMATION_COOKIE.length + 1), secret), true)
    globalThis.fetch = async () => new Response('synthetic upstream failure', { status: 503 })
    const failed = await POST(req('192.0.2.3'))
    assert.equal(failed.status, 500)
    assert.equal(failed.headers.get('set-cookie'), null)
    delete process.env.KLASSE_LEAD_CONFIRMATION_SECRET
    globalThis.fetch = async () => new Response(null, { status: 201 })
    const fallback = await POST(req('192.0.2.4'))
    assert.equal(fallback.headers.get('set-cookie'), null)
    assert.deepEqual(await fallback.json(), { ok: true, confirmationUrl: null })
  } finally {
    globalThis.fetch = origFetch
    names.forEach((name, i) => { if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i] })
  }
})
