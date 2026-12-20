export const DEFAULT_RESERVA_EXPIRACAO_HORAS = 48;
export const MIN_RESERVA_EXPIRACAO_HORAS = 1;
export const MAX_RESERVA_EXPIRACAO_HORAS = 168;
export const DEFAULT_PENDENCIA_SLA_HORAS = 72;
export const MIN_PENDENCIA_SLA_HORAS = 1;
export const MAX_PENDENCIA_SLA_HORAS = 720;
export const MIN_ANO_LETIVO_ADMISSOES = 2000;
export const MAX_ANO_LETIVO_ADMISSOES = 2100;
export const DEFAULT_MODO_PORTAL_ADMISSOES = "ingresso_imediato";

export const MODOS_PORTAL_ADMISSOES = [
  "ingresso_imediato",
  "pre_candidatura_proximo_ano",
] as const;

export type ModoPortalAdmissoes = (typeof MODOS_PORTAL_ADMISSOES)[number];

export const DEFAULT_DOCUMENTOS_ADMISSAO = [
  { id: "bi_candidato", label: "BI do candidato" },
  { id: "foto_candidato", label: "Fotografia do candidato" },
  { id: "certificado_habilitacoes", label: "Certificado ou declaração" },
  { id: "bi_encarregado", label: "BI do encarregado" },
] as const;

export function normalizeReservaExpiracaoHoras(value: unknown) {
  const numericValue =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : DEFAULT_RESERVA_EXPIRACAO_HORAS;

  if (!Number.isFinite(numericValue)) return DEFAULT_RESERVA_EXPIRACAO_HORAS;

  return Math.min(
    MAX_RESERVA_EXPIRACAO_HORAS,
    Math.max(MIN_RESERVA_EXPIRACAO_HORAS, Math.trunc(numericValue))
  );
}

export function getReservaExpiracaoHorasFromConfig(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return DEFAULT_RESERVA_EXPIRACAO_HORAS;
  }

  return normalizeReservaExpiracaoHoras(
    (config as Record<string, unknown>).reserva_expiracao_horas
  );
}

export function normalizePendenciaSlaHoras(value: unknown) {
  const numericValue =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : DEFAULT_PENDENCIA_SLA_HORAS;

  if (!Number.isFinite(numericValue)) return DEFAULT_PENDENCIA_SLA_HORAS;

  return Math.min(
    MAX_PENDENCIA_SLA_HORAS,
    Math.max(MIN_PENDENCIA_SLA_HORAS, Math.trunc(numericValue))
  );
}

export function getPendenciaSlaHorasFromConfig(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return DEFAULT_PENDENCIA_SLA_HORAS;
  }

  return normalizePendenciaSlaHoras(
    (config as Record<string, unknown>).pendencia_sla_horas
  );
}

export function normalizeAnoLetivoAdmissoes(value: unknown) {
  const numericValue =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : null;

  if (!Number.isFinite(numericValue)) return null;

  const year = Math.trunc(Number(numericValue));
  if (year < MIN_ANO_LETIVO_ADMISSOES || year > MAX_ANO_LETIVO_ADMISSOES) return null;
  return year;
}

export function getAnoLetivoAdmissoesFromConfig(config: unknown, fallback?: number | null) {
  const fallbackYear = normalizeAnoLetivoAdmissoes(fallback);
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return fallbackYear;
  }

  return normalizeAnoLetivoAdmissoes(
    (config as Record<string, unknown>).ano_letivo_admissoes
  ) ?? fallbackYear;
}

export function normalizeModoPortalAdmissoes(value: unknown): ModoPortalAdmissoes {
  return MODOS_PORTAL_ADMISSOES.includes(value as ModoPortalAdmissoes)
    ? (value as ModoPortalAdmissoes)
    : DEFAULT_MODO_PORTAL_ADMISSOES;
}

export function getModoPortalAdmissoesFromConfig(config: unknown): ModoPortalAdmissoes {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return DEFAULT_MODO_PORTAL_ADMISSOES;
  }

  return normalizeModoPortalAdmissoes(
    (config as Record<string, unknown>).modo_portal_admissoes
  );
}

export function getAnoLetivoFormaisAbertasFromConfig(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  return normalizeAnoLetivoAdmissoes(
    (config as Record<string, unknown>).ano_letivo_formais_aberto
  );
}

export function isFormalAdmissionYearOpen(
  targetYear: number | null,
  explicitlyOpenYear: number | null,
  activeYear: number | null,
) {
  return targetYear !== null && Number.isInteger(targetYear) && targetYear === (explicitlyOpenYear ?? activeYear);
}

export function getDocumentosAdmissaoCatalogoFromConfig(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return [...DEFAULT_DOCUMENTOS_ADMISSAO];
  }

  const rawCatalog = (config as Record<string, unknown>).documentos_admissao_catalogo;
  if (!Array.isArray(rawCatalog)) return [...DEFAULT_DOCUMENTOS_ADMISSAO];

  const catalog = rawCatalog
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id.trim().toLowerCase() : "";
      const label = typeof record.label === "string" ? record.label.trim() : "";
      if (!/^[a-z0-9_-]{1,120}$/.test(id) || label.length < 2) return null;
      return { id, label: label.slice(0, 120) };
    })
    .filter((item): item is { id: string; label: string } => Boolean(item));

  return catalog.length > 0 ? catalog : [...DEFAULT_DOCUMENTOS_ADMISSAO];
}

export type PublicAdmissionCutover = { year: number; starts_on: string };

export function admissionCutoverTimestamp(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const midnightUtc = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(midnightUtc) || new Date(midnightUtc).toISOString().slice(0, 10) !== day) return null;
  // Angola civil time is UTC+01:00.
  return midnightUtc - 60 * 60 * 1000;
}

export function admissionLocalDay(now: number = Date.now()) {
  return new Date(now + 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function readPublicAdmissionCutover(config: unknown): PublicAdmissionCutover | null {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  const raw = (config as Record<string, unknown>).public_admission_cutover;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.year !== "number" || normalizeAnoLetivoAdmissoes(entry.year) !== entry.year ||
      typeof entry.starts_on !== "string" || admissionCutoverTimestamp(entry.starts_on) === null) return null;
  return { year: entry.year, starts_on: entry.starts_on };
}

/** Chooses the intake year, not the school's operational academic year. */
export function resolvePublicAdmissionCycle(
  config: unknown,
  activeYear: number | null,
  fallbackYear: number | null = activeYear,
  now: number = Date.now(),
) {
  const cutover = readPublicAdmissionCutover(config);
  const configuredYear = getAnoLetivoAdmissoesFromConfig(config, fallbackYear);
  const pre = getModoPortalAdmissoesFromConfig(config) === "pre_candidatura_proximo_ano";
  const explicitlyOpen = getAnoLetivoFormaisAbertasFromConfig(config);
  const open = !pre && isFormalAdmissionYearOpen(configuredYear, explicitlyOpen, activeYear);
  // A future schedule overlays the saved policy only when its date arrives.
  // It cannot silently reopen admissions or discard pre-candidature beforehand.
  if (cutover && activeYear !== null && cutover.year >= activeYear && cutover.year <= activeYear + 1) {
    const startsAt = admissionCutoverTimestamp(cutover.starts_on);
    if (startsAt !== null && now >= startsAt) {
      return { year: cutover.year, open: true, pre: false, cutover };
    }
    return { year: configuredYear, open, pre, cutover };
  }
  // A completed schedule from an older year cannot become a permanent override.
  return { year: configuredYear, open, pre, cutover: null };
}
