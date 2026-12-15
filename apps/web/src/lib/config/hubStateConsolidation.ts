import {
  isSchoolOperational,
  operationalAreaStates,
  schoolStatusFindings,
  setupStepSummary,
  type OperationalAreaState,
  type OperationalReadiness,
  type SetupBadges,
  type SetupBlocker,
  type SetupStepSummary,
} from "../setupStateContract";
import { contextualResolution, setupFindingDisposition, type ResolutionKind } from "../setupContextualResolution";
import { CONFIG_MODULES } from "./configModules";

/**
 * One presentation model for Hub, Estado da escola and Assist.
 * Diagnosis stays canonical (schoolStatusFindings); this only groups and
 * labels the same snapshot so no surface counts differently from another.
 * Permission limits are visibility, never pendencies. Unavailable data is
 * never rendered as ready.
 */
export type PendencyGroupKey = "obrigatorio" | "sugestao" | "acompanhamento" | "visibilidade" | "indisponivel";

export type PendencyGroup = {
  key: PendencyGroupKey;
  label: string;
  detail: string;
  items: SetupBlocker[];
  count: number;
};

export type FeeVisibility = "ready" | "denied" | "unavailable" | "loading" | "idle";

export type PendencyPresentation = {
  headline: string;
  ready: boolean;
  verified: boolean;
  readOnly: boolean;
  groups: PendencyGroup[];
  mandatory: SetupBlocker[];
  advisory: SetupBlocker[];
  academic: SetupBlocker[];
  counts: Record<PendencyGroupKey, number>;
  areas: OperationalAreaState[];
  steps: SetupStepSummary;
};

export function derivePendencyPresentation(input: {
  badges?: SetupBadges;
  blockers?: SetupBlocker[];
  readiness?: OperationalReadiness | null;
  readOnly?: boolean;
  feeVisibility?: FeeVisibility;
  feeSuggestionCount?: number;
}): PendencyPresentation {
  const { pending, advisory, academic } = schoolStatusFindings(input.badges, input.blockers, input.readiness);
  const verified = input.readiness?.ok === true;
  const feeDenied = input.feeVisibility === "denied";
  const feeUnavailable = input.feeVisibility === "unavailable" || input.feeVisibility === "loading";
  const ready = !input.readOnly && verified && isSchoolOperational(input.readiness) && pending.length === 0 && !feeUnavailable;
  const visibility: SetupBlocker[] = feeDenied
    ? [{ title: "Taxas opcionais por ver", detail: "Não tens permissão para ver as taxas opcionais neste portal. É apenas uma limitação de visibilidade e não conta como pendência obrigatória da escola." }]
    : [];
  const unavailable: SetupBlocker[] = [
    ...(!verified ? [{ title: "Estado por verificar", detail: "Não foi possível confirmar todas as áreas agora. Tenta novamente antes de concluir que está tudo pronto." }] : []),
    ...(feeUnavailable ? [{ title: "Taxas por verificar", detail: "Não foi possível confirmar as taxas opcionais agora." }] : []),
  ];
  const feeSuggestions = Math.max(0, input.feeSuggestionCount ?? 0);
  const groups: PendencyGroup[] = [
    { key: "obrigatorio", label: "O que falta configurar", detail: "Bloqueia o funcionamento da escola.", items: pending, count: pending.length },
    { key: "sugestao", label: "Sugestões do Assist", detail: "Opcional: melhora a operação, não bloqueia.", items: advisory, count: advisory.length + feeSuggestions },
    { key: "acompanhamento", label: "Acompanhamento académico", detail: "Actividades do ano lectivo, fora da configuração inicial.", items: academic, count: academic.length },
    { key: "visibilidade", label: "Limitações de visibilidade", detail: "O que este portal não te deixa ver. Não é pendência da escola.", items: visibility, count: visibility.length },
    { key: "indisponivel", label: "Por verificar", detail: "Dados que não foi possível confirmar agora.", items: unavailable, count: unavailable.length },
  ];
  const headline = input.readOnly
    ? "Ano lectivo em consulta"
    : ready
      ? "Escola pronta a funcionar"
      : pending.length > 0
        ? "Há tarefas por concluir"
        : "Não foi possível verificar todas as áreas";
  return {
    headline,
    ready,
    verified,
    readOnly: Boolean(input.readOnly),
    groups,
    mandatory: pending,
    advisory,
    academic,
    counts: Object.fromEntries(groups.map((g) => [g.key, g.count])) as Record<PendencyGroupKey, number>,
    areas: operationalAreaStates(input.readiness),
    steps: setupStepSummary(input.badges),
  };
}

