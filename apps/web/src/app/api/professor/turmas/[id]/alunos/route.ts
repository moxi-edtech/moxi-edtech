import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";
import { resolveRegimeAcademico } from "@/lib/academico/regime-academico";
import { filterCurricularRoster } from "@/lib/academico/matricula-curricular";
import { sortProfessorStudentRoster } from "@/lib/professor/sort-student-roster";
import { resolveProfessorAcademicContext } from "@/lib/professor/resolveProfessorAcademicContext";
import { NextResponse } from "next/server";
import { z } from "zod";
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
    const attendance = searchParams.get("view") === "assiduidade";
    const grades = searchParams.get("view") === "notas";
    const overview = searchParams.get("view") === "aproveitamento";
    if (overview && !direction) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    if (grades && !direction) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    if (attendance && !direction) return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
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

    // Both academic views share the verified trimester and class scope.
    if (grades || overview) {
      const periods = await readVerifiedAcademicTrimesters(supabase, {
        escolaId, anoLetivoId: academicContext.anoLetivoId,
        yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
      });
      const requested = searchParams.get("periodo_letivo_id");
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: academicContext.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const period = requested ? requireVerifiedTrimester(periods, { id: requested })
        : periods.find(p => Boolean(p.data_inicio && p.data_fim && today >= p.data_inicio && today <= p.data_fim));
      const periodos = periods.map(p => ({ id: p.id, numero: p.numero }));
      const headers = { "Cache-Control": "private, no-store" };
      if (overview) {
        if (!period) return NextResponse.json({ ok: true, turmaId, periodoId: null, periodos, resumo: null }, { headers });
        const [summary, regime] = await Promise.all([
          (supabase as any).rpc("read_directed_class_overview", {
            p_escola_id: escolaId, p_ano_letivo_id: academicContext.anoLetivoId,
            p_turma_id: turmaId, p_periodo_letivo_id: period.id,
          }),
          resolveRegimeAcademico(supabase, turmaId),
        ]);
        if (summary.error || !summary.data || !Array.isArray(summary.data.disciplinas)) {
          const status = summary.error?.code === "42501" ? 403 : summary.error?.code === "40001" ? 409 : 503;
          return NextResponse.json({ ok: false, error: "Não foi possível consultar o resumo académico." }, { status });
        }
        const escala = regime.escala === "quantitativa_primario" ? 10 : regime.escala === "quantitativa_secundario" ? 20 : null;
        return NextResponse.json({ ok: true, turmaId, periodoId: period.id, periodos,
          resumo: summary.data, escala }, { headers });
      }
      const matricula = z.string().uuid().safeParse(searchParams.get("matricula_id"));
      if (!matricula.success) return NextResponse.json({ ok: false, error: "Matrícula inválida" }, { status: 400 });
      if (!period) return NextResponse.json({ ok: true, turmaId, matriculaId: matricula.data, periodoId: null, periodos, items: [] }, { headers });
      const { data, error } = await (supabase as any).rpc("read_directed_student_grades", {
        p_escola_id: escolaId, p_ano_letivo_id: academicContext.anoLetivoId,
        p_turma_id: turmaId, p_matricula_id: matricula.data, p_periodo_letivo_id: period.id,
      });
      if (error) {
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "22023" ? 400 : error.code === "40001" ? 409 : 503;
        return NextResponse.json({ ok: false, error: "Não foi possível consultar as classificações." }, { status });
      }
      if (!Array.isArray(data) || data.length > 200)
        return NextResponse.json({ ok: false, error: "Classificações incompletas." }, { status: 503 });
      return NextResponse.json({ ok: true, turmaId, matriculaId: matricula.data, periodoId: period.id, periodos, items: data }, { headers: { "Cache-Control": "private, no-store" } });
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

    let attendancePayload = {};
    if (attendance) {
      const periods = await readVerifiedAcademicTrimesters(supabase, {
        escolaId, anoLetivoId: academicContext.anoLetivoId,
        yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
      });
      const selectedPeriod = searchParams.get("periodo_letivo_id");
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: academicContext.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const period = selectedPeriod ? requireVerifiedTrimester(periods, { id: selectedPeriod })
        : periods.find(p => Boolean(p.data_inicio && p.data_fim && today >= p.data_inicio && today <= p.data_fim));
      let resumo: Array<{ matricula_id: string; registos: number; presencas: number; faltas: number; atrasos: number; percentual: number | null; abaixo_minimo: boolean | null }> = [];
      if (period && items.length) {
        const { data: rows, error: summaryError } = await (supabase as any).rpc("frequencia_resumo_periodo", {
          p_turma_id: turmaId, p_periodo_letivo_id: period.id,
        });
        if (summaryError || !Array.isArray(rows) || rows.length >= 1000)
          return NextResponse.json({ ok: false, error: "Não foi possível consultar a assiduidade completa." }, { status: 503 });
        const activeIds = new Set(items.map(item => item.matricula_id));
        const matching = rows.filter((row: any) => row.escola_id === escolaId && row.turma_id === turmaId &&
          row.periodo_letivo_id === period.id && activeIds.has(row.matricula_id));
        if (matching.length !== items.length || new Set(matching.map((row: any) => row.matricula_id)).size !== items.length)
          return NextResponse.json({ ok: false, error: "Assiduidade incompleta." }, { status: 503 });
        resumo = matching.map((row: any) => ({
          matricula_id: row.matricula_id, registos: row.aulas_previstas,
          presencas: row.presencas, faltas: row.faltas, atrasos: row.atrasos,
          percentual: row.aulas_previstas > 0 ? row.percentual_presenca : null,
          abaixo_minimo: row.aulas_previstas > 0 ? row.abaixo_minimo : null,
        }));
      }
      attendancePayload = { assiduidade: { periodoId: period?.id ?? null, periodos: periods.map(p => ({ id: p.id, numero: p.numero })), resumo } };
    }
    // A reassignment may commit while the roster/attendance queries are running.
    // Recheck immediately before returning any directed class data; no cached grant.
    if (direction) {
      const { data: directed, error: permissionError } = await (supabase as any).rpc("read_my_directed_classes", {
        p_escola_id: escolaId, p_ano_letivo_id: academicContext.anoLetivoId,
      });
      if (permissionError) throw permissionError;
      if (!Array.isArray(directed) || directed.length > 200 || !directed.some((row: {id:string})=>row.id===turmaId))
        return NextResponse.json({ok:false,error:"Sem permissão"},{status:403,headers:{"Cache-Control":"private, no-store"}});
    }
    return NextResponse.json({ ok: true, context: academicContext, ...(hasAccess ? { attendanceScope: { actorId: user.id, escolaId, professorId: hasAccess.professorId, anoLetivoId: academicContext.anoLetivoId } } : {}), turmaId, items: sortProfessorStudentRoster(items), ...attendancePayload }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof CanonicalPeriodReadError) return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
