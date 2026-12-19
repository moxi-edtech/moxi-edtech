import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { requireRoleInSchool } from '@/lib/authz'
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from '@/lib/roles'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { runBoletimBatch } from '@/lib/documentos/boletim-batch'
import { lerTerritorioEscola } from '@/lib/documentos/escolaTerritorio.server'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const BodySchema = z.object({
  turma_id: z.string().uuid(),
  ano_letivo_id: z.string().uuid(),
  alunos_ids: z.array(z.string().uuid()).optional(),
})

export async function POST(request: Request) {
  const supabase = await supabaseServerTyped<any>()
  const { data: auth } = await supabase.auth.getUser()
  const user = auth?.user
  if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401, headers: NO_STORE })

  const parsed = BodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Pedido inválido: turma e ano lectivo são obrigatórios.' }, { status: 400, headers: NO_STORE })
  }

  let academicContext
  try {
    academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: parsed.data.ano_letivo_id,
      operation: 'WRITE',
    })
  } catch (error) {
    if (error instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: error.status, headers: NO_STORE })
    }
    return NextResponse.json({ ok: false, error: 'Não foi possível validar o ano lectivo.' }, { status: 503, headers: NO_STORE })
  }

  // Turma resolvida dentro do tenant do contexto: turma de outra escola é
  // indistinguível de inexistente (404, sem fuga de existência).
  const { data: turma, error: turmaError } = await supabase
    .from('turmas')
    .select('id, escola_id, nome, ano_letivo, classes(nome), cursos(nome)')
    .eq('id', parsed.data.turma_id)
    .eq('escola_id', academicContext.escolaId)
    .maybeSingle()
  if (turmaError) return NextResponse.json({ ok: false, error: 'Não foi possível consultar a turma.' }, { status: 503, headers: NO_STORE })
  if (!turma) return NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404, headers: NO_STORE })

  try {
    await assertAcademicYearEntity(supabase, {
      table: 'turmas',
      entityId: turma.id,
      escolaId: academicContext.escolaId,
      anoLetivoId: academicContext.anoLetivoId,
    })
  } catch (error) {
    if (error instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: error.message, code: error.code }, { status: error.status, headers: NO_STORE })
    }
    return NextResponse.json({ ok: false, error: 'Não foi possível validar o ano lectivo da turma.' }, { status: 503, headers: NO_STORE })
  }

  const { error: authError } = await requireRoleInSchool({
    supabase,
    escolaId: academicContext.escolaId,
    roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP],
  })
  if (authError) return authError

  const { data: escola, error: escolaError } = await supabase
    .from('escolas')
    .select('nome')
    .eq('id', academicContext.escolaId)
    .maybeSingle()
  if (escolaError) return NextResponse.json({ ok: false, error: 'Não foi possível consultar a escola.' }, { status: 503, headers: NO_STORE })

  const territorio = await lerTerritorioEscola(supabase, academicContext.escolaId)
  const { status, payload } = await runBoletimBatch({
    supabase,
    escolaId: academicContext.escolaId,
    escolaNome: escola?.nome ?? null,
    provinciaCodigo: territorio.provinciaCodigo,
    municipioCodigo: territorio.municipioCodigo,
    turma: {
      id: turma.id,
      nome: turma.nome ?? null,
      classeNome: (turma as any).classes?.nome ?? null,
      cursoNome: (turma as any).cursos?.nome ?? null,
      anoLetivo: turma.ano_letivo ?? null,
    },
    anoLetivoId: academicContext.anoLetivoId,
    alunosIds: parsed.data.alunos_ids,
    userId: user.id,
  })
  return NextResponse.json({ ...payload, context: academicContext }, { status, headers: NO_STORE })
}
