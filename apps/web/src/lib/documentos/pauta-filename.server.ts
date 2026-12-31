import type { SupabaseClient } from "@supabase/supabase-js";
import { pautaFilename, PAUTA_TURMA_NAME_FIELDS } from "./pauta-filename";

/** Called only after existing document authorization. Keep authenticated RLS and tenant scope.
 * A metadata failure never blocks an otherwise-authorized document. */
export async function readPautaFilename(db: SupabaseClient<any>, escolaId: string, turmaId: string | null | undefined, yearId?: string): Promise<string> {
  if (!turmaId) return pautaFilename(undefined);
  try {
    let query = db.from("turmas").select(PAUTA_TURMA_NAME_FIELDS).eq("escola_id", escolaId).eq("id", turmaId);
    if (yearId) query = query.eq("session_id", yearId);
    const { data, error } = await query.maybeSingle();
    return pautaFilename(error ? undefined : data ?? undefined);
  } catch {
    return pautaFilename(undefined);
  }
}
