import { saveCommercialLead } from '../../lib/commercial-lead'
import { parseGoogleLead, validGoogleKey } from '../../lib/google-lead'

const MAX_BODY = 32_000
const reply = (status: number, message?: string) =>
  new Response(JSON.stringify(message ? { message } : {}), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

// 4XX: o Google não repete. 5XX: o Google volta a tentar. Nunca registar aqui dados de contacto nem a chave.
export async function POST(request: Request) {
  const expected = process.env.KLASSE_GOOGLE_LEAD_KEY
  if (!expected || expected.length < 24) return reply(503, 'not_configured')
  const raw = await request.text().catch(() => '')
  if (!raw || raw.length > MAX_BODY) return reply(400, 'invalid_payload')
  let body: unknown
  try { body = JSON.parse(raw) } catch { return reply(400, 'invalid_payload') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, 'invalid_payload')
  const payload = body as Record<string, unknown>
  if (!await validGoogleKey(payload.google_key, expected)) return reply(401, 'invalid_key')
  // "Enviar dados de teste" no Google Ads: confirma o endereço e a chave, sem criar um contacto falso no CRM.
  if (payload.is_test === true) return reply(200)
  const lead = await parseGoogleLead(payload)
  if (!lead) {
    console.warn('google-lead: pedido recusado por falta de dados')
    return reply(422, 'missing_fields')
  }
  const saved = await saveCommercialLead(lead)
  if (saved.ok) return reply(200)
  console.error('google-lead: ' + saved.error)
  return reply(saved.status, saved.error)
}
