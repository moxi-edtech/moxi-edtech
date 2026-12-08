import { filterCurricularRoster } from "@/lib/academico/matricula-curricular";
import { sortProfessorStudentRoster } from "@/lib/professor/sort-student-roster";
import { resolveProfessorAcademicContext } from "@/lib/professor/resolveProfessorAcademicContext";
import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status";
import type { Database } from "~types/supabase";
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context";

type MatriculaAlunoRow = {
  id: string;
  aluno_id: string | null;
  alunos?: { id?: string | null; nome?: string | null } | null;
}

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await supabaseServerTyped<Database>();
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const searchParams = new URL(_req.url).searchParams;
    const escolaId = await resolveEscolaIdForUser(supabase, user.id, searchParams.get("escola_id"));
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
    }

    const { id: turmaId } = await params;
    const disciplinaId = searchParams.get("disciplina_id")
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedEscolaId: escolaId,
      requestedAcademicYearId: searchParams.get("ano_letivo_id"),
      operation: "READ",
    });
    await assertAcademicYearEntity(supabase, {
      table: "turmas", entityId: turmaId, escolaId: academicContext.escolaId,
      anoLetivoId: academicContext.anoLetivoId,
    });

    const direction = searchParams.get("scope") === "direccao";
    // Direction grants only the generic class roster, never subject operations.
    if (direction && (disciplinaId || academicContext.status !== "ACTIVE" || academicContext.warnings?.length)) {
      return NextResponse.json({ ok: false, error: "Contexto de direcção inválido" }, { status: 403 });
    }
    if (direction) {
      const { data, error } = await (supabase as any).rpc("read_my_directed_classes", {
        p_escola_id: escolaId, p_ano_letivo_id: academicContext.anoLetivoId,
      });
      if (error) throw error;
      if (!Array.isArray(data) || data.length > 200 || !data.some((row: { id: string }) => row.id === turmaId))
        return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }
    const hasAccess = direction ? null : await resolveProfessorAcademicContext({ supabase, escolaId, userId: user.id, turmaId,
      disciplinaId: disciplinaId ?? undefined, anoLetivoId: academicContext.anoLetivoId });

    if (!direction && !hasAccess) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    let query = supabase
      .from("matriculas")
      .select("id, aluno_id, alunos!inner(id, nome)")
      .eq("escola_id", escolaId)
      .eq("turma_id", turmaId)
      .eq("session_id", academicContext.anoLetivoId)
      .eq("ativo", true)
      .in("status", ACTIVE_MATRICULA_STATUSES)
      .order("created_at", { ascending: true });

    query = applyKf2ListInvariants(query, { defaultLimit: 200, maxLimit: 200 });

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    // A generic class roster remains generic. A subject roster uses the
    // exact canonical offering already authorized by the existing resolver.
    const allowed = disciplinaId && hasAccess ? await filterCurricularRoster(supabase, escolaId,
      hasAccess.turmaDisciplinaId, (data || []).map(row => row.id)) : null;
    const items = (data || []).filter(row => !allowed || allowed.has(row.id)).map((row: MatriculaAlunoRow) => ({
      matricula_id: row.id,
      id: row.aluno_id ?? row?.alunos?.id ?? null,
      nome: row?.alunos?.nome ?? null,
    }));

    return NextResponse.json({ ok: true, context: academicContext, turmaId, items: sortProfessorStudentRoster(items) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
