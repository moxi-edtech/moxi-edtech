import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { loadSchoolSetup } from "@/lib/api/loadSchoolSetup";
import { instrumentSupabaseClient, withRequestTelemetry } from "@/lib/perf/requestTelemetry";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withRequestTelemetry<RouteContext>(
  "setup/state",
  async (req, context, telemetry) => {
    const { id: escolaId } = await context.params;
    try {
      const url = new URL(req.url);
      const anoParam = url.searchParams.get("ano");
      const supabase = instrumentSupabaseClient(await createRouteClient(), telemetry);

      telemetry.count("auth");
      const auth = await telemetry.measure("auth", async (): Promise<{ response: Response } | { user: { id: string } }> => {
        try {
          const { data, error } = await supabase.auth.getUser();
          if (error) {
            const status = (error as { status?: number }).status;
            if (status === 400 || status === 401) {
              return { response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
            }
            return { response: NextResponse.json({ ok: false, error: error.message }, { status: 401 }) };
          }
          if (!data?.user) {
            return { response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
          }
          return { user: { id: data.user.id } };
        } catch {
          return { response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
        }
      });
      if ("response" in auth) return auth.response;

      const access = await telemetry.measure("access", async (): Promise<{ response: Response } | { userEscolaId: string }> => {
        const userEscolaId = await resolveEscolaIdForUser(supabase as any, auth.user.id, escolaId);
        if (!userEscolaId) {
          return { response: NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }) };
        }
        const roleCheck = await requireRoleInSchool({
          supabase: supabase as any,
          escolaId: userEscolaId,
          roles: ["admin_escola", "secretaria", "admin", "staff_admin", "admin_financeiro"],
        });
        if (roleCheck.error) return { response: roleCheck.error };
        return { userEscolaId };
      });
      if ("response" in access) return access.response;

      const loaded = await telemetry.measure("loader", () =>
        loadSchoolSetup(supabase, access.userEscolaId, anoParam, telemetry));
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
  },
);
