import type { supabaseServer } from "@/lib/supabaseServer";

type Enrollment = { session_id: string | null; data_inicio_financeiro: string | null; import_id: string | null };
type Calendar = { id: string; data_inicio: string | null; data_fim: string | null };
type Competence = { ano_referencia: number | null; mes_referencia: number | null };

function monthIndex(value: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const year = Number(value.slice(0,4)), month = Number(value.slice(5,7));
  return month >= 1 && month <= 12 ? year * 12 + month - 1 : null;
}

/** Display only. No synthetic obligation, amount, paid state or payment identifier. */
export function deriveLegacyCompetencies(
  enrollments: readonly Enrollment[], calendars: readonly Calendar[], existing: readonly Competence[],
  fromYear?: number, toYear?: number,
): string[] {
  const bySession = new Map(calendars.map(c => [c.id,c]));
  const occupied = new Set(existing.map(m => Number(m.ano_referencia) * 12 + Number(m.mes_referencia) - 1));
  const result = new Set<string>();
  for (const enrollment of enrollments) {
    if (!enrollment.import_id || !enrollment.session_id) continue;
    const calendar = bySession.get(enrollment.session_id);
    const first = monthIndex(calendar?.data_inicio ?? null);
    const last = monthIndex(calendar?.data_fim ?? null);
    const cutoff = monthIndex(enrollment.data_inicio_financeiro);
    if (first === null || last === null || cutoff === null || last < first || last - first > 24 || cutoff > last) continue;
    const start = Math.max(first, fromYear === undefined ? first : fromYear * 12);
    const end = Math.min(cutoff - 1,last,toYear === undefined ? last : toYear * 12 + 11);
    for (let month = start; month <= end; month++) {
      if (occupied.has(month)) continue;
      result.add(`${Math.floor(month / 12)}-${String(month % 12 + 1).padStart(2,"0")}`);
    }
  }
  return [...result].sort();
}

/** Uses the caller's authenticated RLS-scoped client, no elevated reads. */
export async function loadLegacyCompetencies(
  db: Awaited<ReturnType<typeof supabaseServer>>,
  { escolaId, alunoId, selectedYear, fromYear, toYear }: { escolaId: string; alunoId: string; selectedYear?: number | null; fromYear?: number; toYear?: number },
): Promise<string[]> {
  let query = db.from("matriculas").select("session_id,data_inicio_financeiro,import_id")
    .eq("escola_id",escolaId).eq("aluno_id",alunoId).not("import_id","is",null).not("data_inicio_financeiro","is",null);
  if (selectedYear != null) query = query.eq("ano_letivo",selectedYear);
  if (fromYear !== undefined) query = query.gte("ano_letivo",fromYear - 1);
  if (toYear !== undefined) query = query.lte("ano_letivo",toYear);
  const {data: enrollments,error: enrollmentError} = await query;
  if (enrollmentError) throw enrollmentError;
  const sessions = [...new Set((enrollments ?? []).map(m=>m.session_id).filter((v): v is string => typeof v === "string"))];
  if (!sessions.length) return [];
  const {data: calendars,error: calendarError} = await db.from("anos_letivos")
    .select("id,data_inicio,data_fim").eq("escola_id",escolaId).in("id",sessions);
  if (calendarError) throw calendarError;
  const existing: Competence[] = [];
  for (let offset=0;;offset+=500) {
    let months = db.from("mensalidades").select("id,ano_referencia,mes_referencia")
      .eq("escola_id",escolaId).eq("aluno_id",alunoId);
    if (fromYear !== undefined) months=months.gte("ano_referencia",fromYear);
    if (toYear !== undefined) months=months.lte("ano_referencia",toYear);
    const {data,error} = await months.order("id").range(offset,offset+499);
    if (error) throw error;
    existing.push(...(data??[]));
    if (!data || data.length<500) break;
  }
  return deriveLegacyCompetencies(enrollments??[],calendars??[],existing,fromYear,toYear);
}
