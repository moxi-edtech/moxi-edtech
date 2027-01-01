import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizeTimetableManage } from "@/lib/escola/disciplinas";
import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const Query = z.object({ turma_id: z.string().uuid(), ano_letivo_id: z.string().uuid() });
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const incomplete = () => reply({ ok: false, error: "Não foi possível consultar a ocupação dos professores." }, 503);

/** Só leitura: onde os professores desta turma já têm aulas publicadas noutras turmas.
 * É uma ajuda ao montar. Turmas fora do alcance do utilizador podem não constar, por
 * isso a ausência nunca significa «livre»; a publicação continua a validar tudo. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return reply({ ok: false, error: "Não autenticado" }, 401);
  const { id } = await ctx.params;
  const params = new URL(req.url).searchParams;
  const parsed = Query.safeParse({ turma_id: params.get("turma_id"), ano_letivo_id: params.get("ano_letivo_id") });
  if (!parsed.success) return reply({ ok: false, error: "Turma ou ano lectivo inválido." }, 400);
  const { turma_id: turmaId, ano_letivo_id: yearId } = parsed.data;
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, id, id);
  if (!escolaId) return reply({ ok: false, error: "Sem permissão" }, 403);
  const legacy = await authorizeTimetableManage(supabase, escolaId, user.id);
  if (!legacy.allowed) {
    if (escolaId !== id || !await hasPedagogicalCapability(supabase, escolaId, "schedules.manage", user.id)) return reply({ ok: false, error: "Sem permissão" }, 403);
    // Mesmo alcance de turma/ano/pólo do editor protegido.
    const { data, error } = await supabase.rpc("pedagogical_timetable_editor_v1", { p_escola_id: escolaId, p_turma_id: turmaId, p_ano_letivo_id: yearId });
    if (error || !data) return reply({ ok: false, error: "Sem permissão para esta turma." }, error?.code === "42501" ? 403 : 409);
  }

  const [roster, subjects] = await Promise.all([
    supabase.from("turmas").select("id, nome, turma_codigo, turma_code, turno, classe_id, curso_id, classe:classe_id(nome), curso:curso_id(nome)", { count: "exact" })
      .eq("escola_id", escolaId).eq("ano_letivo_id", yearId).eq("status_validacao", "ativo").order("id").limit(1000),
    supabase.from("turma_disciplinas").select("professor_id").eq("escola_id", escolaId).eq("turma_id", turmaId).not("professor_id", "is", null).order("id").limit(500),
  ]);
  const turmas = (roster.data ?? []) as Array<{ id: string; [key: string]: unknown }>;
  if (roster.error || roster.count !== turmas.length || subjects.error) return incomplete();
  if (!turmas.some((row) => row.id === turmaId)) return reply({ ok: false, error: "Turma ou ano lectivo inválido." }, 409);
  const professorIds = [...new Set((subjects.data ?? []).map((row: { professor_id: string }) => row.professor_id))] as string[];
  const otherIds = turmas.map((row) => row.id).filter((row) => row !== turmaId);
  if (!professorIds.length || !otherIds.length) return reply({ ok: true, items: [], turmas: [] });

  const chunks = <T,>(rows: T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
  type Lesson = { slot_id: string; turma_id: string; disciplina_id: string; professor_id: string; sala_id: string | null; aula_conjunta_turma_id: string | null };
  type Slot = { id: string; dia_semana: number; inicio: string; fim: string };
  const partial = (result: { error: unknown; count: number | null; data: unknown[] | null }) => Boolean(result.error) || result.count !== (result.data ?? []).length;
  const versions = await Promise.all(chunks(otherIds, 50).map((ids) => supabase.from("horario_versoes").select("id", { count: "exact" })
    .eq("escola_id", escolaId).eq("status", "publicada").in("turma_id", ids).order("id").limit(1000)));
  if (versions.some(partial)) return incomplete();
  const versionIds = versions.flatMap((result) => (result.data ?? []) as Array<{ id: string }>).map((row) => row.id);
  const boards = await Promise.all(chunks(versionIds, 50).map((ids) => supabase.from("quadro_horarios").select("slot_id, turma_id, disciplina_id, professor_id, sala_id, aula_conjunta_turma_id", { count: "exact" })
    .eq("escola_id", escolaId).in("versao_id", ids).in("professor_id", professorIds).order("id").limit(1000)));
  if (boards.some(partial)) return incomplete();
  const lessons = boards.flatMap((result) => (result.data ?? []) as Lesson[]);
  const slotIds = [...new Set(lessons.map((row) => row.slot_id))];
  const times = await Promise.all(chunks(slotIds, 100).map((ids) => supabase.from("horario_slots").select("id, dia_semana, inicio, fim").eq("escola_id", escolaId).in("id", ids).order("id")));
  const slots = new Map(times.flatMap((result) => (result.data ?? []) as Slot[]).map(({ id: slotId, ...time }) => [slotId, time]));
  if (times.some((result) => result.error) || slots.size !== slotIds.length) return incomplete();
  const involved = new Set([turmaId, ...lessons.map((row) => row.turma_id)]);
  const one = (value: unknown) => Array.isArray(value) ? value[0] ?? null : value ?? null;
  return reply({
    ok: true,
    items: lessons.map((row) => ({ ...row, ...slots.get(row.slot_id)! })),
    turmas: turmas.filter((row) => involved.has(row.id)).map((row) => ({ ...row, classe: one(row.classe), curso: one(row.curso) })),
  });
}
