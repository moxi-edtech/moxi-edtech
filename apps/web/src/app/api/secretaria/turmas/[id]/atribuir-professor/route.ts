import { handleAtribuirProfessor } from '@/lib/professores/atribuir-professor.server'

// POST /api/secretaria/turmas/:id/atribuir-professor
// Legacy alias kept for compatibility. It calls the canonical handler
// directly — never forwards over HTTP — so authentication, authorization
// and the write attempt happen exactly once, including on error.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handleAtribuirProfessor(req, { params: ctx.params, legacy: true })
}