const KIND_MODULE: Record<ResolutionKind, string> = {
  prices: "mensalidades",
  "financial-start": "mensalidades",
  banking: "identidade",
  teachers: "turmas",
  timetables: "horarios",
  evaluation: "avaliacao",
  "assessment-realization": "avaliacao",
  "council-minutes": "avaliacao",
  calendar: "calendario",
  curriculum: "turmas",
  academic: "turmas",
};

export function moduleIdForFinding(code?: string): string | null {
  const kind = contextualResolution(code);
  if (kind) return KIND_MODULE[kind];
  const disposition = setupFindingDisposition(code);
  if (disposition.mode === "workspace" || disposition.mode === "dependency") {
    const slug = disposition.path.replace("/admin/configuracoes/", "");
    if (CONFIG_MODULES.some((m) => m.id === slug)) return slug;
    if (disposition.path.includes("professores") || disposition.path.includes("turmas")) return "turmas";
    return null;
  }
  return null;
}

export type ModulePendencyState = {
  moduleId: string;
  status: "pronta" | "pendente" | "sugestao" | "por-verificar" | "sem-diagnostico";
  label: string;
  mandatory: number;
  advisory: number;
};

/** Real state per hub card, derived only from the canonical snapshot. */
export function deriveModulePendencyStates(presentation: PendencyPresentation): Record<string, ModulePendencyState> {
  const byModule = new Map<string, { mandatory: number; advisory: number }>();
  for (const item of presentation.mandatory) {
    const id = moduleIdForFinding(item.code);
    if (id) byModule.set(id, { mandatory: (byModule.get(id)?.mandatory ?? 0) + 1, advisory: byModule.get(id)?.advisory ?? 0 });
  }
  for (const item of presentation.advisory) {
    const id = moduleIdForFinding(item.code);
    if (id) byModule.set(id, { mandatory: byModule.get(id)?.mandatory ?? 0, advisory: (byModule.get(id)?.advisory ?? 0) + 1 });
  }
  const diagnosed = new Set(["sistema", "calendario", "avaliacao", "turmas", "estrutura", "horarios", "financeiro", "mensalidades", "identidade"]);
  const states: Record<string, ModulePendencyState> = {};
  for (const mod of CONFIG_MODULES) {
    const counts = byModule.get(mod.id) ?? { mandatory: 0, advisory: 0 };
    if (mod.id === "sistema") {
      states[mod.id] = {
        moduleId: mod.id,
        status: presentation.counts.obrigatorio > 0 ? "pendente" : presentation.ready ? "pronta" : "por-verificar",
        label: presentation.counts.obrigatorio > 0
          ? `${presentation.counts.obrigatorio} por resolver`
          : presentation.ready ? "Pronta" : "Por verificar",
        mandatory: presentation.counts.obrigatorio,
        advisory: presentation.counts.sugestao,
      };
    } else if (counts.mandatory > 0) {
      states[mod.id] = { moduleId: mod.id, status: "pendente", label: `${counts.mandatory} por resolver`, ...counts };
    } else if (counts.advisory > 0) {
      states[mod.id] = { moduleId: mod.id, status: "sugestao", label: `${counts.advisory} ${counts.advisory === 1 ? "sugestão" : "sugestões"}`, ...counts };
    } else if (!presentation.verified && diagnosed.has(mod.id)) {
      states[mod.id] = { moduleId: mod.id, status: "por-verificar", label: "Por verificar", ...counts };
    } else if (diagnosed.has(mod.id)) {
      states[mod.id] = { moduleId: mod.id, status: "pronta", label: "Pronta", ...counts };
    } else {
      states[mod.id] = { moduleId: mod.id, status: "sem-diagnostico", label: "Configurar", ...counts };
    }
  }
  return states;
}

export type PreviewRow = { label: string; before: string; after: string; consequential?: boolean };

/**
 * Consistent before→after preview contract for configuration journeys.
 * Explicit confirmation only where a change substitutes, charges or restricts.
 */
export function previewNeedsConfirmation(rows: readonly PreviewRow[]): boolean {
  return rows.some((row) => row.consequential && row.before !== row.after);
}

export function queuePreview(presentation: PendencyPresentation): PreviewRow[] {
  return presentation.mandatory.map((item) => ({
    label: item.title || "Tarefa por rever",
    before: "Por resolver",
    after: "Resolvida no lugar, com confirmação após reverificação",
  }));
}
