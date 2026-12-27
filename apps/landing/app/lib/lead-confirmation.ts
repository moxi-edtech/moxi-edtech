// Short-lived, signed proof that the diagnostic writer confirmed a lead.
// No contact information is placed in URLs or cookies.
export const CONFIRMATION_PATH = '/obrigado/diagnostico'
export const CONFIRMATION_COOKIE = '__Host-klasse-diagnosis-confirmation'
const TTL_SECONDS = 600
const enc = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function key(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function issueConfirmation(secret: string | undefined, now = Date.now()) {
  if (!secret || secret.length < 32) return null
  const value = `${crypto.randomUUID()}.${Math.floor(now / 1000) + TTL_SECONDS}`
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(value)))
  return `${CONFIRMATION_COOKIE}=${value}.${hex(sig)}; Path=/; Max-Age=${TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`
}

export async function validConfirmation(token: string | undefined, secret: string | undefined, now = Date.now()) {
  if (!token || !secret || secret.length < 32) return false
  const [id, expiry, sig, ...extra] = token.split('.')
  const exp = Number(expiry)
  const seconds = Math.floor(now / 1000)
  if (extra.length || !UUID.test(id) || !/^\d{10}$/.test(expiry ?? '') || exp <= seconds || exp > seconds + TTL_SECONDS || !/^[a-f0-9]{64}$/.test(sig ?? '')) return false
  const bytes = Uint8Array.from(sig.match(/../g)!, part => parseInt(part, 16))
  return crypto.subtle.verify('HMAC', await key(secret), bytes, enc.encode(`${id}.${expiry}`))
}

// Explicit allowlist; do not persist arbitrary query strings or user data.
export const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'gclid', 'gbraid', 'wbraid'] as const
export function campaignMetadata(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const result: Record<string, string> = {}
  for (const name of campaignKeys) {
    const value = (input as Record<string, unknown>)[name]
    if (typeof value === 'string' && value.trim()) result[name] = value.trim().slice(0, 256)
  }
  return result
}
