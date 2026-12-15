import { NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { loadSchoolSetup } from "@/lib/api/loadSchoolSetup";
import { authenticateSetupRequest, resolveSetupAccess } from "@/lib/api/setupAccess";
import { assistAssignmentTarget, contextualFindingPresent } from "@/lib/setupContextualResolution";
import { schoolFacingBlocker } from "@/lib/setupStateContract";
import { dispatchAssistNotificacao } from "@/lib/notificacoes/dispatchAssistNotificacao";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Assign a pending Assist finding to the responsible role, in place.
 * Same tenant/role fence as setup/state; the finding is revalidated against
 * the authorized snapshot and recipients are derived server-side from the
 * code — the client supplies neither people nor privileges.
 */
export async function POST(req: Request, context: RouteContext) {
  const { id: escolaId } = await context.params;
  try {
    const body = await req.json().catch(() => null) as { code?: unknown; ano_letivo_id?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code : "";
    const anoLetivoId = typeof body?.ano_letivo_id === "string" ? body.ano_letivo_id : null;
    const target = assistAssignmentTarget(code);
    if (!target) return NextResponse.json({ ok: false, error: "Pendência não atribuível." }, { status: 400 });

    const supabase = await createRouteClient();
    const auth = await authenticateSetupRequest(supabase);
    if (!auth.ok) return auth.response;
    const access = await resolveSetupAccess({
      supabase, user: auth.user, requestedEscolaId: escolaId,
      route: "/api/escola/[id]/admin/setup/assign",
    });
    if (!access.ok) return access.response;

    const loaded = await loadSchoolSetup(supabase, access.escolaId, null, undefined, anoLetivoId);
    if (!loaded.ok || loaded.readinessUnavailable || !loaded.operationalReadiness) {
      return NextResponse.json({ ok: false, error: "Não foi possível confirmar a pendência." }, { status: 409 });
    }
    const state = {
      ...loaded.state,
      escola_id: access.escolaId,
      ano_letivo_id: loaded.anoLetivoId,
      ano_letivo_ativo: loaded.anoLetivoAtivo,
      ano_letivo: loaded.anoLetivo,
      onboarding_finalizado: loaded.onboardingFinalizado,
      operational_readiness: loaded.operationalReadiness,
      operational_readiness_unavailable: false,
    };
    if (!contextualFindingPresent(state, [code])) {
      return NextResponse.json({ ok: false, error: "Esta pendência já não consta da configuração actual." }, { status: 409 });
    }
    const blocker = (loaded.operationalReadiness.blockers ?? []).find((b: { code?: string }) => b.code === code);
    const title = schoolFacingBlocker(blocker ?? { code }).title ?? "Pendência por resolver";

    const result = await dispatchAssistNotificacao({
      supabase: supabase as never,
      escolaId: access.escolaId,
      code,
      anoLetivoId: loaded.anoLetivoId,
      target,
      title,
      actorId: auth.user.id,
    });
    if (!result.ok) return NextResponse.json({ ok: false, error: "Não foi possível avisar a equipa." }, { status: 502 });
    return NextResponse.json({ ok: true, notified: result.notified, target },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("Erro ao atribuir pendência:", e instanceof Error ? e.message : "erro");
    return NextResponse.json({ ok: false, error: "Não foi possível passar esta pendência." }, { status: 500 });
  }
}
