import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { AcademicYearContextError, resolveAcademicYearScope } from "@/lib/academic-year/context";
import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { canAccessDirectorArea } from "@/lib/institutional-access/director-routes";
import { canPrepareSchoolClasses, classPlanWrite, classPlanRow, mapClassPlanShift } from "@/lib/academic-year/class-plan";

function failure(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

async function run(request: Request, params: Promise<{ id: string }>, write: boolean) {
  try {
    const { id } = await params;
    const db = await createRouteClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return failure("Entre novamente para continuar.", 401);
    const escolaId = await resolveEscolaIdForUser(db, user.id, id);
    if (!escolaId) return failure("Sem acesso a esta escola.", 403);
    const { data: member, error: membershipError } = await db.from("escola_users").select("papel,role,tenant_type")
      .eq("escola_id", escolaId).eq("user_id", user.id).maybeSingle();
    if (membershipError || !member) return failure("Sem acesso a esta área.", 403);
    const pedagogical = member.tenant_type === "k12" && member.papel === "diretor_pedagogico";
    if (pedagogical) {
      const authority = process.env.KLASSE_INSTITUTIONAL_PORTAL === "true" ? await readInstitutionalAuthority(db, escolaId, user.id) : null;
      if (!canAccessDirectorArea(authority, "preparar-turmas")) return failure("Sem acesso a esta área.", 403);
    } else if (!canPrepareSchoolClasses(member.papel ?? member.role, member.tenant_type)) return failure("Sem acesso a esta área.", 403);
    const active = await resolveAcademicYearScope(db, { escolaId, operation: "READ" });
    const ano = active.ano + 1;
    const parsed = write ? classPlanWrite.safeParse(await request.json().catch(() => null)) : null;
    if (parsed && !parsed.success) return failure(parsed.error.issues[0]?.message === "Há turmas repetidas na mesma classe e turno."
      ? parsed.error.issues[0].message : "Confirme a classe, o nome, o turno e as vagas de cada turma.", 400);
    if (parsed?.success && parsed.data.ano !== ano) return failure("O ano mudou. Abra o plano novamente.", 409);
    // The authenticated RPC rechecks the school, role, year and revision atomically.
    const rpc = db.rpc.bind(db) as unknown as (fn: string, args: Record<string, unknown>) =>
      Promise<{ data: { rev: number; turmas: unknown } | null; error: { code: string; message: string } | null }>;
    const result = await rpc("school_next_year_class_plan", {
      p_escola_id: escolaId, p_ano_letivo: ano,
      ...(parsed?.success ? { p_rev: parsed.data.rev, p_turmas: parsed.data.turmas } : {}),
    });
    if (result.error?.code === "42501") return failure("Sem acesso a esta área.", 403);
    if (result.error?.code === "40001") return failure(
      result.error.message === "PLAN_YEAR_CHANGED" ? "O ano mudou. Abra o plano novamente." : "Outra pessoa guardou alterações. Reabra o plano antes de guardar.", 409);
    if (result.error?.code === "22023") return failure("Confirme as classes, os turnos e as vagas.", 422);
    if (result.error || !result.data) return failure("Não foi possível abrir ou guardar o plano.", 500);
    if (write) return NextResponse.json({ ok: true, ano, ...result.data });

    const { data: target, error: targetError } = await db.from("anos_letivos").select("id")
      .eq("escola_id", escolaId).eq("ano", ano).maybeSingle();
    if (targetError) throw targetError;
    const yearIds = [active.id, ...(target ? [target.id] : [])];
    const [classes, current] = await Promise.all([
      db.from("classes").select("id,nome,cursos(nome)").eq("escola_id", escolaId)
        .or(`ano_letivo_id.is.null,ano_letivo_id.in.(${yearIds.join(",")})`).order("nome").order("id"),
      db.from("turmas").select("classe_id,nome,turno,sala,capacidade_maxima").eq("escola_id", escolaId)
        .eq("session_id", active.id).eq("status_validacao", "ativo").order("nome").order("id").limit(301),
    ]);
    if (classes.error || current.error) throw classes.error ?? current.error;
    // These are suggestions only: no student, teacher or fee records are copied.
    const opcoes = (classes.data ?? []).flatMap((row) => {
      const relation = row.cursos as { nome?: string } | { nome?: string }[] | null;
      const curso = (Array.isArray(relation) ? relation[0]?.nome : relation?.nome);
      return curso ? [{ id: row.id, nome: row.nome, curso }] : [];
    });
    const ids = new Set(opcoes.map((row) => row.id));
    const modelos = (current.data ?? []).flatMap((row) => {
      const input = classPlanRow.safeParse({ classe_id: row.classe_id, nome: row.nome,
        turno: mapClassPlanShift(row.turno), sala: row.sala ?? "", vagas: row.capacidade_maxima });
      return input.success && ids.has(input.data.classe_id) ? [input.data] : [];
    });
    return NextResponse.json({ ok: true, ano, ...result.data, opcoes, modelos, maisModelos: (current.data?.length ?? 0) > 300 });
  } catch (error) {
    if (error instanceof AcademicYearContextError) return failure("Confirme o ano lectivo actual para preparar o seguinte.", error.status);
    console.error("[class-plan]", error);
    return failure("Não foi possível carregar o plano de turmas.", 500);
  }
}

export const dynamic = "force-dynamic";
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return run(request, params, false);
}
export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return run(request, params, true);
}
