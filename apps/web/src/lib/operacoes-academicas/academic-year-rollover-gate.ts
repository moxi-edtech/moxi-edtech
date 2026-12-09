import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePapel } from "@/lib/permissions";
import type { Database } from "~types/supabase";

type Client = SupabaseClient<Database>;

export type AcademicYearRolloverState = {
  shouldOpenWizard: boolean;
  activeYear: {
    id: string;
    ano: number;
    dataInicio: string;
    dataFim: string;
  } | null;
  today: string;
};

const ROLLOVER_ROLES = new Set([
  "admin",
  "admin_escola",
  "staff_admin",
  "admin_financeiro",
  "admin_secretaria",
  "super_admin",
  "global_admin",
]);

export function getLuandaDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Luanda",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function canManageAcademicYearRollover(role: string | null | undefined): boolean {
  const rawRole = String(role ?? "").trim().toLowerCase();
  const normalizedRole = normalizePapel(rawRole);
  return ROLLOVER_ROLES.has(normalizedRole ?? rawRole);
}

export function isAcademicYearExpired(dataFim: string, today: string): boolean {
  return dataFim < today;
}

export async function getAcademicYearRolloverState(
  supabase: Client,
  escolaId: string,
  role: string | null | undefined,
  now = new Date()
): Promise<AcademicYearRolloverState> {
  const today = getLuandaDate(now);

  if (!canManageAcademicYearRollover(role)) {
    return { shouldOpenWizard: false, activeYear: null, today };
  }

  const { data, error } = await supabase
    .from("anos_letivos")
    .select("id, ano, data_inicio, data_fim")
    .eq("escola_id", escolaId)
    .eq("ativo", true)
    .order("data_inicio", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return { shouldOpenWizard: false, activeYear: null, today };
  }

  if (!data) {
    return { shouldOpenWizard: true, activeYear: null, today };
  }

  const activeYear = {
    id: data.id,
    ano: data.ano,
    dataInicio: data.data_inicio,
    dataFim: data.data_fim,
  };

  return {
    shouldOpenWizard: isAcademicYearExpired(activeYear.dataFim, today),
    activeYear,
    today,
  };
}

/** Menu visibility only. The existing rollover authorization and redirect gate remain unchanged. */
export async function getAcademicYearSidebarState(supabase: Client, escolaId: string, role: string, now = new Date()) {
  const today = getLuandaDate(now);
  const { data: current, error } = await supabase.from("anos_letivos")
    .select("ano, data_inicio, data_fim").eq("escola_id", escolaId).eq("ativo", true)
    .order("data_inicio", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error || !current) return { showAcademicYearRollover: false, showPreviousAcademicYear: false };

  const showAcademicYearRollover = canManageAcademicYearRollover(role) && Boolean(current.data_fim && isAcademicYearExpired(current.data_fim, today));
  // A future prepared year must not expose post-rollover operations prematurely.
  if (!current.data_inicio || current.data_inicio > today) return { showAcademicYearRollover, showPreviousAcademicYear: false };
  const { data: previous, error: previousError } = await supabase.from("anos_letivos")
    .select("id").eq("escola_id", escolaId).eq("ativo", false)
    .lt("ano", current.ano).lt("data_fim", today).lte("data_fim", current.data_inicio)
    .limit(1).maybeSingle();
  return { showAcademicYearRollover, showPreviousAcademicYear: !previousError && Boolean(previous) };
}
