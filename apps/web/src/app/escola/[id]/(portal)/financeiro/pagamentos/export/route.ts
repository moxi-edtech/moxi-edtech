import { NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabaseServer'
import { requireRoleInSchool } from '@/lib/authz'
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from '@/lib/roles'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { aplicarFiltroPagamentos, filtrarPeriodoPagamentos, lerFiltroPagamentos } from '@/lib/financeiro/periodo-pagamentos'
import { todayLuanda } from '@/lib/secretaria/expediente'
import { limparPesquisa, pesquisarPagamentos } from '@/lib/financeiro/pesquisa-pagamentos'
import type { Database } from '~types/supabase'

type PagamentoRow = Database['public']['Tables']['pagamentos']['Row']

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await supabaseServer()
    const url = new URL(req.url)
    const format = (url.searchParams.get('format') || 'csv').toLowerCase()
    const q = limparPesquisa(url.searchParams.get('q'))
    const days = url.searchParams.get('days') || '30'

    const { data: userRes } = await s.auth.getUser()
    const escolaId = userRes?.user ? await resolveEscolaIdForUser(s, userRes.user.id, (await params).id) : null
    if (!escolaId) {
      return NextResponse.json([])
    }

    const { error: roleError } = await requireRoleInSchool({
      supabase: s as any,
      escolaId,
      roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP, 'admin_secretaria', 'diretor'],
    })
    if (roleError) return roleError

    const hoje = todayLuanda()
    const consultaBase = () => aplicarFiltroPagamentos(filtrarPeriodoPagamentos(s
      .from('pagamentos')
      .select('id, status, valor_pago, metodo, referencia, created_at')
      .eq('escola_id', escolaId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(5000), days, hoje), lerFiltroPagamentos(url.searchParams))

    const { data: rows, error, demasiadoAmpla } = await pesquisarPagamentos<PagamentoRow>(s, escolaId, q, 5000, consultaBase)
    if (error) return NextResponse.json({ error }, { status: demasiadoAmpla ? 400 : 500 })

    const ts = new Date().toISOString().replace(/[:.]/g, '-')
    if (format === 'json') {
      const res = NextResponse.json(rows)
      res.headers.set('Content-Disposition', `attachment; filename="pagamentos_${ts}.json"`)
      return res
    }

    const csvEscape = (val: unknown) => {
      const s = String(val ?? '')
      const escaped = s.replace(/"/g, '""')
      return `"${escaped}"`
    }
    const header = ['id', 'status', 'valor_pago', 'metodo', 'referencia', 'created_at']
    const csv = [header.map(csvEscape).join(','), ...rows.map((r) => header.map(k => csvEscape(r[k as keyof PagamentoRow])).join(','))].join('\n')
    return new NextResponse(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="pagamentos_${ts}.csv"` } })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
