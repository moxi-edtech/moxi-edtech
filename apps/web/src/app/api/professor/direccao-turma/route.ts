import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

// This endpoint intentionally returns only the teacher's directed classes in
// the active year. The teacher identity is never accepted from the client.
export async function GET(req: Request) {
  try {
    const db = await supabaseServerTyped<any>();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) return reply({ ok: false, error: "Não autenticado" }, 401);
    const school = new URL(req.url).searchParams.get("escola_id");
    if (!school) return reply({ ok: false, error: "Escola não indicada" }, 400);
    const context = await resolveAcademicYearContext(db, {
      userId: user.id, requestedEscolaId: school, operation: "READ",
    });
    const { data: teacher, error: teacherError } = await db.from("professores")
      .select("id").eq("profile_id", user.id).eq("escola_id", context.escolaId).maybeSingle();
    if (teacherError) throw teacherError;
    if (!teacher) return reply({ ok: false, error: "Professor não encontrado" }, 403);
    if (context.warnings?.includes("MULTIPLE_ACTIVE_ACADEMIC_YEARS"))
      return reply({ ok: false, error: "Ano lectivo por confirmar" }, 409);
    const { data, error } = await db.from("turmas")
      .select("id,nome,turno,sala")
      .eq("escola_id", context.escolaId).eq("ano_letivo_id", context.anoLetivoId)
      .eq("diretor_turma_id", teacher.id).order("nome").order("id").limit(201);
    if (error) throw error;
    if ((data ?? []).length > 200) return reply({ ok: false, error: "Lista de turmas incompleta" }, 409);
    return reply({ ok: true, actorId: user.id, anoLetivo: context.anoLetivoLabel, items: data ?? [] });
  } catch (error) {
    if (error instanceof AcademicYearContextError)
      return reply({ ok: false, error: error.message }, error.status);
    return reply({ ok: false, error: "Não foi possível carregar a direcção de turma" }, 500);
  }
}
