// Formulários de leads do Google Ads (webhook).
// https://developers.google.com/google-ads/webhook/docs/implementation
import type { CommercialLead } from './commercial-lead'

const encoder = new TextEncoder()
const sha256 = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))

/** Compara os resumos, para o tempo de resposta não revelar a chave. */
export async function validGoogleKey(received: unknown, expected: string) {
  if (typeof received !== 'string' || !received) return false
  const [a, b] = await Promise.all([sha256(received), sha256(expected)])
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0
}

/** O Google pode entregar o mesmo pedido mais do que uma vez: o mesmo lead_id dá sempre o mesmo UUID. */
export async function submissionIdFor(leadId: string) {
  const bytes = (await sha256('google-lead-form:' + leadId)).slice(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export const UNKNOWN_SCHOOL = 'Escola por confirmar'
const text = (value: unknown, max = 256) =>
  (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '').trim().slice(0, max)

/** Campos desconhecidos são ignorados, como o Google pede. null: falta um dado sem o qual o CRM recusa o pedido. */
export async function parseGoogleLead(body: Record<string, unknown>): Promise<CommercialLead | null> {
  const answers = new Map<string, string>()
  let schoolQuestion = ''
  for (const column of Array.isArray(body.user_column_data) ? body.user_column_data : []) {
    const id = text(column?.column_id), value = text(column?.string_value)
    if (!id || !value) continue
    answers.set(id, value)
    // Pergunta escrita por nós no formulário ("Nome da escola"), quando não se usa o campo de empresa.
    if (!schoolQuestion && /escola|col[eé]gio/i.test(text(column?.column_name) + ' ' + id)) schoolQuestion = value
  }
  const first = (...ids: string[]) => ids.map(id => answers.get(id)).find(Boolean) ?? ''
  const leadId = text(body.lead_id, 512)
  const nome = (first('FULL_NAME') || [first('FIRST_NAME'), first('LAST_NAME')].filter(Boolean).join(' ')).slice(0, 120)
  const email = first('EMAIL', 'WORK_EMAIL').toLowerCase()
  const phone = first('PHONE_NUMBER', 'PHONE_NUMBER_VERIFIED', 'WORK_PHONE').replace(/[\s()-]/g, '')
  const school = (first('COMPANY_NAME') || schoolQuestion).slice(0, 160)
  if (!leadId || nome.length < 2 || email.length > 254 || !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?\d{9,15}$/.test(phone)) return null

  const known = (entries: Record<string, string>) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value))
  return {
    submissionId: await submissionIdFor(leadId), intent: 'demonstracao', nome, email, phone,
    escola: school.length < 2 ? UNKNOWN_SCHOOL : school,
    alunos: 0, score: 0, answers: {}, afiliado: null,
    metadata: {
      pathname: 'google-lead-form',
      // Mesmas chaves dos pedidos do site: a ficha e os filtros do CRM mostram "Google Ads" e a campanha.
      utm: known({ utm_source: 'google', utm_medium: 'lead_form', gclid: text(body.gcl_id), gad_campaignid: text(body.campaign_id) }),
      google_lead: known({ lead_id: leadId, form_id: text(body.form_id), asset_group_id: text(body.asset_group_id), submitted_at: text(body.lead_submit_time, 40) }),
    },
  }
}
