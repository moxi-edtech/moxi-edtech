import { reportProfessor404 } from "@/lib/server/professor-http-404";
import { resolveProfessorAcademicContext } from "@/lib/professor/resolveProfessorAcademicContext";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { dispatchSecretariaNotificacao } from "@/lib/notificacoes/dispatchSecretariaNotificacao";
import { AcademicYearContextError } from "@/lib/academic-year/context";
import { assertProfessorLessonAssignmentYear, assertProfessorLessonYear } from "@/lib/professor/lessonAcademicYear";
import { isWithinSchoolLessonWindow } from "@/lib/professor/lessonWindow";

const Body = z.object({
  ano_letivo_id: z.string().uuid().optional(),
  aula_id: z.string().uuid().optional(),
  turma_id: z.string().uuid().optional(),
  disciplina_id: z.string().uuid().optional(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  slot_id: z.string().uuid().optional(),
  inicio_previsto: z.string().optional(),
  fim_previsto: z.string().optional(),
});

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
  try {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos" }, { status: 400 });
  const body = parsed.data;
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });

  const { data: professor } = await supabase
    .from("professores")
    .select("id")
    .eq("escola_id", escolaId)
    .eq("profile_id", auth.user.id)
    .maybeSingle();
  if (!professor?.id) return NextResponse.json({ ok: false, error: "Professor não encontrado" }, { status: 403 });

  let lessonDate = body.data ?? null;
  let lessonStart = body.inicio_previsto ?? null;
  let lessonEnd = body.fim_previsto ?? null;
  if (body.aula_id) {
    const { data: aula } = await supabase
      .from("aulas")
      .select("data, inicio_previsto, fim_previsto, turma_disciplina_id")
      .eq("id", body.aula_id)
      .eq("escola_id", escolaId)
      .eq("professor_id", professor.id)
      .maybeSingle();
    if (!aula) return reportProfessor404(escolaId, "/api/professor/aulas/iniciar", NextResponse.json({ ok: false, error: "Aula não encontrada" }, { status: 404 }));
    await assertProfessorLessonAssignmentYear(supabase, escolaId, aula.turma_disciplina_id, body.ano_letivo_id);
    const { data: offering } = await supabase.from("turma_disciplinas").select("turma_id").eq("escola_id", escolaId).eq("id", aula.turma_disciplina_id).maybeSingle();
    if (!offering?.turma_id || !await resolveProfessorAcademicContext({ supabase, escolaId, userId: auth.user.id, turmaId: offering.turma_id,
      turmaDisciplinaId: aula.turma_disciplina_id, anoLetivoId: body.ano_letivo_id, requireActiveYear: true }))
      return NextResponse.json({ ok: false, error: "Professor não atribuído a esta aula" }, { status: 403 });
    lessonDate = aula.data;
    lessonStart = aula.inicio_previsto;
    lessonEnd = aula.fim_previsto;
  } else if (body.slot_id) {
    const { data: slot } = await supabase.from("horario_slots").select("inicio, fim").eq("id", body.slot_id).eq("escola_id", escolaId).maybeSingle();
    lessonStart = slot?.inicio ?? lessonStart;
    lessonEnd = slot?.fim ?? lessonEnd;
  }
  if (!isWithinSchoolLessonWindow(lessonDate, lessonStart, lessonEnd)) {
    return NextResponse.json({ ok: false, error: "A aula só pode ser iniciada durante o horário desta disciplina." }, { status: 409 });
  }

  if (!body.aula_id) {
    if (!body.turma_id || !body.disciplina_id || !body.data) {
      return NextResponse.json({ ok: false, error: "Informe aula_id ou turma, disciplina e data" }, { status: 400 });
    }
    await assertProfessorLessonYear(supabase, escolaId, body.turma_id, body.ano_letivo_id);
    if (!await resolveProfessorAcademicContext({ supabase, escolaId, userId: auth.user.id,
      turmaId: body.turma_id, disciplinaId: body.disciplina_id, anoLetivoId: body.ano_letivo_id, requireActiveYear: true }))
      return NextResponse.json({ ok: false, error: "Professor não atribuído a esta disciplina" }, { status: 403 });
    const { data, error } = await supabase.rpc("professor_iniciar_aula_contexto", {
      p_escola_id: escolaId,
      p_professor_id: professor.id,
      p_turma_id: body.turma_id,
      p_disciplina_id: body.disciplina_id,
      p_data: body.data,
      p_slot_id: body.slot_id ?? null,
      p_inicio_previsto: body.inicio_previsto ?? null,
      p_fim_previsto: body.fim_previsto ?? null,
    });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: error.code === "42501" ? 403 : 409 });
    const aulaId = data?.id ?? null;
    await dispatchSecretariaNotificacao({
      supabase,
      escolaId,
      key: "AULA_INICIADA",
      actorId: auth.user.id,
      actorRole: "professor",
      params: { aulaId, actionUrl: `/escola/${escolaId}/operacoes/dashboard` },
    });
    return NextResponse.json({ ok: true, aula: data });
  }

  const aulaId = body.aula_id;
  if (!aulaId) return reportProfessor404(escolaId, "/api/professor/aulas/iniciar", NextResponse.json({ ok: false, error: "Aula não encontrada" }, { status: 404 }));

  const { data, error } = await supabase.rpc("professor_iniciar_aula", {
    p_escola_id: escolaId,
    p_aula_id: aulaId,
    p_professor_id: professor.id,
  });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: error.code === "42501" ? 403 : 409 });
  await dispatchSecretariaNotificacao({
    supabase,
    escolaId,
    key: "AULA_INICIADA",
    actorId: auth.user.id,
    actorRole: "professor",
    params: { aulaId, actionUrl: `/escola/${escolaId}/operacoes/dashboard` },
  });
  return NextResponse.json({ ok: true, aula: data });
  } catch (error) {
    if (error instanceof AcademicYearContextError) return NextResponse.json({ ok: false, error: error.code, message: error.message }, { status: error.status });
    console.error("[professor/aulas/iniciar]", error);
    return NextResponse.json({ ok: false, error: "Não foi possível validar o contexto académico da aula." }, { status: 503 });
  }
}
