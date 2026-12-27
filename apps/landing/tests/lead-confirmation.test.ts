import assert from 'node:assert/strict'
import { test } from 'node:test'
import { campaignMetadata, issueConfirmation, validConfirmation, CONFIRMATION_PATH, CONFIRMATION_COOKIE } from '../app/lib/lead-confirmation'

const secret = 'test-secret-012345678901234567890123456789'
const now = 1800000000000

test('only configured, unexpired and authentically signed receipts are accepted', async () => {
  assert.equal(await issueConfirmation(undefined, now), null)
  const cookie = await issueConfirmation(secret, now)
  assert.ok(cookie)
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/)
  const token = cookie.split(';')[0].slice(CONFIRMATION_COOKIE.length + 1)
  assert.equal(await validConfirmation(token, secret, now), true)
  assert.equal(await validConfirmation(token, secret, now + 600_000), false)
  assert.equal(await validConfirmation(token, undefined, now), false)
  assert.equal(await validConfirmation(token, secret + 'x', now), false)
  assert.equal(await validConfirmation(token.replace(/.$/, token.endsWith('a') ? 'b' : 'a'), secret, now), false)
  assert.equal(await validConfirmation('invalid', secret, now), false)
  assert.equal(await validConfirmation(undefined, secret, now), false)
  assert.equal(CONFIRMATION_PATH, '/obrigado/diagnostico')
})

test('attribution accepts only bounded campaign values', () => {
  assert.deepEqual(campaignMetadata({ utm_source: ' google ', gclid: 'id', utm_campaign: 'a'.repeat(300), email: 'private', utm_term: null, utm_medium: [] }), { utm_source: 'google', gclid: 'id', utm_campaign: 'a'.repeat(256) })
  assert.deepEqual(campaignMetadata(null), {})
  assert.deepEqual(campaignMetadata([]), {})
})
