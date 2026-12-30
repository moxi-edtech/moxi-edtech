import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { loadSchoolSetup } from "@/lib/api/loadSchoolSetup";
import { authenticateSetupRequest, resolveSetupAccess } from "@/lib/api/setupAccess";
import { instrumentSupabaseClient, withRequestTelemetry } from "@/lib/perf/requestTelemetry";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";
import { readGradeLaunchSnapshot, luandaToday } from "@/lib/api/gradeLaunchSnapshot";
import { gradeLaunchFinding } from "@/lib/assist/grade-launch";
import { pautaDisponivelFinding } from "@/lib/assist/pauta-disponivel";
import { filterSnapshotForAcademicScope } from "@/lib/assist/academic-snapshot";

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
        allowAcademicScope: true,
        authorizeAcademic: async (escolaId) =>
          (await authorizePedagogicalOperation(supabase, escolaId, auth.user.id, "grades.read", ["diretor"])).allowed,
      }));
      if (!access.ok) return access.response;

      const loaded = await telemetry.measure("loader", () =>
        loadSchoolSetup(supabase, access.escolaId, anoParam, telemetry, sessionParam));
      if (!loaded.ok && access.scope !== "academic") return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
      if (!loaded.ok || (access.scope === "academic" && loaded.operationalReadiness == null && loaded.anoLetivo !== null)) {
        // Âmbito académico sem prontidão canónica legível por este actor:
        // snapshot mínimo só com o facto canónico de lançamento de notas.
        // Sem facto, sem finding; nunca dados financeiros nem diagnóstico novo.
        let ano = loaded.ok ? loaded.anoLetivo : null;
        let anoId = loaded.ok ? loaded.anoLetivoId : null;
        let ativo = loaded.ok ? loaded.anoLetivoAtivo : false;
        if (ano === null || !anoId) {
          const q = supabase.from("anos_letivos").select("id, ano, ativo").eq("escola_id", access.escolaId);
          const { data: year } = sessionParam ? await q.eq("id", sessionParam).maybeSingle()
            : await q.eq("ativo", true).order("created_at", { ascending: false }).limit(1).maybeSingle();
          if (year && sessionParam && year.id !== sessionParam) return NextResponse.json({ ok: false, error: "Ano lectivo alvo não encontrado." }, { status: 404 });
          ano = typeof year?.ano === "number" ? year.ano : null;
          anoId = typeof year?.id === "string" ? year.id : null;
          ativo = year?.ativo === true;
        }
        if (ano === null || !anoId) return NextResponse.json({ ok: false, error: "Ano lectivo alvo não encontrado." }, { status: 404 });
        const gradeLaunch = ativo ? await readGradeLaunchSnapshot(supabase, access.escolaId, anoId, ano) : null;
        const finding = gradeLaunch ? gradeLaunchFinding(gradeLaunch, luandaToday()) : null;
        const pautaFinding = gradeLaunch ? pautaDisponivelFinding({ trimestre: gradeLaunch.trimestre, pautasConcluidas: gradeLaunch.concluidas, downloadUrl: `/escola/${access.escolaId}/operacoes/documentos-oficiais` }) : null;
        const findings = [finding, pautaFinding].filter(Boolean);
        return NextResponse.json({ ok: true, data: {
          escola_id: access.escolaId, actor_id: auth.user.id, ano_letivo_id: anoId,
          ano_letivo_ativo: ativo, ano_letivo: ano, stage: "OPERATIONAL",
          badges: {}, blockers: findings, assist_scope: "academic",
          onboarding_finalizado: loaded.ok ? loaded.onboardingFinalizado : true,
          needs_academic_setup: false, completion_percent: 0,
          operational_readiness_unavailable: gradeLaunch === null,
          operational_readiness: gradeLaunch === null ? null : {
            ok: true, ano_letivo: ano, summary: { academico_ok: !finding },
            blockers: findings,
            resolution: { session_id: anoId, active: ativo, prices: [], grade_launch: gradeLaunch },
          },
        } }, { headers: { "Cache-Control": "private, no-store" } });
      }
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

      // Finding canónico de lançamento de notas: emitido pelo servidor a
      // partir do leitor canónico, só para quem pode ler notas nesta escola.
      let readiness = operationalReadiness;
      let blockers = Array.isArray(data?.blockers) ? data.blockers : undefined;
      if (readiness?.ok === true && anoLetivoAtivo && anoLetivoId && anoLetivo !== null) {
        const grades = access.scope === "academic" ? { allowed: true }
          : await authorizePedagogicalOperation(supabase, access.escolaId, auth.user.id, "grades.read",
              ["admin_financeiro", "admin", "admin_escola", "diretor", "secretaria", "admin_secretaria", "admin_secretario", "staff_admin"]);
        if (grades.allowed) {
          const gradeLaunch = await readGradeLaunchSnapshot(supabase, access.escolaId, anoLetivoId, anoLetivo);
          if (gradeLaunch) {
            const finding = gradeLaunchFinding(gradeLaunch, luandaToday());
            const pautaFinding = pautaDisponivelFinding({ trimestre: gradeLaunch.trimestre, pautasConcluidas: gradeLaunch.concluidas, downloadUrl: `/escola/${access.escolaId}/operacoes/documentos-oficiais` });
            const findings = [finding, pautaFinding].filter(Boolean);
            readiness = { ...readiness,
              blockers: [...(readiness.blockers ?? []).filter((b: any) => b?.code !== "GRADES_LAUNCH_PENDING" && b?.code !== "PAUTA_TRIMESTRAL_DISPONIVEL"), ...findings],
              resolution: { ...readiness.resolution, grade_launch: gradeLaunch } };
            if (blockers) blockers = [...blockers.filter((b: any) => b?.code !== "GRADES_LAUNCH_PENDING" && b?.code !== "PAUTA_TRIMESTRAL_DISPONIVEL"), ...findings];
          }
        }
      }
      const payload = {
          ...data,
          ...(blockers ? { blockers } : {}),
          escola_id: access.escolaId,
          actor_id: auth.user.id,
          ano_letivo_id: anoLetivoId,
          ano_letivo_ativo: anoLetivoAtivo,
          ano_letivo: anoLetivo,
          completion_percent: completionPercent,
          onboarding_finalizado: onboardingFinalizado,
          needs_academic_setup: needsAcademicSetup,
          operational_readiness: readiness,
          operational_readiness_unavailable: readinessUnavailable,
      };
      return NextResponse.json({
        ok: true,
        data: access.scope === "academic" ? filterSnapshotForAcademicScope(payload) : payload,
      }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Erro inesperado";
      console.error("Erro ao consultar setup:", msg);
      return NextResponse.json({ ok: false, error: "Erro ao consultar configuração da escola." }, { status: 500 });
    }
  },
);
