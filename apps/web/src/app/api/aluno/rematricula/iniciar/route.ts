import { NextResponse } from "next/server";
import { getAlunoContext } from "@/lib/alunoContext";
import { resolveOpenRematriculaWindow } from "@/lib/secretaria/rematricula-window";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { resolveRematriculaSource } from "@/lib/alunoRematriculaSource";
import { resolveRaaProgressionForMatricula, RaaProgressionUnavailableError } from "@/lib/academico/raa-progression-server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { classifyRematriculaAcademicEligibility } from "@/lib/rematricula/eligibility";
import { resolveRematriculaDebtGate } from "@/lib/rematricula/debt-gate";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { canUseEmoluments } from "@/lib/school-profile/finance-capabilities";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const { supabase, ctx } = await getAlunoContext();
    if (!ctx?.escolaId || !ctx.alunoId) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const escolaId = await resolveEscolaIdForUser(supabase, ctx.userId, ctx.escolaId);
    if (!escolaId || escolaId !== ctx.escolaId) {
      return NextResponse.json({ ok: false, error: "Sem acesso à escola do aluno." }, { status: 403 });
    }

    const activeAno = await resolveAnoLetivoScope(supabase, escolaId);
    if (!activeAno) {
      return NextResponse.json({ ok: false, error: "A escola ainda não configurou um ano letivo ativo.", code: "ACTIVE_ACADEMIC_YEAR_UNAVAILABLE" }, { status: 409 });
    }

    const openWindow = await resolveOpenRematriculaWindow(supabase, escolaId, activeAno.ano);
    if (!openWindow) {
      return NextResponse.json({ ok: false, error: "A janela de rematrícula ainda não está aberta.", code: "REMATRICULA_WINDOW_CLOSED" }, { status: 409 });
    }

    // A origem pode ser uma matrícula histórica encerrada; a matrícula destino
    // só deve ficar oficial depois da confirmação financeira.
    const { data: matricula, error: matriculaError } = await resolveRematriculaSource(
      supabase,
      escolaId,
      ctx.alunoId,
      openWindow.ano_letivo,
    );
    if (matriculaError || !matricula?.id) {
      return NextResponse.json({ ok: false, error: "Não foi encontrada uma matrícula de origem para iniciar a rematrícula. Contacte a secretaria.", code: "REMATRICULA_SOURCE_INVALID" }, { status: 409 });
    }

    if (!matricula.turma_id) {
      return NextResponse.json({ ok: false, error: "A matrícula de origem não tem turma académica associada.", code: "ACADEMIC_PROMOTION_PENDING" }, { status: 409 });
    }

    try {
      const academic = await resolveRaaProgressionForMatricula(supabase, escolaId, {
        id: matricula.id,
        aluno_id: matricula.aluno_id,
        turma_id: matricula.turma_id,
      });
      const decision = academic.progression.decision;
      const academicEligibility = classifyRematriculaAcademicEligibility({
        decision,
        destino: academic.progression.destino,
        efetivacaoMatriculaBloqueada: academic.efetivacaoMatriculaBloqueada,
        disciplinaIdsPendentes: academic.progression.disciplinaIdsPendentes,
      });
      if (!academicEligibility.eligible) {
        const code = academicEligibility.code === "ACADEMIC_RESULT_PENDING"
          ? "ACADEMIC_PROMOTION_PENDING"
          : academicEligibility.code === "ACADEMIC_REVIEW_REQUIRED"
            ? "ACADEMIC_REVIEW_REQUIRED"
            : academicEligibility.code === "ACADEMIC_CONDITIONAL_BLOCKED"
              ? "ACADEMIC_CONDITIONAL_BLOCKED"
              : academicEligibility.code === "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
                ? "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
                : academicEligibility.code === "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
                  ? "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
                  : academicEligibility.code === "ACADEMIC_CYCLE_COMPLETED"
                    ? "ACADEMIC_CYCLE_COMPLETED"
                    : "ACADEMIC_NOT_APPROVED";
        return NextResponse.json({
          ok: false,
          error: academicEligibility.reason,
          code,
          academic: {
            decision,
            disciplinaIdsPendentes: academic.progression.disciplinaIdsPendentes,
          },
        }, { status: 409 });
      }
    } catch (error) {
      if (error instanceof RaaProgressionUnavailableError) {
        return NextResponse.json({ ok: false, error: error.message, code: "ACADEMIC_PROMOTION_PENDING" }, { status: 409 });
      }
      throw error;
    }

    const profile = await resolveSchoolOperatingProfile(supabase as any, escolaId, { bypassCache: true });
    if (profile.missing) return NextResponse.json({ ok: false, error: "A escola ainda não configurou o seu perfil.", code: "SCHOOL_PROFILE_REQUIRED" }, { status: 409 });
    const { data: openBalances, error: openBalancesError } = await supabase
      .from("mensalidades")
      .select("status, valor_previsto, valor, valor_pago_total, data_vencimento")
      .eq("escola_id", escolaId)
      .eq("aluno_id", ctx.alunoId)
      .or(`matricula_id.eq.${matricula.id},ano_referencia.eq.${matricula.ano_letivo}`);

    if (openBalancesError) {
      throw new Error(`Falha ao verificar situação financeira: ${openBalancesError.message}`);
    }

    const overdueDebt = await resolveRematriculaDebtGate(supabase, escolaId, openBalances ?? [], profile);

    if (overdueDebt.count > 0) {
      return NextResponse.json({
        ok: false,
        error: "Regularize os saldos vencidos antes de rematricular.",
        code: "REMATRICULA_DEBT_REQUIRED",
      }, { status: 409 });
    }

    const body = await request.json().catch(() => ({}));
    const servicosIds = Array.isArray(body?.servicos_ids)
      ? body.servicos_ids.filter((value: unknown): value is string => typeof value === "string")
      : [];

    if (!canUseEmoluments(profile) && servicosIds.length > 0) {
      return NextResponse.json({ ok: false, error: "Actualize a rematrícula; a escola não permite essas cobranças.", code: "FINANCE_MODEL_NOT_SUPPORTED" }, { status: 409 });
    }
    const { data, error } = await (supabase as any).rpc("aluno_iniciar_rematricula", {
      p_matricula_id: matricula.id,
      p_servicos_ids: servicosIds,
    });

    if (error) {
      const message = error.message || "Não foi possível iniciar a rematrícula.";
      const code = message.includes("REMATRICULA_ACADEMIC_BLOCKED")
        ? "ACADEMIC_CONDITIONAL_BLOCKED"
        : message.includes("REMATRICULA_DEBT_REQUIRED")
          ? "REMATRICULA_DEBT_REQUIRED"
          : undefined;
      const status = message.includes("AUTH:") ? 403 : 409;
      return NextResponse.json({
        ok: false,
        error: message.replace(/^(DATA|FINANCEIRO|AUTH|ACADEMICO):\s*/, ""),
        ...(code ? { code } : {}),
      }, { status });
    }

    return NextResponse.json(data ?? { ok: false, error: "Resposta inválida ao iniciar rematrícula." });
  } catch (error) {
    console.error("[aluno/rematricula/iniciar]", error);
    return NextResponse.json({ ok: false, error: "Não foi possível iniciar a rematrícula." }, { status: 500 });
  }
}
