import { supabaseRestHeaders } from './supabase-rest-headers'
import { UUID, type LeadIntent } from './lead-confirmation'

/** Escritor único dos pedidos comerciais: grava CRM e marketing numa só transacção. Só servidor. */
export type CommercialLead = {
  submissionId: string; intent: LeadIntent; nome: string; escola: string; phone: string; email: string
  alunos: number; score: number; answers: Record<string, number>; afiliado: string | null; metadata: Record<string, unknown>
}
export type CommercialLeadResult = { ok: true; id: string } | { ok: false; error: string; status: number }

export async function saveCommercialLead(lead: CommercialLead): Promise<CommercialLeadResult> {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { ok: false, error: 'missing_config', status: 500 }
  try {
    const response = await fetch(url + '/rest/v1/rpc/klasse_landing_commercial_lead_v1', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...supabaseRestHeaders(key) },
      body: JSON.stringify({ p_submission_id: lead.submissionId, p_intent: lead.intent, p_nome: lead.nome, p_escola: lead.escola, p_phone: lead.phone, p_email: lead.email, p_alunos: lead.alunos, p_score: lead.score, p_answers: lead.answers, p_afiliado: lead.afiliado, p_metadata: lead.metadata }),
    })
    if (!response.ok) return { ok: false, error: 'upstream_error', status: 502 }
    const receipt = await response.json()
    if (receipt?.ok === false && receipt?.error === 'submission_conflict') return { ok: false, error: 'submission_conflict', status: 409 }
    if (receipt?.ok !== true || !UUID.test(receipt.id ?? '') || !UUID.test(receipt.crm_lead_id ?? '')) return { ok: false, error: 'unconfirmed_lead', status: 502 }
    return { ok: true, id: receipt.id }
  } catch { return { ok: false, error: 'upstream_error', status: 502 } }
}
