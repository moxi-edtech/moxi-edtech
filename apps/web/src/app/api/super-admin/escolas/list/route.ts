import { NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabaseServer'
import { parsePlanTier, type PlanTier } from '@/config/plans'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { schoolNamePattern } from '@/lib/super-admin/school-name-pattern'
import { isSuperAdminRole } from '@/lib/auth/requireSuperAdminAccess'

type EscolaItem = {
  id: string
  nome: string | null
  status: string | null
  plano: PlanTier | null
  last_access: string | null
  total_alunos: number
  total_professores: number
  cidade: string | null
  estado: string | null
}

const INELIGIBLE_PROVISION_STATUSES = new Set([
  'cancelada',
  'cancelado',
  'excluida',
  'excluido',
  'inactive',
  'inativa',
  'inativo',
  'suspensa',
  'suspenso',
])

function isEligibleForProvision(status: string | null) {
  if (!status) return true
  return !INELIGIBLE_PROVISION_STATUSES.has(status.trim().toLowerCase())
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('mode')

    // Auth: only super_admin
    const s = await supabaseServer()
    const { data: sess } = await s.auth.getUser()
    const user = sess?.user
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    }
    const { data: rows } = await s.from('profiles').select('role').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1)
    const role = (rows?.[0] as any)?.role as string | undefined
    if (!isSuperAdminRole(role)) {
      return NextResponse.json({ ok: false, error: 'Somente Super Admin' }, { status: 403 })
    }

    // Minimal, bounded directory for the configuration workspace. An explicit
    // school is resolved independently of the current search/page.
    if (mode === 'settings-target') {
      const headers = { 'Cache-Control': 'private, no-store' }
      const schoolId = searchParams.get('schoolId')
      const response = (data: object, status = 200) => NextResponse.json(data, { status, headers })
      const base = s.from('escolas').select('id, nome').neq('status', 'excluida')
      if (schoolId !== null) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(schoolId)) {
          return response({ ok: false, error: 'Escola inválida.' }, 400)
        }
        const { data, error } = await base.eq('id', schoolId).maybeSingle()
        if (error) return response({ ok: false, error: 'Não foi possível consultar a escola.' }, 503)
        if (!data) return response({ ok: false, error: 'Escola não encontrada.' }, 404)
        return response({ ok: true, item: data })
      }
      const term = (searchParams.get('q') ?? '').trim()
      const rawOffset = searchParams.get('offset') ?? '0'
      const offset = Number(rawOffset)
      if (term.length > 120 || !/^\d+$/.test(rawOffset) || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
        return response({ ok: false, error: 'Pesquisa inválida.' }, 400)
      }
      const pageSize = 25
      const filtered = term ? base.filter('nome', 'imatch', schoolNamePattern(term)) : base
      const page = applyKf2ListInvariants(filtered, {
        limit: pageSize + 1, offset, order: [{ column: 'nome', ascending: true }, { column: 'id', ascending: true }]
      })
      const { data, error } = await page
      if (error) return response({ ok: false, error: 'Não foi possível consultar as escolas.' }, 503)
      const items = data ?? []
      return response({ ok: true, items: items.slice(0, pageSize), nextOffset: items.length > pageSize && offset + pageSize <= 10000 ? offset + pageSize : null })
    }

    // Função auxiliar para montar resposta a partir de uma consulta
    const orderByNome = [
      { column: 'nome', ascending: true },
      { column: 'id', ascending: false },
    ]

    async function queryWith(client: any) {
      // Tenta via view consolidada
      let query = client
        .from('escolas_view' as any)
        .select('id, nome, status, plano_atual, plano, last_access, total_alunos, total_professores, cidade, estado')
        .neq('status', 'excluida' as any)

      query = applyKf2ListInvariants(query, { defaultLimit: 1000, order: orderByNome });

      const { data, error } = await query

      if (!error) {
        const items: EscolaItem[] = (data || []).map((e: any) => ({
          id: String(e.id),
          nome: e.nome ?? null,
          status: e.status ?? null,
          plano: e.plano_atual ? parsePlanTier(e.plano_atual) : e.plano ? parsePlanTier(e.plano) : null,
          last_access: e.last_access ?? null,
          total_alunos: Number(e.total_alunos ?? 0),
          total_professores: Number(e.total_professores ?? 0),
          cidade: e.cidade ?? null,
          estado: e.estado ?? null,
        }))
        return { ok: true as const, items }
      }

      const code = (error as any)?.code as string | undefined
      const msg = (error as any)?.message as string | undefined
      const isMissingView = (
        code === '42P01' ||
        (msg && /does not exist|relation .* does not exist|schema cache|Could not find .* in the schema cache/i.test(msg))
      )
      if (!isMissingView) {
        return { ok: false as const, error }
      }

      // Fallback: usa tabela 'escolas' com subset de colunas
      let fallbackQuery = client
        .from('escolas' as any)
        .select('id, nome, status, plano_atual, endereco')
        .neq('status', 'excluida' as any)
      
      fallbackQuery = applyKf2ListInvariants(fallbackQuery, { defaultLimit: 1000, order: orderByNome });
      
      const { data: raw, error: e2 } = await fallbackQuery;
      if (e2) {
        return { ok: false as const, error: e2 }
      }

      const items: EscolaItem[] = (raw || []).map((e: any) => ({
        id: String(e.id),
        nome: e.nome ?? null,
        status: e.status ?? null,
        plano: e.plano_atual ? parsePlanTier(e.plano_atual) : e.plano ? parsePlanTier(e.plano) : null,
        last_access: null,
        total_alunos: 0,
        total_professores: 0,
        cidade: e.endereco ?? null,
        estado: null,
      }))
      if (process.env.NODE_ENV !== 'production') {
        const reason = msg || code || 'unknown'
        console.warn(`[super-admin/escolas/list] Fallback ativo: usando tabela 'escolas'. reason=${reason}; items=${items.length}`)
      }
      return { ok: true as const, items }
    }

    const r2 = await queryWith(s as any)
    if (r2.ok) {
      const items = mode === 'provision-target'
        ? r2.items.filter((item) => isEligibleForProvision(item.status))
        : r2.items

      return NextResponse.json({ ok: true, items })
    }
    return NextResponse.json({ ok: false, error: (r2 as any).error?.message || 'Erro ao listar escolas' }, { status: 400 })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
