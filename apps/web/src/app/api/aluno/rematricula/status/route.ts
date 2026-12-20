import { NextResponse } from 'next/server'
import { getAlunoContext } from '@/lib/alunoContext'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { resolveRematriculaEligibility } from '@/lib/rematricula/resolve-eligibility-server'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { supabase, ctx } = await getAlunoContext()
    if (!ctx || !ctx.alunoId || !ctx.escolaId) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    }

    const { alunoId } = ctx
    const escolaId = await resolveEscolaIdForUser(supabase, ctx.userId, ctx.escolaId)
    if (!escolaId || escolaId !== ctx.escolaId) {
      return NextResponse.json({ ok: false, error: 'Sem acesso à escola do aluno.' }, { status: 403 })
    }
    return NextResponse.json(await resolveRematriculaEligibility(supabase, escolaId, alunoId))

  } catch (err: any) {
    console.error('Rematricula Status Error:', err)
    return NextResponse.json({ ok: false, error: 'Erro ao verificar elegibilidade' }, { status: 500 })
  }
}
