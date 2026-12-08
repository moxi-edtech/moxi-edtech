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

export type SetupStepKey =
  | "ano_letivo_ok"
  | "periodos_ok"
  | "avaliacao_ok"
  | "curriculo_published_ok"
  | "turmas_ok";

export const SETUP_STEPS: ReadonlyArray<{ key: SetupStepKey; label: string }> = [
  { key: "ano_letivo_ok", label: "Ano letivo ativo" },
  { key: "periodos_ok", label: "Trimestres configurados" },
  { key: "avaliacao_ok", label: "Avaliação e frequência" },
  { key: "curriculo_published_ok", label: "Currículo publicado" },
  { key: "turmas_ok", label: "Turmas geradas" },
];

export type SetupStepSummary = {
  completed: number;
  total: number;
  steps: Array<{ key: SetupStepKey; label: string; ok: boolean }>;
};

/** Academic configuration is a fixed checklist, never a proxy for operational readiness. */
export function setupStepSummary(badges?: SetupBadges): SetupStepSummary {
  const steps = SETUP_STEPS.map((step) => ({ ...step, ok: badges?.[step.key] === true }));
  return { completed: steps.filter((step) => step.ok).length, total: steps.length, steps };
}

export function setupProgressFromBadges(badges?: SetupBadges) {
  const { completed, total } = setupStepSummary(badges);
  return Math.round((completed / total) * 100);
}

export type OperationalAreaKey = "academico" | "financeiro" | "equipe" | "horarios" | "portais";

type OperationalSummaryKey = keyof NonNullable<OperationalReadiness["summary"]>;

export const OPERATIONAL_AREAS: ReadonlyArray<{
  key: OperationalAreaKey;
  label: string;
  summaryKey: OperationalSummaryKey;
}> = [
  { key: "academico", label: "Académico", summaryKey: "academico_ok" },
  { key: "financeiro", label: "Financeiro", summaryKey: "financeiro_ok" },
  { key: "equipe", label: "Equipa", summaryKey: "equipe_ok" },
  { key: "horarios", label: "Horários", summaryKey: "horarios_ok" },
  { key: "portais", label: "Portais", summaryKey: "portais_ok" },
];

export type OperationalAreaState = { key: OperationalAreaKey; label: string; ok: boolean | null };

/** `null` means the readiness payload did not report that area — never render it as success. */
export function operationalAreaStates(readiness?: OperationalReadiness | null): OperationalAreaState[] {
  return OPERATIONAL_AREAS.map((area) => {
    const value = readiness?.summary?.[area.summaryKey];
    return { key: area.key, label: area.label, ok: typeof value === "boolean" ? value : null };
  });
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

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export function setupBlockerSeverityLabel(severity?: string): string | null {
  switch ((severity ?? "").toLowerCase()) {
    case "critical":
      return "Crítica";
    case "high":
      return "Alta";
    case "medium":
      return "Média";
    case "low":
      return "Baixa";
    case "info":
      return "Informativa";
    default:
      return null;
  }
}

/** Stable severity-first ordering; unknown severities stay in their original order at the end. */
export function sortSetupBlockers(blockers: SetupBlocker[] = []): SetupBlocker[] {
  return blockers
    .map((blocker, index) => ({ blocker, index }))
    .sort((a, b) => {
      const rankA = SEVERITY_ORDER[(a.blocker.severity ?? "").toLowerCase()] ?? 5;
      const rankB = SEVERITY_ORDER[(b.blocker.severity ?? "").toLowerCase()] ?? 5;
      return rankA - rankB || a.index - b.index;
    })
    .map(({ blocker }) => blocker);
}

export const SETUP_BLOCKER_AREA_LABELS: Record<string, string> = {
  lifecycle: "Ciclo de vida",
  academico: "Académico",
  financeiro: "Financeiro",
  equipe: "Equipa",
  horarios: "Horários",
  portais: "Portais",
  alunos: "Alunos",
};

const AREA_ORDER = ["lifecycle", "academico", "financeiro", "equipe", "horarios", "portais", "alunos"];

export function setupBlockerAreaLabel(area?: string): string {
  return (area && SETUP_BLOCKER_AREA_LABELS[area]) || "Geral";
}

export type SetupBlockerGroup = { area: string; label: string; items: SetupBlocker[] };

export function groupSetupBlockersByArea(blockers: SetupBlocker[] = []): SetupBlockerGroup[] {
  const groups = new Map<string, SetupBlocker[]>();
  for (const blocker of blockers) {
    const area = blocker.area || "geral";
    groups.set(area, [...(groups.get(area) ?? []), blocker]);
  }
  const rank = (area: string) => {
    const index = AREA_ORDER.indexOf(area);
    return index === -1 ? AREA_ORDER.length : index;
  };
  return [...groups.entries()]
    .sort(([areaA], [areaB]) => rank(areaA) - rank(areaB))
    .map(([area, items]) => ({ area, label: setupBlockerAreaLabel(area), items }));
}

export type SetupBlockerOwner = "escola" | "klasse";

const KLASSE_OWNED_BLOCKERS = new Set(["SCHOOL_STATUS_BLOCKED", "PORTAL_ALUNO_DISABLED"]);

/** Who can actually unblock it: the school, or the KLASSE platform team. */
export function setupBlockerOwner(blocker: SetupBlocker): SetupBlockerOwner {
  return blocker.code && KLASSE_OWNED_BLOCKERS.has(blocker.code) ? "klasse" : "escola";
}

export function isSchoolOperational(readiness?: OperationalReadiness | null): boolean {
  return readiness?.ok === true && readiness.summary?.operational_ok === true;
}
