import { applyKf2ListInvariants } from "@/lib/kf2";
import { setupProgressFromBadges } from "@/lib/setupStateContract";

/** Called only after the route's existing tenant and role guards. Never uses service role. */
export async function loadSchoolSetup(supabase: any, escolaId: string, requestedYearParam: string | null) {
  const requestedYear = requestedYearParam === null ? null : Number(requestedYearParam);
  if (requestedYear !== null && (!Number.isInteger(requestedYear) || requestedYear < 2000 || requestedYear > 2100)) {
    return { ok: false as const, status: 400, error: "Ano letivo inválido." };
  }
  const { data: escolaRow, error: escolaError } = await supabase.from("escolas")
    .select("onboarding_finalizado, needs_academic_setup").eq("id", escolaId).maybeSingle();
  if (escolaError || !escolaRow) return { ok: false as const, status: 500, error: "Erro ao consultar configuração da escola." };
  const onboardingFinalizado = Boolean(escolaRow.onboarding_finalizado);
  const needsAcademicSetup = typeof escolaRow.needs_academic_setup === "boolean" ? escolaRow.needs_academic_setup : !onboardingFinalizado;
  const yearQuery = supabase.from("anos_letivos").select("ano").eq("escola_id", escolaId);
  const { data: year, error: yearError } = requestedYear !== null
    ? await yearQuery.eq("ano", requestedYear).maybeSingle()
    : await applyKf2ListInvariants(yearQuery.eq("ativo", true), {
      defaultLimit: 1, order: [{ column: "created_at", ascending: false }],
    }).maybeSingle();
  if (yearError) return { ok: false as const, status: 500, error: "Erro ao consultar ano letivo." };
  if (!year && requestedYear !== null) return { ok: false as const, status: 404, error: "Ano letivo alvo não encontrado." };
  const anoLetivo = typeof year?.ano === "number" ? year.ano : null;
  const lifecycle = { onboardingFinalizado, needsAcademicSetup, requestedYear, anoLetivo };
  if (anoLetivo === null) return { ok: true as const, ...lifecycle, state: null, operationalReadiness: null, readinessUnavailable: false, progress: 0 };
  const args = { p_escola_id: escolaId, p_ano_letivo: anoLetivo };
  const { data: state, error: stateError } = await supabase.rpc("get_setup_state", args);
  if (stateError || !state) return { ok: false as const, status: 500, error: "Erro ao consultar configuração académica." };
  const { data: operationalReadiness, error: readinessError } = await supabase.rpc("get_school_operational_readiness", args);
  // Readiness is a separate read. Its failure must not hide the academic setup
  // the school can still edit; callers render "estado operacional indisponível".
  const readinessUnavailable = Boolean(readinessError) || !operationalReadiness || operationalReadiness.ok !== true;
  if (readinessUnavailable) {
    console.warn("get_school_operational_readiness indisponível; a devolver apenas o setup académico.", readinessError?.message ?? "");
  }
  return {
    ok: true as const,
    ...lifecycle,
    state,
    operationalReadiness: readinessUnavailable ? null : operationalReadiness,
    readinessUnavailable,
    progress: setupProgressFromBadges(state.badges),
  };
}
