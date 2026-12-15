import { applyKf2ListInvariants } from "@/lib/kf2";
import { setupProgressFromBadges } from "@/lib/setupStateContract";
import type { RequestTelemetry } from "@/lib/perf/requestTelemetry";

/** Called only after the route's existing tenant and role guards. Never uses service role. */
export async function loadSchoolSetup(
  supabase: any,
  escolaId: string,
  requestedYearParam: string | null,
  telemetry?: RequestTelemetry,
  requestedSessionId: string | null = null,
) {
  const measured = (name: string, fn: () => Promise<any>): Promise<any> =>
    telemetry ? telemetry.measure(name, fn) : fn();
  const requestedYear = requestedYearParam === null ? null : Number(requestedYearParam);
  if (requestedYear !== null && (!Number.isInteger(requestedYear) || requestedYear < 2000 || requestedYear > 2100)) {
    return { ok: false as const, status: 400, error: "Ano letivo inválido." };
  }
  if (requestedSessionId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedSessionId)) return { ok: false as const, status: 400, error: "Ano lectivo inválido." };
  const { data: escolaRow, error: escolaError } = await measured("school_row", () => supabase.from("escolas")
    .select("onboarding_finalizado, needs_academic_setup").eq("id", escolaId).maybeSingle());
  if (escolaError || !escolaRow) return { ok: false as const, status: 500, error: "Erro ao consultar configuração da escola." };
  const onboardingFinalizado = Boolean(escolaRow.onboarding_finalizado);
  const needsAcademicSetup = typeof escolaRow.needs_academic_setup === "boolean" ? escolaRow.needs_academic_setup : !onboardingFinalizado;
  const yearQuery = supabase.from("anos_letivos").select("id, ano, ativo").eq("escola_id", escolaId);
  const { data: year, error: yearError } = await measured("active_year", () => requestedSessionId !== null
    ? yearQuery.eq("id", requestedSessionId).maybeSingle()
    : requestedYear !== null
    ? yearQuery.eq("ano", requestedYear).maybeSingle()
    : applyKf2ListInvariants(yearQuery.eq("ativo", true), {
      defaultLimit: 1, order: [{ column: "created_at", ascending: false }],
    }).maybeSingle());
  if (yearError) return { ok: false as const, status: 500, error: "Erro ao consultar ano letivo." };
  if ((!year && (requestedYear !== null || requestedSessionId !== null)) || (year && requestedYear !== null && year.ano !== requestedYear)) return { ok: false as const, status: 404, error: "Ano letivo alvo não encontrado." };
  const anoLetivo = typeof year?.ano === "number" ? year.ano : null;
  telemetry?.setMeta("ano_letivo", anoLetivo);
  const lifecycle = { onboardingFinalizado, needsAcademicSetup, requestedYear, anoLetivo, anoLetivoId: typeof year?.id === "string" ? year.id : null, anoLetivoAtivo: year?.ativo === true };
  if (anoLetivo === null) return { ok: true as const, ...lifecycle, state: null, operationalReadiness: null, readinessUnavailable: false, progress: 0 };
  const args = { p_escola_id: escolaId, p_ano_letivo: anoLetivo };
  const overview = await measured("setup_overview_rpc", () => supabase.rpc("get_school_setup_overview", args));
  let state: any = null;
  let operationalReadiness: any = null;
  let readinessUnavailable = false;

  if (!overview.error && overview.data?.ok === true) {
    state = overview.data.setup_state;
    const readiness = overview.data.operational_readiness;
    readinessUnavailable = !readiness || readiness.ok !== true || (readiness.resolution?.session_id != null && readiness.resolution.session_id !== year?.id);
    operationalReadiness = readinessUnavailable ? null : readiness;
  } else {
    // Transition fallback for environments without the overview RPC (or when
    // the combined read fails): keep the academic setup visible and mark
    // readiness as unavailable.
    const fallback = await measured("setup_state_rpc", () => supabase.rpc("get_setup_state", args));
    if (fallback.error || !fallback.data || fallback.data.ok === false) {
      return { ok: false as const, status: 500, error: "Erro ao consultar configuração académica." };
    }
    state = fallback.data;
    readinessUnavailable = true;
    console.warn("get_school_setup_overview indisponível; a devolver setup sem prontidão.", overview.error?.message ?? "");
  }
  if (!state) return { ok: false as const, status: 500, error: "Erro ao consultar configuração académica." };

  return {
    ok: true as const,
    ...lifecycle,
    state,
    operationalReadiness,
    readinessUnavailable,
    progress: setupProgressFromBadges(state.badges),
  };
}
