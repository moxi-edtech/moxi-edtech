import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// Same per-student portfolio and financial status used by Cobranças.
// Caller must already have authorized the school and the active academic year.
export async function getSecretariaOverdueCount(
  supabase: SupabaseClient,
  escolaId: string,
  ano: number | null | undefined,
): Promise<number | null> {
  if (!escolaId || typeof ano !== "number" || !Number.isSafeInteger(ano)) return null;
  try {
    const { count, error } = await supabase.from("vw_financeiro_carteira_alunos")
      .select("aluno_id", { count: "exact", head: true })
      .eq("escola_id", escolaId)
      .eq("ano_letivo", ano)
      .eq("status_financeiro", "atrasado");
    return !error && typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null;
  } catch {
    return null;
  }
}
