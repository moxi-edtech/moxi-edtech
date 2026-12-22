import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const bodySchema = z.object({
  yearId: z.string().uuid(),
  turmaId: z.string().uuid(),
  peerId: z.string().uuid().optional(),
  subjectId: z.string().uuid(),
  day: z.number().int().min(1).max(6),
  start: hhmm,
  end: hhmm,
  shift: z.enum(["matinal", "tarde", "noite"]),
}).strict().refine(body => body.end > body.start && body.peerId !== body.turmaId);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Seleccione a disciplina e indique um horário válido.", 400);
  const supabase = await supabaseServerTyped<any>();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return fail("Entre novamente para configurar o tempo.", 401);
  const { id } = await ctx.params;
  const school = await resolveEscolaIdForUser(supabase, data.user.id, id, id);
  if (!school) return fail("Não tem acesso a esta escola.", 403);
  const b = parsed.data;
  const { data: result, error } = await supabase.rpc("pedagogical_timetable_exception_create_v1", {
    p_school: school, p_year: b.yearId, p_turmas: b.peerId ? [b.turmaId, b.peerId] : [b.turmaId],
    p_discipline: b.subjectId, p_day: b.day, p_start: b.start, p_end: b.end, p_turno_fisico: b.shift,
  });
  if (error?.code === "42501") return fail("Não tem permissão para configurar este tempo nas turmas seleccionadas.", 403);
  if (error?.message === "HORARIO_ESPECIAL_DISCIPLINA_INDISPONIVEL") return fail("A disciplina não está no currículo publicado de todas as turmas seleccionadas.", 409);
  if (error?.message === "HORARIO_ESPECIAL_CLASSES_DIFERENTES") return fail("Seleccione outra turma da mesma classe.", 409);
  if (error?.code === "40001" || (error?.code === "PT409" && /^HORARIO_(?:STALE|RETRY|REVISION_STALE|COMBINED_STALE)\b/.test(error.message ?? ""))) return fail("O quadro está a ser alterado. Tente novamente.", 409);
  if (error?.code === "PGRST202") return fail("Os tempos específicos ainda não estão disponíveis.", 503);
  if (error || !result?.slot_id) return fail("Não foi possível confirmar o novo tempo.", 409);
  return NextResponse.json({ ok: true, item: result }, { headers });
}

