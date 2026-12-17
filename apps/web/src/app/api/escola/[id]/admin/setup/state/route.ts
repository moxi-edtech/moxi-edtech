import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { loadSchoolSetup } from "@/lib/api/loadSchoolSetup";
import { authenticateSetupRequest, resolveSetupAccess } from "@/lib/api/setupAccess";
import { instrumentSupabaseClient, withRequestTelemetry } from "@/lib/perf/requestTelemetry";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withRequestTelemetry<RouteContext>(
  "setup/state",
  async (req, context, telemetry) => {
    const { id: escolaId } = await context.params;
    try {
      const url = new URL(req.url);
      const anoParam = url.searchParams.get("ano");
      const sessionParam = url.searchParams.get("ano_letivo_id");
      const supabase = instrumentSupabaseClient(await createRouteClient(), telemetry);

      telemetry.count("auth");
      const auth = await telemetry.measure("auth", () => authenticateSetupRequest(supabase));
      if (!auth.ok) return auth.response;

      const access = await telemetry.measure("access", () => resolveSetupAccess({
        supabase,
        user: auth.user,
        requestedEscolaId: escolaId,
        route: "/api/escola/[id]/admin/setup/state",
      }));
      if (!access.ok) return access.response;

      const loaded = await telemetry.measure("loader", () =>
        loadSchoolSetup(supabase, access.escolaId, anoParam, telemetry, sessionParam));
      if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
      const { anoLetivo, anoLetivoId, anoLetivoAtivo, state: data, operationalReadiness, readinessUnavailable, progress: completionPercent, onboardingFinalizado, needsAcademicSetup } = loaded;
      if (anoLetivo === null) {
        return NextResponse.json({ ok: true, data: {
          escola_id: access.escolaId, actor_id: auth.user.id, ano_letivo_id: null, ano_letivo_ativo: false, stage: "SETUP_EMPTY", ano_letivo: null, completion_percent: 0,
          onboarding_finalizado: onboardingFinalizado, needs_academic_setup: needsAcademicSetup,
          badges: {}, next_action: { key: "CONFIGURE_ANO_LETIVO", label: "Configurar ano letivo", href: "/admin/configuracoes/calendario" },
          blockers: [{ code: "ACADEMIC_YEAR_MISSING", title: "Ano letivo por configurar", severity: "critical" }],
          operational_readiness: null, operational_readiness_unavailable: false,
        } }, { headers: { "Cache-Control": "private, no-store" } });
      }

      return NextResponse.json({
        ok: true,
        data: {
          ...data,
          escola_id: access.escolaId,
          actor_id: auth.user.id,
          ano_letivo_id: anoLetivoId,
          ano_letivo_ativo: anoLetivoAtivo,
          ano_letivo: anoLetivo,
          completion_percent: completionPercent,
          onboarding_finalizado: onboardingFinalizado,
          needs_academic_setup: needsAcademicSetup,
          operational_readiness: operationalReadiness,
          operational_readiness_unavailable: readinessUnavailable,
        },
      }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Erro inesperado";
      console.error("Erro ao consultar setup:", msg);
      return NextResponse.json({ ok: false, error: "Erro ao consultar configuração da escola." }, { status: 500 });
    }
  },
);
