export type GradePeriodRow = {
  id: string;
  numero: number;
  data_inicio: string | null;
  data_fim: string | null;
  trava_notas_em: string | null;
};

export type GradePeriodState = "current" | "future" | "past" | "locked" | "unconfigured";

export function schoolCalendarDate(now: Date, timeZone = "Africa/Luanda"): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [date.year, date.month, date.day].join("-");
}

/** Exclusive upper bound for the ordinary KLASSE grade window, in Luanda time.
 * The configured deadline governs grading only; it does not change official dates.
 * PostgreSQL remains authoritative for writes. */
export function effectiveGradeDeadline(period: Pick<GradePeriodRow,"data_fim"|"trava_notas_em">): string | null {
  if (!period.data_fim || !/^\d{4}-\d{2}-\d{2}$/.test(period.data_fim)) return null;
  const civil = Date.parse(period.data_fim+"T00:00:00Z");
  if (!Number.isFinite(civil) || new Date(civil).toISOString().slice(0,10)!==period.data_fim) return null;
  const midnight = civil-3_600_000;
  if (!Number.isFinite(midnight)) return null;
  const end = midnight + 86_400_000;
  const configured = period.trava_notas_em ? Date.parse(period.trava_notas_em) : end;
  if (!Number.isFinite(configured)) return null;
  return new Date(configured).toISOString();
}

export function gradePeriodState(
  period: Pick<GradePeriodRow, "data_inicio" | "data_fim" | "trava_notas_em">,
  now = new Date(),
  timeZone = "Africa/Luanda",
): GradePeriodState {
  const start = period.data_inicio;
  const end = period.data_fim;
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) return "unconfigured";
  const effective = effectiveGradeDeadline(period);
  if (!effective || !Number.isFinite(now.getTime())) return "unconfigured";
  const today = schoolCalendarDate(now, timeZone);
  if (today < start) return "future";
  if (period.trava_notas_em) {
    const lock = Date.parse(period.trava_notas_em);
    if (!Number.isFinite(lock)) return "unconfigured";
    if (lock <= now.getTime()) return "locked";
  }
  if (!period.trava_notas_em && (timeZone === "Africa/Luanda" ? now.getTime() >= Date.parse(effective) : today > end)) return "past";
  return "current";
}

export function currentGradePeriod(
  periods: ReadonlyArray<GradePeriodRow>, now = new Date(), timeZone = "Africa/Luanda",
): number | null {
  const matching = periods.filter((period) => gradePeriodState(period, now, timeZone) === "current");
  return matching.length === 1 && Number.isInteger(matching[0].numero) &&
    matching[0].numero >= 1 && matching[0].numero <= 3
    ? matching[0].numero : null;
}
