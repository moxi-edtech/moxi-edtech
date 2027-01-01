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
 *
 * Product decisions (David, 2026-12-15), encoded here so every surface
 * obeys the same rules:
 * 1. Hub configures, Estado diagnoses, Assist resolves in context.
 * 2. Bands and limits are editable suggestions, except legal or integrity
 *    restrictions, which stay non-editable with a visible plain reason.
 * 3. Blocking only when continuing compromises data, security or mandatory
 *    academic rules; everything else is advisory and never blocks.
 */

export type SurfaceRoleKey = "hub" | "estado" | "assist";

export type SurfaceRole = {
  key: SurfaceRoleKey;
  title: string;
  verb: string;
  purpose: string;
  actionLabel: string;
};

/** Canonical roles: no surface promises another surface's job. */
export const SURFACE_ROLES: Record<SurfaceRoleKey, SurfaceRole> = {
  hub: {
    key: "hub",
    title: "Configurações",
    verb: "configurar",
    purpose: "Configura a escola, módulo a módulo.",
    actionLabel: "Configurar",
  },
  estado: {
    key: "estado",
    title: "Estado da escola",
    verb: "diagnosticar",
    purpose: "Vê o que falta e porquê. Para resolver, o Assist trata no lugar, sem edição duplicada aqui.",
    actionLabel: "Ver estado da escola",
  },
  assist: {
    key: "assist",
    title: "Assist",
    verb: "resolver",
    purpose: "Resolve cada pendência aqui mesmo, sem sair do contexto.",
    actionLabel: "Resolver agora",
  },
};

/** The only three grounds on which a pendency may block the school. */
export type BlockingCriterion = "dados" | "seguranca" | "regras-academicas";

export const BLOCKING_CRITERION_LABELS: Record<BlockingCriterion, string> = {
  dados: "Protege os dados da escola",
  seguranca: "Protege a segurança e os acessos",
  "regras-academicas": "Regra académica obrigatória",
};

/**
 * Why each known mandatory finding blocks, in plain language. A mandatory
 * code absent here is NOT silently reclassified as advisory — the canonical
 * diagnosis keeps authority and the item is surfaced as
 * "bloqueante-por-confirmar" for backend/product to ground or reclassify.
 */
