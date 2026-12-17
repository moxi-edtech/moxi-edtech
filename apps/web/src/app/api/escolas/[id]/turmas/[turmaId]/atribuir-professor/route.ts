import { handleAtribuirProfessor } from '@/lib/professores/atribuir-professor.server'

// POST /api/escolas/:id/turmas/:turmaId/atribuir-professor
// Canonical entry point; the single implementation lives in
// lib/professores/atribuir-professor.server and runs in one pass.
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; turmaId: string }> }
) {
  const { id: escolaId, turmaId } = await ctx.params
  return handleAtribuirProfessor(req, { params: Promise.resolve({ id: turmaId }), escolaId })
}
