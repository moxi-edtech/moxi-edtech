export type SetupBadges = {
  ano_letivo_ok?: boolean;
  periodos_ok?: boolean;
  avaliacao_ok?: boolean;
  curriculo_draft_ok?: boolean;
  curriculo_published_ok?: boolean;
  turmas_ok?: boolean;
};

export type OperationalReadiness = {
  ok?: boolean;
  ano_letivo?: number | null;
  summary?: {
    school_status_ok?: boolean;
    onboarding_setup_ok?: boolean;
    academico_ok?: boolean;
    financeiro_ok?: boolean;
    equipe_ok?: boolean;
    horarios_ok?: boolean;
    portais_ok?: boolean;
    operational_ok?: boolean;
  };
  badges?: Record<string, boolean | undefined>;
  metrics?: Record<string, number | null | undefined>;
  blockers?: Array<{
    code?: string;
    area?: string;
    severity?: string;
    title?: string;
    detail?: string;
    fix_cta?: { label?: string; href?: string };
  }>;
};

export function setupProgressFromBadges(badges?: SetupBadges) {
  const steps = [
    Boolean(badges?.ano_letivo_ok),
    Boolean(badges?.periodos_ok),
    Boolean(badges?.avaliacao_ok),
    Boolean(badges?.curriculo_published_ok),
    Boolean(badges?.turmas_ok),
  ];
  return Math.round((steps.filter(Boolean).length / steps.length) * 100);
}

export type SetupBlocker = NonNullable<OperationalReadiness["blockers"]>[number];

export function mergeSetupBlockers(setup: SetupBlocker[] = [], operational: SetupBlocker[] = []): SetupBlocker[] {
  const blockers = new Map<string, SetupBlocker>();
  for (const blocker of [...setup, ...operational]) {
    const key = blocker.code || (blocker.title ?? "") + ":" + (blocker.detail ?? "");
    blockers.set(key, { ...blockers.get(key), ...blocker });
  }
  return [...blockers.values()];
}

export function isSchoolOperational(readiness?: OperationalReadiness | null): boolean {
  return readiness?.ok === true && readiness.summary?.operational_ok === true;
}
