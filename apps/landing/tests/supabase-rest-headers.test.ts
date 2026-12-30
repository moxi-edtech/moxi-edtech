import assert from 'node:assert/strict'
import { test } from 'node:test'
import { supabaseRestHeaders } from '../app/lib/supabase-rest-headers'

test('opaque server credentials use apikey without a Bearer JWT', () => {
  const key = 'sb_' + 'secret_' + 'synthetic'
  assert.deepEqual(supabaseRestHeaders(key), { apikey: key })
})
test('legacy surface still uses both headers until migration', () => {
  const key = ['fake', 'fixture', 'signature'].join('.')
  assert.deepEqual(supabaseRestHeaders(key), { apikey: key, Authorization: 'Bearer ' + key })
})

import { saveCommercialLead } from '../app/lib/commercial-lead'
import { POST as ebook } from '../app/api/ebook-leads/route'
test('both landing writes send only the opaque API credential to the upstream', async () => {
  const key = 'sb_' + 'secret_' + 'synthetic'
  const previous = [process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY]
  const saved = globalThis.fetch
  process.env.SUPABASE_URL = 'https://example.invalid'
  process.env.SUPABASE_SERVICE_ROLE_KEY = key
  const paths: string[] = []
  const id = '00000000-0000-4000-8000-000000000001'
  try {
    globalThis.fetch = async (url, init) => {
      const h = new Headers(init?.headers)
      assert.equal(h.get('apikey'), key)
      assert.equal(h.has('authorization'), false)
      paths.push(String(url))
      return new Response(JSON.stringify({ ok: true, id, crm_lead_id: id }))
    }
    assert.deepEqual(await saveCommercialLead({
      submissionId: id, intent: 'demonstracao', nome: 'QA', escola: 'QA', phone: '900000000',
      email: 'qa@example.invalid', alunos: 0, score: 0, answers: {}, afiliado: null, metadata: {}
    }), { ok: true, id })
    const response = await ebook(new Request('https://example.invalid/api/ebook-leads', {
      method: 'POST', body: JSON.stringify({ nome: 'QA', escola: 'QA', whatsapp: '900000000' })
    }))
    assert.deepEqual(await response.json(), { ok: true, tracked: true })
    assert.equal(paths.length, 2)
  } finally {
    globalThis.fetch = saved
    for (const [i, name] of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].entries()) {
      if (previous[i] === undefined) delete process.env[name]
      else process.env[name] = previous[i]
    }
  }
})
