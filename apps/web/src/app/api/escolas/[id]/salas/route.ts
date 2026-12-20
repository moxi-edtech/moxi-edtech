import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTurmasManage } from '@/lib/escola/disciplinas'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const BodySchema = z.object({
  nome: z.string().trim().min(2),
  tipo: z.string().trim().optional().nullable(),
  capacidade: z.number().int().positive().optional().nullable(),
  turma_id: z.string().uuid().optional(),
  ano_letivo_id: z.string().uuid().optional(),
}).refine(v=>Boolean(v.turma_id)===Boolean(v.ano_letivo_id),{message:'Confirme a turma e o ano lectivo.'})

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const start = Date.now()
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: escolaId } = await ctx.params
    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId)
    if (!escolaIdResolved) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const authz = await authorizeTurmasManage(supabase as any, escolaIdResolved, user.id)
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    const cursor = new URL(req.url).searchParams.get('cursor')
    if (cursor !== null && !z.string().uuid().safeParse(cursor).success) {
      return NextResponse.json({ ok: false, error: 'Cursor inválido' }, { status: 400 })
    }
    // Stable keyset pagination: every query is tenant-scoped and bounded.
    let query = supabase.from('salas')
      .select('id, nome, tipo, capacidade')
      .eq('escola_id', escolaIdResolved)
      .order('id', { ascending: true })
      .limit(50)
    if (cursor !== null) query = query.gt('id', cursor)
    const { data, error } = await query
    if (error) return NextResponse.json({ ok: false, error: 'Não foi possível consultar as salas.' }, { status: 400 })
    const items = data || []
    const next_cursor = items.length === 50 ? items[items.length - 1].id : null
    const response = NextResponse.json({ ok: true, items, next_cursor }, { headers: { 'Cache-Control': 'private, no-store' } })
    response.headers.set('Server-Timing', `app;dur=${Date.now() - start}`)
    return response
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const start = Date.now()
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: escolaId } = await ctx.params
    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId)
    if (!escolaIdResolved) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }

    if(parsed.data.turma_id&&parsed.data.ano_letivo_id){
      const {data,error}=await (supabase as any).rpc("pedagogical_timetable_create_room_v1",{p_school:escolaIdResolved,p_turma:parsed.data.turma_id,p_year:parsed.data.ano_letivo_id,p_nome:parsed.data.nome,p_capacidade:parsed.data.capacidade??null});
      if(error||!data?.id)return NextResponse.json({ok:false,error:error?.code==="42501"?"Sem permissão para criar sala nesta turma.":"Não foi possível confirmar a sala."},{status:error?.code==="42501"?403:409});
      return NextResponse.json({ok:true,item:data});
    }
    const authz = await authorizeTurmasManage(supabase as any, escolaIdResolved, user.id)
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    const { data, error } = await supabase
      .from('salas')
      .insert({
        escola_id: escolaIdResolved,
        nome: parsed.data.nome,
        tipo: parsed.data.tipo ?? null,
        capacidade: parsed.data.capacidade ?? null,
      })
      .select('id, nome, tipo, capacidade')
      .maybeSingle()

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })

    if(!data?.id)return NextResponse.json({ok:false,error:'Não foi possível confirmar a sala guardada.'},{status:409})
    const response = NextResponse.json({ ok: true, item: data })
    response.headers.set('Server-Timing', `app;dur=${Date.now() - start}`)
    return response
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const start = Date.now()
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: escolaId } = await ctx.params
    const { searchParams } = new URL(req.url)
    const salaId = searchParams.get('id')

    if (!salaId) return NextResponse.json({ ok: false, error: 'ID da sala é obrigatório' }, { status: 400 })

    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId)
    if (!escolaIdResolved) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const authz = await authorizeTurmasManage(supabase as any, escolaIdResolved, user.id)
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    const { data, error } = await supabase
      .from('salas')
      .delete()
      .eq('id', salaId)
      .eq('escola_id', escolaIdResolved)
      .select('id').maybeSingle()

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })

    if(data?.id!==salaId)return NextResponse.json({ok:false,error:'A sala não foi removida. Actualize a lista.'},{status:409})
    const response = NextResponse.json({ ok: true })
    response.headers.set('Server-Timing', `app;dur=${Date.now() - start}`)
    return response
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

