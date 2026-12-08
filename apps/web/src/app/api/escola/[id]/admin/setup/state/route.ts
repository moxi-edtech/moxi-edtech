import { NextRequest, NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { loadSchoolSetup } from "@/lib/api/loadSchoolSetup";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: escolaId } = await context.params;
  try {
    const url = new URL(req.url);
    const anoParam = url.searchParams.get("ano");
    const supabase = await createRouteClient();

    let user: { id: string } | null = null;
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) {
        const status = (authError as { status?: number }).status;
        if (status === 400 || status === 401) {
          return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
        }
        return NextResponse.json({ ok: false, error: authError.message }, { status: 401 });
      }
      user = auth?.user ? { id: auth.user.id } : null;
    } catch {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const userEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, escolaId);
    if (!userEscolaId) {
      return NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const roleCheck = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId: userEscolaId,
      roles: ["admin_escola", "secretaria", "admin", "staff_admin", "admin_financeiro"],
    });
    if (roleCheck.error) return roleCheck.error;

    const loaded = await loadSchoolSetup(supabase, userEscolaId, anoParam);
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
    const { anoLetivo, state: data, operationalReadiness, readinessUnavailable, progress: completionPercent, onboardingFinalizado, needsAcademicSetup } = loaded;
    if (anoLetivo === null) {
      return NextResponse.json({ ok: true, data: {
        stage: "SETUP_EMPTY", ano_letivo: null, completion_percent: 0,
        onboarding_finalizado: onboardingFinalizado, needs_academic_setup: needsAcademicSetup,
        badges: {}, next_action: { key: "CONFIGURE_ANO_LETIVO", label: "Configurar ano letivo", href: "/admin/configuracoes/calendario" },
        blockers: [{ code: "ACADEMIC_YEAR_MISSING", title: "Ano letivo por configurar", severity: "critical" }],
        operational_readiness: null, operational_readiness_unavailable: false,
      } });
    }

    return NextResponse.json({
      ok: true,
      data: {
        ...data,
        ano_letivo: anoLetivo,
        completion_percent: completionPercent,
        onboarding_finalizado: onboardingFinalizado,
        needs_academic_setup: needsAcademicSetup,
        operational_readiness: operationalReadiness,
        operational_readiness_unavailable: readinessUnavailable,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro inesperado";
    console.error("Erro ao consultar setup:", msg);
    return NextResponse.json({ ok: false, error: "Erro ao consultar configuração da escola." }, { status: 500 });
  }
}