export const MANDATORY_BLOCKING_CRITERIA: Record<string, { criterion: BlockingCriterion; reason: string }> = {
  CONFIGURE_ANO_LETIVO: { criterion: "regras-academicas", reason: "Sem ano lectivo não há períodos, turmas nem prazos." },
  NO_ACTIVE_ANO_LETIVO: { criterion: "regras-academicas", reason: "Sem ano lectivo activo as actividades lectivas não arrancam." },
  ACADEMIC_YEAR_MISSING: { criterion: "regras-academicas", reason: "Sem ano lectivo não há períodos, turmas nem prazos." },
  ACADEMIC_PERIODS_INVALID: { criterion: "regras-academicas", reason: "Períodos inconsistentes comprometem prazos e lançamento de notas." },
  PERIODOS_INVALID: { criterion: "regras-academicas", reason: "Períodos inconsistentes comprometem prazos e lançamento de notas." },
  PERIODOS_OVERLAP: { criterion: "regras-academicas", reason: "Períodos sobrepostos comprometem prazos e lançamento de notas." },
  PESOS_NOT_100: { criterion: "regras-academicas", reason: "Pesos que não somam 100% tornam o cálculo das notas incorrecto." },
  ACADEMIC_MED_PROFILE_MISSING: { criterion: "regras-academicas", reason: "Sem perfil oficial os prazos académicos ficam por organizar." },
  ACADEMIC_COURSES_MISSING: { criterion: "regras-academicas", reason: "Sem cursos e classes não há turmas para organizar." },
  ACADEMIC_TURMAS_INVALID: { criterion: "regras-academicas", reason: "Turmas inconsistentes comprometem disciplinas e actividades lectivas." },
  NO_TURMAS: { criterion: "regras-academicas", reason: "Sem turmas não há aulas nem lançamento de notas." },
  TURMAS_MISSING_DISCIPLINAS: { criterion: "regras-academicas", reason: "Turmas sem disciplinas comprometem aulas e notas." },
  ACADEMIC_CURRICULUM_UNPUBLISHED: { criterion: "regras-academicas", reason: "Sem currículo publicado as turmas ficam sem disciplinas." },
  ACADEMIC_OFFER_CURRICULUM_MISSING: { criterion: "regras-academicas", reason: "Classes sem currículo ficam sem disciplinas nas turmas." },
  NO_CURRICULO_PUBLISHED: { criterion: "regras-academicas", reason: "Sem currículo publicado as turmas ficam sem disciplinas." },
  NO_CURRICULO_DRAFT: { criterion: "regras-academicas", reason: "Sem currículo configurado não há disciplinas para as turmas." },
  NO_AVALIACAO_MODEL: { criterion: "regras-academicas", reason: "Sem modelo de avaliação não é possível registar notas." },
  ACADEMIC_EVALUATION_MISSING: { criterion: "regras-academicas", reason: "Sem avaliação configurada não é possível lançar notas." },
  HORARIOS_SLOTS_MISSING: { criterion: "regras-academicas", reason: "Sem tempos de aula não há horários para as turmas." },
  HORARIOS_PUBLISH_MISSING: { criterion: "regras-academicas", reason: "Sem horários publicados professores e turmas ficam sem aulas organizadas." },
  TEAM_TEACHERS_MISSING: { criterion: "regras-academicas", reason: "Sem professores registados não há atribuições nem aulas." },
  TEAM_TEACHER_CONSISTENCY: { criterion: "dados", reason: "Atribuições inconsistentes comprometem horários e lançamento de notas." },
  TEAM_ADMIN_MISSING: { criterion: "seguranca", reason: "Sem responsável pela administração ninguém gere acessos da escola." },
  PORTAL_PROFESSOR_BLOCKED: { criterion: "seguranca", reason: "O acesso dos professores depende de cadastro e atribuições válidos." },
  PORTAL_ALUNO_DISABLED: { criterion: "seguranca", reason: "O portal dos alunos só abre com a activação verificada pela equipa KLASSE." },
  SCHOOL_STATUS_BLOCKED: { criterion: "seguranca", reason: "O estado da escola precisa de verificação da equipa KLASSE antes de operar." },
  FINANCE_CONFIG_MISSING: { criterion: "dados", reason: "Sem regras de cobrança os pagamentos ficam sem base definida." },
  FINANCE_PRICING_MISSING: { criterion: "dados", reason: "Sem propina ou vencimento definidos as cobranças ficam incompletas." },
  FINANCE_ZERO_PRICE_REVIEW: { criterion: "dados", reason: "Propina a zero por confirmar pode gerar cobranças erradas." },
  FINANCE_IBAN_MISSING: { criterion: "dados", reason: "Sem IBAN os dados de pagamento da escola ficam incompletos." },
  FINANCE_START_PENDING: { criterion: "dados", reason: "Sem início de cobranças definido as matrículas ficam por cobrar ou cobradas a mais." },
  ONBOARDING_NOT_FINISHED: { criterion: "dados", reason: "Configuração inicial incompleta deixa dados da escola por definir." },
};

export type FindingDisposition = "bloqueante" | "bloqueante-por-confirmar" | "sugestao" | "acompanhamento";

export type ClassifiedFinding = {
  item: SetupBlocker;
  disposition: FindingDisposition;
  criterion: BlockingCriterion | null;
  reason: string;
  blocksReadiness: boolean;
  canDefer: boolean;
};

/** Mandatory per the canonical diagnosis: blocks, with its ground named. */
export function classifyMandatoryFinding(item: SetupBlocker): ClassifiedFinding {
  const ground = item.code ? MANDATORY_BLOCKING_CRITERIA[item.code] : undefined;
  if (ground) {
    return { item, disposition: "bloqueante", criterion: ground.criterion, reason: ground.reason, blocksReadiness: true, canDefer: false };
  }
  return {
    item,
    disposition: "bloqueante-por-confirmar",
    criterion: null,
    reason: "Bloqueia por decisão do diagnóstico actual; o fundamento (dados, segurança ou regra académica) ainda está por registar.",
    blocksReadiness: true,
    canDefer: false,
  };
}

