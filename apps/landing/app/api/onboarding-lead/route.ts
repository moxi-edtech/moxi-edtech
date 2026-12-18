const RATE_WINDOW_MS = 60_000
const RATE_MAX = 5

const rateStore = new Map<string, number[]>()

function isRateLimited(ip: string) {
  const now = Date.now()
  const windowStart = now - RATE_WINDOW_MS
  const entries = rateStore.get(ip)?.filter((timestamp) => timestamp > windowStart) ?? []
  entries.push(now)
  rateStore.set(ip, entries)
  return entries.length > RATE_MAX
}

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'

  if (isRateLimited(ip)) {
    return new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), { status: 429 })
  }

  const body = await request.json().catch(() => null)
  if (!body) {
    return new Response(JSON.stringify({ ok: false, error: 'invalid_payload' }), { status: 400 })
  }

  const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
  const escola = text(body.escola)
  const provincia = text(body.provincia)
  const municipio = text(body.municipio)
  const alunos = text(body.alunos)
  const contacto = text(body.contacto)
  const website = text(body.website)

  if (website) {
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }

  if (!escola || !provincia || !municipio || !alunos || !contacto) {
    return new Response(JSON.stringify({ ok: false, error: 'missing_fields' }), { status: 400 })
  }

  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contacto)
  const phone = contacto.replace(/[\s()-]/g, '')
  const isPhone = /^(?:\+244)?\d{9}$/.test(phone)
  if ((!isEmail && !isPhone) || contacto.length > 254 || escola.length > 255 ||
      provincia.length > 100 || municipio.length > 100 ||
      !['Até 400 alunos', '401 a 800 alunos', '801 a 1200 alunos', 'Mais de 1200 alunos'].includes(alunos)) {
    return Response.json({ ok: false, error: 'invalid_fields' }, { status: 400 })
  }

  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !supabaseKey) {
    return new Response(JSON.stringify({ ok: false, error: 'missing_config' }), { status: 500 })
  }

  const response = await fetch(`${supabaseUrl}/rest/v1/marketing_leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      // This form collects the school, not a contact name or diagnostic score.
      // Keep absent contact fields empty rather than inventing personal data.
      nome: '',
      escola,
      whatsapp: isPhone ? phone : '',
      email: isEmail ? contacto.toLowerCase() : '',
      score: 0,
      origem: 'onboarding_landing',
      metadata_json: { provincia, municipio, alunos_faixa: alunos },
    }),
  }).catch(() => null)

  if (!response?.ok) {
    console.error('[onboarding-lead] upstream write failed', { status: response?.status ?? 0 })
    return new Response(JSON.stringify({ ok: false, error: 'upstream_error' }), { status: 500 })
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200 })
}
