import { schoolStatusFindings, setupBlockerOwner, type SetupBlocker, type FeeConfigurationReview, type OperationalFeeConfiguration } from "./setupStateContract";
import { deriveOperationalAssistContext } from "./assistant/derive-widget-context";
import type { SetupStateResponse } from "./setupStateClient";
export type ResolutionKind = "prices" | "financial-start" | "teachers" | "timetables" | "banking" | "evaluation" | "assessment-realization" | "council-minutes" | "calendar" | "curriculum" | "academic";
export function contextualResolution(code?: string): ResolutionKind | null {
  switch (code) {
    case "HORARIOS_SLOTS_MISSING":
    case "HORARIOS_PUBLISH_MISSING": return "timetables";
    case "TEAM_TEACHERS_MISSING":
    case "TEAM_TEACHER_CONSISTENCY":
    case "TEACHER_ASSIGNMENTS_MISSING":
    case "TEACHER_ASSIGNMENT_MIRROR_PENDING":
    case "TEACHER_ASSIGNMENT_INCONSISTENCY": return "teachers";
    case "FINANCE_START_PENDING": return "financial-start";
    case "FINANCE_ZERO_PRICE_REVIEW":
    case "FINANCE_PRICING_MISSING": return "prices";
    case "FINANCE_IBAN_MISSING": return "banking";
    case "ASSESSMENT_REALIZATION_PENDING": return "assessment-realization";
    case "NO_AVALIACAO_MODEL":
    case "ACADEMIC_EVALUATION_MISSING": return "evaluation";
    case "CONFIGURE_ANO_LETIVO":
    case "NO_ACTIVE_ANO_LETIVO":
    case "PERIODOS_INVALID":
    case "PERIODOS_OVERLAP":
    case "PESOS_NOT_100":
    case "ACADEMIC_YEAR_MISSING":
    case "ACADEMIC_MED_PROFILE_MISSING":
    case "ACADEMIC_PERIODS_INVALID": return "calendar";
    case "NO_CURRICULO_DRAFT":
    case "NO_CURRICULO_PUBLISHED":
    case "ACADEMIC_OFFER_CURRICULUM_MISSING":
    case "ACADEMIC_CURRICULUM_UNPUBLISHED": return "curriculum";
    case "NO_TURMAS":
    case "TURMAS_MISSING_DISCIPLINAS":
    case "ACADEMIC_TURMAS_INVALID":
    case "ONBOARDING_NOT_FINISHED": return "academic";
    default: return null;
  }
}
/**
 * Presentation is policy, not write authority. Keep it beside the existing
 * code-to-resolver mapping. Domain forms and server guards own validation,
 * concurrency, permissions and any operation-specific confirmation.
 */
export type ResolutionPresentation = "inline" | "popover" | "modal" | "workspace";
export type ResolutionRisk = "low" | "medium" | "high";
export type ResolutionPolicy = {
  presentation: ResolutionPresentation;
  risk: ResolutionRisk;
  confirmation: "explicit-submit" | "domain";
  actionLabel: string;
};

