import { NextResponse } from 'next/server'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import type { Database } from '~types/supabase'
import { AcademicYearContextError, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { readTeacherAssignments, TeacherAssignmentReadError } from '@/lib/professor/read-teacher-assignments'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const supabase = await supabaseServerTyped<Database>()
    const { data: auth } = await supabase.auth.getUser()
    if (!auth?.user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: auth.user.id, requestedAcademicYearId: url.searchParams.get('ano_letivo_id'),
      requestedEscolaId: url.searchParams.get('escola_id'), operation: 'READ',
    })
    const { items, candidateTurmaCount } = await readTeacherAssignments(supabase, auth.user.id, academicContext)
    return NextResponse.json({ ok: true, escola_id: academicContext.escolaId, context: academicContext, items,
      ...(url.searchParams.get('debug') === '1' ? { debug: { total: items.length, candidate_turmas: candidateTurmaCount } } : {}),
    })
  } catch (err) {
    if (err instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: err.code, message: err.message }, { status: err.status })
    if (err instanceof TeacherAssignmentReadError) return NextResponse.json({ ok: false, error: err.message }, { status: err.status })
    console.error({ event: 'academico.atribuicoes_read', error_code: 'UNEXPECTED_ERROR' })
    return NextResponse.json({ ok: false, error: 'Não foi possível consultar as atribuições.' }, { status: 500 })
  }
}
