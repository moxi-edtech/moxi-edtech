import { academicReadError } from "@/lib/academic-year/read-error";
import { resolveAcademicYearScope, AcademicYearContextError } from "@/lib/academic-year/context";
//app/api/escolas/[id]/classes/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { supabaseServer } from '@/lib/supabaseServer'
import { authorizeEscolaAction } from '@/lib/escola/disciplinas'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { applyKf2ListInvariants } from '@/lib/kf2'

export const dynamic = 'force-dynamic'

// The catalogue is scoped by school and course. When a year is supplied,
 // use curriculum identity rather than classes.ano_letivo_id (legacy classes can be timeless).
export async function GET(req: NextRequest) {
  try {
    const s = await supabaseServer()
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    const { searchParams } = new URL(req.url)
    const escolaId = await resolveEscolaIdForUser(s as any, user.id, searchParams.get('escola_id'))
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Sem permissão' }, { status: 403 })
    const authz = await authorizeEscolaAction(s as any, escolaId, user.id, [])
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })
    const headers = new Headers({ Deprecation: 'true', Link: `</api/escolas/${escolaId}/classes>; rel="successor-version"` })
    const cursoId = searchParams.get('curso_id')
    const requestedYear = searchParams.get('ano_letivo_id')
    let query = s.from('classes').select('id, nome, curso_id, numero, ano_letivo_id').eq('escola_id', escolaId)
    if (cursoId) query = query.eq('curso_id', cursoId)
    if (requestedYear) {
      const year = await resolveAcademicYearScope(s as any, { escolaId, requestedAcademicYearId: requestedYear })
      let offers = s.from('curso_curriculos').select('classe_id, curso_id').eq('escola_id', escolaId).eq('ano_letivo_id', year.id).eq('status', 'published')
      if (cursoId) offers = offers.eq('curso_id', cursoId)
      const { data: curriculos, error: curriculumError } = await offers
      if (curriculumError) throw curriculumError
      const classIds = [...new Set((curriculos ?? []).map(c => c.classe_id).filter((id): id is string => Boolean(id)))]
      if (!classIds.length) return NextResponse.json({ ok: true, items: [] }, { headers })
      query = query.in('id', classIds)
    } else if (cursoId) {
      // Preserve the legacy admission selector's preference for offered classes.
      // A genuine empty offering can fall back to its course catalogue, never an error.
      const { data: offered, error: offeringError } = await s.from('vw_turmas_para_matricula')
        .select('classe_id').eq('escola_id', escolaId).eq('curso_id', cursoId).not('classe_id', 'is', null)
      if (offeringError) throw offeringError
      const ids = [...new Set((offered ?? []).map(row => row.classe_id).filter((id): id is string => Boolean(id)))]
      if (ids.length) query = query.in('id', ids)
    }
    query = applyKf2ListInvariants(query, { defaultLimit: 50, order: [{ column: 'nome', ascending: true }, { column: 'id', ascending: true }] })
    const { data, error } = await query
    if (error) throw error
    return NextResponse.json({ ok: true, items: data ?? [] }, { headers })
  } catch (e) {
    if (e instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status })
    const failure = academicReadError(e);
    if (failure) return NextResponse.json({ ok: false, error: failure.message, code: failure.code }, { status: failure.status });
    console.error('Erro ao consultar classes', e)
    return NextResponse.json({ ok: false, error: 'Não foi possível consultar as classes.' }, { status: 503 })
  }
}

// --- NOVO MÉTODO POST (Para criar classes manualmente) ---
export async function POST(req: NextRequest) {
  try {
    const s = await supabaseServer()
    const headers = new Headers()
    
    // 1. Auth
    const { data: userRes } = await s.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    // 2. Escola
    const escolaId = await resolveEscolaIdForUser(s as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 400 })

    const authz = await authorizeEscolaAction(s as any, escolaId, user.id, ['configurar_escola', 'gerenciar_disciplinas'])
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    headers.set('Deprecation', 'true')
    headers.set('Link', `</api/escolas/${escolaId}/classes>; rel="successor-version"`)

    const body = await req.json()
    const { nome, curso_id, ordem } = body // Captura curso_id, pois a constraint exige (escola+curso+nome)

    if (!nome) {
        return NextResponse.json({ ok: false, error: "Nome da classe é obrigatório" }, { status: 400 })
    }

    // 3. Insert com tratamento de duplicidade
    const { data, error } = await s
        .from('classes')
        .insert({
            escola_id: escolaId,
            nome,
            curso_id: curso_id || null, // Importante passar o curso se houver
            ordem: ordem || 0
        })
        .select()
        .single()

    if (error) {
        // [TRATAMENTO DE DUPLICIDADE]
        if (error.code === '23505') {
            return NextResponse.json(
                { ok: false, error: `A classe "${nome}" já existe neste curso/escola.` },
                { status: 409, headers }
            )
        }
        throw error
    }

    return NextResponse.json({ ok: true, data, message: "Classe criada com sucesso" }, { headers })

  } catch (e: any) {
    console.error("Erro POST Classes:", e)
    return NextResponse.json({ ok: false, error: e.message || String(e) }, { status: 500 })
  }
}