/** Advisory: never blocks readiness or journeys; can be deferred or ignored. */
export function classifyAdvisoryFinding(item: SetupBlocker): ClassifiedFinding {
  return {
    item,
    disposition: "sugestao",
    criterion: null,
    reason: "Sugestão opcional: não bloqueia a escola nem os percursos. Podes adiar.",
    blocksReadiness: false,
    canDefer: true,
  };
}

export function classifyAcademicFinding(item: SetupBlocker): ClassifiedFinding {
  return {
    item,
    disposition: "acompanhamento",
    criterion: null,
    reason: "Actividade do ano lectivo: não bloqueia a configuração da escola.",
    blocksReadiness: false,
    canDefer: true,
  };
}

export type LimitKind = "sugestao-editavel" | "restricao-legal" | "restricao-integridade";

export type LimitClassification = {
  id: string;
  label: string;
  kind: LimitKind;
  editable: boolean;
  reason: string;
  surface: string;
  owner: string;
};

/**
 * Bands and limits presented around Hub/Estado/Assist, classified once.
 * Editable suggestions are the school's choice; legal/integrity
 * restrictions are not editable and always carry a plain visible reason.
 * Surfaces living in other branches adopt this registry after integration
 * instead of duplicating it (zero new overlap).
 */
export const LIMIT_CLASSIFICATIONS: readonly LimitClassification[] = [
  {
    id: "capacidade-turma",
    label: "Capacidade proposta para turmas geradas",
    kind: "sugestao-editavel",
    editable: true,
    reason: "É uma proposta: a escola pode alterar a capacidade antes de gerar as turmas.",
    surface: "Turmas e configuração inicial",
    owner: "Adopção pós-integração #712 (capacidade visível no preview); até lá, David/backend",
  },
  {
    id: "dia-vencimento",
    label: "Dia de vencimento das propinas",
    kind: "sugestao-editavel",
    editable: true,
    reason: "O dia é escolha da escola, por classe ou curso; só tem de ser um dia válido do mês.",
    surface: "Taxas e propinas / Assist",
    owner: "Adopção pós-integração #708 (contrato de vencimento); David/backend",
  },
  {
    id: "multa-juros-descontos",
    label: "Multa, juros e descontos",
    kind: "sugestao-editavel",
    editable: true,
    reason: "São política da escola: valores propostos podem ser alterados, com preview de impacto antes de gravar.",
    surface: "Regras financeiras",
    owner: "Adopção pós-integração #712 (preview já entregue lá)",
  },
  {
    id: "propina-zero",
    label: "Propina a 0 Kz",
    kind: "sugestao-editavel",
    editable: true,
    reason: "Gratuitidade é decisão da escola; pede confirmação explícita para não gerar cobranças erradas.",
    surface: "Taxas e propinas / Assist",
    owner: "Resolvedor de preços existente",
  },
  {
    id: "pesos-periodos",
    label: "Pesos dos períodos somam 100%",
    kind: "restricao-integridade",
    editable: false,
    reason: "Cada peso pode ser ajustado, mas o total tem de somar 100% para o cálculo das notas ficar correcto.",
    surface: "Avaliação e notas / calendário",
    owner: "Validação existente; garantia no servidor é do backend (David)",
  },
  {
    id: "prazos-oficiais",
    label: "Prazos do calendário oficial",
    kind: "restricao-legal",
    editable: false,
    reason: "Prazos oficiais não são alteráveis pela escola; as datas próprias ajustam-se à volta deles.",
    surface: "Calendário académico",
    owner: "Perfil oficial existente; autoridade backend (David/ChatGPT)",
  },
  {
    id: "ano-em-consulta",
    label: "Ano lectivo em consulta",
    kind: "restricao-integridade",
    editable: false,
    reason: "Ano lectivo fechado fica em consulta para proteger os dados já registados.",
    surface: "Hub / Estado / Assist",
    owner: "Apresentação nesta PR; escrita continua guardada no servidor",
  },
  {
    id: "permissao-taxas",
    label: "Taxas opcionais por permissão",
    kind: "restricao-integridade",
    editable: false,
    reason: "Só quem tem permissão vê as taxas opcionais. Não é pendência da escola.",
    surface: "Hub / Estado",
    owner: "Autorização existente; adopção no Estado pós-integração #707",
  },
  {
    id: "alvo-toque",
    label: "Alvos de toque e foco",
    kind: "restricao-integridade",
    editable: false,
    reason: "Botões e ligações mantêm tamanho mínimo para uso em telemóvel e teclado.",
    surface: "Hub / Estado / Assist",
    owner: "Design System KLASSE",
  },
];

