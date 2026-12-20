import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { getLuandaDate, isAcademicYearExpired } from "@/lib/operacoes-academicas/academic-year-rollover-gate";

export async function readTransitionYears(db: SupabaseClient<Database>, school: string, previous: boolean) {
  const today = getLuandaDate();
  const current = await db.from("anos_letivos").select("id,ano,data_inicio,data_fim")
    .eq("escola_id",school).eq("ativo",true).is("arquivado_em",null).limit(2).maybeSingle();
  const year = current.data;
  if (current.error || !year?.data_inicio || !year.data_fim || year.data_inicio > today ||
      year.data_fim < year.data_inicio || typeof year.ano !== "number") return null;
  const expired = isAcademicYearExpired(year.data_fim,today);
  const last = previous ? await db.from("anos_letivos").select("id,ano")
    .eq("escola_id",school).eq("ativo",false).lt("ano",year.ano)
    .lt("data_fim",today).lte("data_fim",year.data_inicio)
    .order("ano",{ascending:false}).order("id").limit(1).maybeSingle() : null;
  return { current: year, expired, previous: last?.error ? null : last?.data ?? null };
}
