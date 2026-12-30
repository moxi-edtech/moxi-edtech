// Signed, short-lived proof of a persisted and CRM-linked commercial lead.
export type LeadIntent = 'demonstracao' | 'diagnostico'
export const confirmationPath = (intent: LeadIntent) => '/obrigado/' + intent
export const confirmationCookie = (intent: LeadIntent) => '__Host-klasse-' + intent + '-confirmation'
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TTL_SECONDS = 600
const enc = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
async function key(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
export async function issueConfirmation(secret: string | undefined, intent: LeadIntent, leadId: string, now = Date.now()) {
  if (!secret || secret.length < 32 || !UUID.test(leadId)) return null
  // Stable opaque event ID; never send the database record ID, e-mail or phone to Google.
  const eventId = hex(new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode('conversion:' + intent + ':' + leadId))))
  const value = intent + '.' + eventId + '.' + (Math.floor(now / 1000) + TTL_SECONDS)
  const sig = hex(new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(value))))
  return confirmationCookie(intent) + '=' + value + '.' + sig + '; Path=/; Max-Age=' + TTL_SECONDS + '; HttpOnly; Secure; SameSite=Lax'
}
export async function readConfirmation(token: string | undefined, secret: string | undefined, intent: LeadIntent, now = Date.now()): Promise<string | null> {
  if (!token || !secret || secret.length < 32) return null
  const [kind, id, expiry, sig, ...extra] = token.split('.')
  const exp = Number(expiry), seconds = Math.floor(now / 1000)
  if (extra.length || kind !== intent || !/^[a-f0-9]{64}$/.test(id ?? '') || !/^\d{10}$/.test(expiry ?? '') || exp <= seconds || exp > seconds + TTL_SECONDS || !/^[a-f0-9]{64}$/.test(sig ?? '')) return null
  const bytes = Uint8Array.from(sig.match(/../g)!, part => parseInt(part, 16))
  return await crypto.subtle.verify('HMAC', await key(secret), bytes, enc.encode(kind + '.' + id + '.' + expiry)) ? id : null
}
export const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'gclid', 'gbraid', 'wbraid', 'gad_campaignid', 'gad_source'] as const
export function campaignMetadata(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const result: Record<string, string> = {}
  for (const name of campaignKeys) {
    const value = (input as Record<string, unknown>)[name]
    if (typeof value === 'string' && value.trim()) result[name] = value.trim().slice(0, 256)
  }
  return result
}
