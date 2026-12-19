import { supabaseServerTyped } from '@/lib/supabaseServer'
import type { Database } from '~types/supabase'
import { reportProfessor404 } from "@/lib/server/professor-http-404";
import { handleProfessorPautaGet } from '@/lib/professor/pauta-get'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

export async function GET(req: Request) {
  const supabase = await supabaseServerTyped<Database>()
  return handleProfessorPautaGet(req, { supabase, reportProfessor404 })
}