export function limitClassification(id: string): LimitClassification | null {
  return LIMIT_CLASSIFICATIONS.find((limit) => limit.id === id) ?? null;
}

/**
 * An editable suggestion is never a silent default: until the school picks
 * or explicitly accepts it, there is no chosen value. Picking a different
 * value is always allowed — a suggestion never blocks.
 */
export function resolveEditableSuggestion<T>(input: { suggested: T; chosen?: T }): {
  suggested: T;
  value: T | null;
  state: "por-escolher" | "escolhido";
  edited: boolean;
} {
  if (input.chosen === undefined) {
    return { suggested: input.suggested, value: null, state: "por-escolher", edited: false };
  }
  return {
    suggested: input.suggested,
    value: input.chosen,
    state: "escolhido",
    edited: input.chosen !== input.suggested,
  };
}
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
  /** Mandatory findings with their blocking ground (or lack of it) named. */
  blocking: ClassifiedFinding[];
  /** Advisory findings: deferrable, never block readiness or journeys. */
  suggestions: ClassifiedFinding[];
  /** Mandatory without a registered ground — backend/product to resolve. */
  unclassifiedMandatory: SetupBlocker[];
  /** Server says not operational but no mandatory finding explains it. */
  operationalConflict: boolean;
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
  const blocking = pending.map(classifyMandatoryFinding);
  const suggestions = advisory.map(classifyAdvisoryFinding);
  const unclassifiedMandatory = blocking
    .filter((finding) => finding.disposition === "bloqueante-por-confirmar")
    .map((finding) => finding.item);
  // Advisory never blocks: readiness depends only on mandatory findings,
  // verification and the server's operational verdict. If the server says
  // "not operational" with zero mandatory findings, we do not invent a
  // reason nor claim ready — the conflict is registered for the backend.
  const operationalConflict = verified && pending.length === 0 && !isSchoolOperational(input.readiness);
  const groups: PendencyGroup[] = [
    { key: "obrigatorio", label: "O que falta configurar", detail: "Só bloqueia quando continuar compromete dados, segurança ou regras académicas obrigatórias.", items: pending, count: pending.length },
    { key: "sugestao", label: "Sugestões do Assist", detail: "Opcional: não bloqueia a escola nem os percursos. Podes adiar.", items: advisory, count: advisory.length + feeSuggestions },
    { key: "acompanhamento", label: "Acompanhamento académico", detail: "Actividades do ano lectivo; não bloqueia a configuração.", items: academic, count: academic.length },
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
    blocking,
    suggestions,
    unclassifiedMandatory,
    operationalConflict,
    counts: Object.fromEntries(groups.map((g) => [g.key, g.count])) as Record<PendencyGroupKey, number>,
    areas: operationalAreaStates(input.readiness),
    steps: setupStepSummary(input.badges),
  };
}

const KIND_MODULE: Record<ResolutionKind, string> = {
  "grades-launch": "avaliacao",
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
    if (disposition.path.startsWith("/financeiro/tabelas-mensalidade")) return "mensalidades";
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
  const diagnosed = new Set(["sistema", "calendario", "avaliacao", "turmas", "estrutura", "horarios", "mensalidades", "identidade"]);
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
      // Advisory-only module is never "pendente": suggestions do not block.
      states[mod.id] = { moduleId: mod.id, status: "sugestao", label: `${counts.advisory} ${counts.advisory === 1 ? "sugestão opcional" : "sugestões opcionais"}`, ...counts };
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