const DOMAIN_PRESENTATION = {
  prices: {presentation:"modal",risk:"high",confirmation:"domain",actionLabel:"Configurar preços"},
  "financial-start": {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Configurar início financeiro"},
  teachers: {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Gerir professores"},
  timetables: {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Gerir horários"},
  banking: {presentation:"modal",risk:"high",confirmation:"domain",actionLabel:"Configurar dados bancários"},
  evaluation: {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Configurar avaliação"},
  "assessment-realization": {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Consultar avaliações"},
  "council-minutes": {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Abrir actas"},
  calendar: {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Configurar calendário"},
  curriculum: {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Configurar currículo"},
  academic: {presentation:"workspace",risk:"high",confirmation:"domain",actionLabel:"Continuar configuração"},
} as const satisfies Record<ResolutionKind, ResolutionPolicy>;

export function contextualResolutionPolicy(code?: string) {
  const kind = contextualResolution(code);
  return kind ? {kind, ...DOMAIN_PRESENTATION[kind]} : null;
}

/** Explicit dispositions for findings that do not need another mutation form.
 * This is the existing presentation registry, not a task store or an ACL. */
export function setupFindingDisposition(code?: string) {
  switch(code) {
    case "SCHOOL_STATUS_BLOCKED":
    case "PORTAL_ALUNO_DISABLED": return {mode:"information",owner:"klasse",label:"Responsabilidade da equipa KLASSE"} as const;
    case "ACADEMIC_COURSES_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/configuracoes/estrutura",label:"Gerir oferta formativa"} as const;
    case "FINANCE_CONFIG_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/configuracoes/financeiro",label:"Configurar regras de cobrança"} as const;
    case "TEAM_ADMIN_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/funcionarios",label:"Gerir funcionários"} as const;
    case "PORTAL_PROFESSOR_BLOCKED": return {mode:"dependency",owner:"escola",path:"/admin/professores",label:"Gerir professores"} as const;
    case "STUDENTS_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/migracao",label:"Importar alunos"} as const;
    case "ACADEMIC_ROOMS_REVIEW": return {mode:"workspace",owner:"escola",path:"/admin/turmas",label:"Conferir turmas e salas"} as const;
    default: {
      const policy=contextualResolutionPolicy(code);
      return policy ? {mode:"contextual",owner:"escola",policy} as const : {mode:"information",owner:"unverified",label:"Pendência por verificar"} as const;
    }
  }
}

/** Only routes already owned by the domain. Never send a missing-year finding
 * to a resolver which requires a year or open the onboarding wizard after setup. */
export function setupFindingFallback(code: string | undefined, state: SetupStateResponse["data"]) {
  if (!state || (state.ano_letivo_id && state.ano_letivo_ativo !== true)) return null;
  if ((code==="ACADEMIC_YEAR_MISSING" || code==="NO_ACTIVE_ANO_LETIVO" || code==="CONFIGURE_ANO_LETIVO") && state.ano_letivo_id==null) {
    return state.onboarding_finalizado
      ? {path:"/admin/operacoes-academicas",label:"Gerir ano lectivo"}
      : {path:"/admin/configuracoes?setup=wizard",label:"Configurar ano lectivo"};
  }
  if(state.onboarding_finalizado && ["NO_TURMAS","TURMAS_MISSING_DISCIPLINAS","ACADEMIC_TURMAS_INVALID"].includes(code??"")) return {path:"/admin/turmas",label:"Gerir turmas"};
  return null;
}

export type FeeResolutionPolicy = ResolutionPolicy & (
  | {presentation:"popover"; renderer:"service-price"; expectedValue:number|null}
  | {presentation:"workspace"; renderer:"existing-workspace"}
);

/** Amounts by course/class are ambiguous until the existing editor chooses the rule.
 * Only an existing, active, school-wide catalogue entry can use the inline form.
 * No new classifier of readiness; use the facts already returned by PostgreSQL.
 */
export function feeResolutionPolicy(review: FeeConfigurationReview, facts: OperationalFeeConfiguration | null, canInline: boolean): FeeResolutionPolicy {
  const service = facts?.servico_rematricula;
  if (review.code==="rematricula-catalogo" && canInline && service && (service.valor_base===null || service.valor_base===0)) {
    return {presentation:"popover",renderer:"service-price",expectedValue:service.valor_base,risk:"medium",confirmation:"explicit-submit",actionLabel:"Insira o valor"};
  }
  return {presentation:"workspace",renderer:"existing-workspace",risk:"high",confirmation:"domain",actionLabel:review.actionLabel};
}

export function academicResolutionStep(code?: string): number {
  switch (code) {
    case "NO_CURRICULO_DRAFT":
    case "NO_CURRICULO_PUBLISHED":
    case "ACADEMIC_OFFER_CURRICULUM_MISSING":
    case "ACADEMIC_CURRICULUM_UNPUBLISHED": return 3;
    case "NO_TURMAS":
    case "TURMAS_MISSING_DISCIPLINAS":
    case "ACADEMIC_TURMAS_INVALID": return 5;
    default: return 1;
  }
}

/** Mirrors readiness: missing/invalid price or due day takes precedence over zero review. */
export function priceResolutionReason(price?: {
  valor_mensalidade: number | null;
  dia_vencimento: number | null;
  propina_zero_confirmada?: boolean;
}): "preco" | "gratuidade" | null {
  if (!price || price.valor_mensalidade === null || !Number.isFinite(price.valor_mensalidade) ||
      price.valor_mensalidade < 0 || !Number.isInteger(price.dia_vencimento) ||
      Number(price.dia_vencimento) < 1 || Number(price.dia_vencimento) > 31) return "preco";
  if (price.valor_mensalidade === 0 && price.propina_zero_confirmada !== true) return "gratuidade";
  return null;
}

export function contextualExpectedCount(state: SetupStateResponse["data"], code?: string) {
  const metrics = state?.operational_readiness?.metrics;
  return code === "FINANCE_START_PENDING" ? metrics?.matriculas_inicio_financeiro_pendente :
    code === "FINANCE_ZERO_PRICE_REVIEW" ? metrics?.ofertas_preco_zero_revisao : metrics?.ofertas_sem_preco;
}

export function contextualSnapshotIsActive(state: SetupStateResponse["data"]): boolean {
  const readiness = state?.operational_readiness;
  return !!state?.escola_id && !state.operational_readiness_unavailable && state.ano_letivo_ativo === true && !!state.ano_letivo_id &&
    readiness?.ok === true && readiness.ano_letivo === state.ano_letivo &&
    readiness.resolution?.session_id === state.ano_letivo_id && readiness.resolution.active === true;
}

/** Global entry points can request a code, never supply their own school, snapshot or privileges. */
export function authorizedContextualTarget(state: SetupStateResponse["data"], codes: readonly string[]) {
  if (!contextualSnapshotIsActive(state) || !state?.escola_id || !state.operational_readiness?.resolution) return null;
  const readiness = state.operational_readiness;
  const {pending, advisory, academic} = schoolStatusFindings(state.badges, state.blockers, readiness);
  const findings: SetupBlocker[] = [...pending, ...advisory, ...academic];
  for (const code of codes) {
    const blocker = findings.find(b=>b.code===code);
    const policy = contextualResolutionPolicy(code);
    if (!blocker || setupBlockerOwner(blocker)!=="escola" || !policy || (policy.kind==="academic" && state.onboarding_finalizado)) continue;
    const count=contextualExpectedCount(state,code);
    if ((policy.kind==="prices" || policy.kind==="financial-start") && (typeof count!=="number" || !Number.isSafeInteger(count) || count<=0)) continue;
    return {kind:policy.kind, policy, code, title: blocker.title ?? "Resolver pendência", detail: blocker.detail, escolaId: state.escola_id, year: state.ano_letivo, snapshot: readiness.resolution, expectedCount: contextualExpectedCount(state,code)};
  }
  return null;
}

/** Presentation of actual readiness findings, never an independent diagnosis. */
export function contextualFindingPresent(state: SetupStateResponse["data"], codes:readonly string[]):boolean {
  const f=schoolStatusFindings(state?.badges,state?.blockers,state?.operational_readiness);
  return [...f.pending,...f.advisory,...f.academic].some(b=>!!b.code&&codes.includes(b.code));
}

/** Opt-in queue: only mandatory findings actually emitted by the canonical reader,
 * already mapped to a supported resolver. Keep server ordering; no new task store. */
export function contextualQueueCodes(state: SetupStateResponse["data"]): string[] {
  if(!contextualSnapshotIsActive(state)||!Array.isArray(state?.operational_readiness?.blockers))return [];
  const canonical=new Set(state.operational_readiness.blockers.map(b=>b.code));
  const {pending}=schoolStatusFindings(state.badges,state.blockers,state.operational_readiness);
  return [...new Set(pending.flatMap(f=>f.code&&canonical.has(f.code)&&authorizedContextualTarget(state,[f.code])?[f.code]:[]))];
}

export function ambientResolutionCandidate(state: SetupStateResponse["data"], pathname: string, isEligible: (code: string) => boolean = () => true) {
  const context = deriveOperationalAssistContext(pathname);
  if (!context || !contextualSnapshotIsActive(state) || state?.operational_readiness_unavailable) return null;
  const readiness = state?.operational_readiness;
  const codes = new Set(readiness?.blockers?.map(b=>b.code));
  const {pending} = schoolStatusFindings(state?.badges,state?.blockers,readiness);
  const allowed: readonly ResolutionKind[] = context==="teachers"?["teachers"]:context==="classes"?["curriculum"]:["evaluation","calendar"];
  for(const finding of pending) {
    if(!finding.code || !codes.has(finding.code) || !isEligible(finding.code))continue;
    const target=authorizedContextualTarget(state,[finding.code]);
    if(!target || !allowed.includes(target.kind))continue;
    if(target.kind==="teachers" && !target.snapshot?.teachers)continue;
    if(target.kind==="curriculum" && !target.snapshot?.curricula?.length)continue;
    if(target.kind==="calendar" && !target.snapshot?.calendar)continue;
    if(!finding.title || !finding.detail)continue;
    return {code:target.code,title:finding.title,detail:finding.detail,actionLabel:target.policy.actionLabel};
  }
  return null;
}

/** Who a pending finding can be handed to, by resolver kind. The server
 * re-derives this from the code; the client never chooses recipients. */
export type AssistAssignmentTarget = "financeiro" | "secretaria" | "direcao";
export function assistAssignmentTarget(code?: string): AssistAssignmentTarget | null {
  const kind = contextualResolution(code);
  if (!kind) return null;
  if (kind === "prices" || kind === "financial-start" || kind === "banking") return "financeiro";
  if (kind === "teachers" || kind === "academic" || kind === "council-minutes") return "secretaria";
  return "direcao";
}
export const ASSIST_ASSIGNMENT_LABELS: Record<AssistAssignmentTarget, string> = {
  financeiro: "Financeiro", secretaria: "Secretaria", direcao: "Direção",
};
