import { schoolStatusFindings, setupBlockerOwner, type SetupBlocker, type FeeConfigurationReview, type OperationalFeeConfiguration } from "./setupStateContract";
import { deriveOperationalAssistContext, type OperationalAssistContext } from "./assistant/derive-widget-context";
import type { SetupStateResponse } from "./setupStateClient";
import { orderQueueCodes } from "./notificacoes/director-queue";
export type ResolutionKind = "grades-launch" | "prices" | "financial-start" | "teachers" | "timetables" | "banking" | "evaluation" | "assessment-realization" | "council-minutes" | "calendar" | "curriculum" | "academic";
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
    case "GRADES_LAUNCH_PENDING": return "grades-launch";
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
    case "ACADEMIC_PERIODS_INVALID":
    // Issues de perfil oficial (SetupMedProfile.issue em
    // resolution.official_profiles, setupStateContract): cursos/classes por
    // conciliar com o calendário oficial. Não são pendências de preço; o
    // resolvedor de calendário é quem consome official_profiles/prazos.
    // Como código de pendência só abre se o servidor o emitir como finding
    // real (authorizedContextualTarget exige-o); caso contrário degrada
    // honestamente para indisponível, sem formulário errado.
    case "OFFERING_MISSING":
    case "OFFERING_AMBIGUOUS":
    case "OFFICIAL_PROFILE_MISSING_OR_INVALID": return "calendar";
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
 * Lista canónica dos códigos de pendência conhecidos no cliente: todos os que
 * contextualResolution mapeia, os com disposição explícita em
 * setupFindingDisposition e as issues de perfil oficial do snapshot.
 * Não inventar códigos de domínio aqui — um código novo do servidor entra
 * nesta lista com a sua disposição, ou degrada honestamente para
 * owner:"unverified" (nunca um formulário adivinhado). A cobertura total
 * código→disposição é testada em tests/unit/assist-s7-distribution.spec.ts.
 */
export const KNOWN_SETUP_FINDING_CODES = [
  // Resolvedor contextual (contextualResolution).
  "HORARIOS_SLOTS_MISSING", "HORARIOS_PUBLISH_MISSING",
  "TEAM_TEACHERS_MISSING", "TEAM_TEACHER_CONSISTENCY", "TEACHER_ASSIGNMENTS_MISSING",
  "TEACHER_ASSIGNMENT_MIRROR_PENDING", "TEACHER_ASSIGNMENT_INCONSISTENCY",
  "FINANCE_START_PENDING", "FINANCE_ZERO_PRICE_REVIEW", "FINANCE_PRICING_MISSING",
  "FINANCE_IBAN_MISSING", "ASSESSMENT_REALIZATION_PENDING", "GRADES_LAUNCH_PENDING",
  "NO_AVALIACAO_MODEL", "ACADEMIC_EVALUATION_MISSING",
  "CONFIGURE_ANO_LETIVO", "NO_ACTIVE_ANO_LETIVO", "PERIODOS_INVALID", "PERIODOS_OVERLAP",
  "PESOS_NOT_100", "ACADEMIC_YEAR_MISSING", "ACADEMIC_MED_PROFILE_MISSING", "ACADEMIC_PERIODS_INVALID",
  "OFFERING_MISSING", "OFFERING_AMBIGUOUS", "OFFICIAL_PROFILE_MISSING_OR_INVALID",
  "NO_CURRICULO_DRAFT", "NO_CURRICULO_PUBLISHED", "ACADEMIC_OFFER_CURRICULUM_MISSING",
  "ACADEMIC_CURRICULUM_UNPUBLISHED",
  "NO_TURMAS", "TURMAS_MISSING_DISCIPLINAS", "ACADEMIC_TURMAS_INVALID", "ONBOARDING_NOT_FINISHED",
  // Disposição explícita sem formulário de mutação (setupFindingDisposition).
  "SCHOOL_STATUS_BLOCKED", "PORTAL_ALUNO_DISABLED",
  "ACADEMIC_COURSES_MISSING", "FINANCE_CONFIG_MISSING", "TEAM_ADMIN_MISSING",
  "PORTAL_PROFESSOR_BLOCKED", "STUDENTS_MISSING", "ACADEMIC_ROOMS_REVIEW",
  "PAUTA_TRIMESTRAL_DISPONIVEL",
] as const;
export type KnownSetupFindingCode = (typeof KNOWN_SETUP_FINDING_CODES)[number];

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
  "grades-launch": {presentation:"workspace",risk:"low",confirmation:"domain",actionLabel:"Ver quem falta"},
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
    case "ACADEMIC_COURSES_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/configuracoes/estrutura",label:"Gerir cursos e classes"} as const;
    case "FINANCE_CONFIG_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/configuracoes/financeiro",label:"Configurar regras de cobrança"} as const;
    case "TEAM_ADMIN_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/funcionarios",label:"Gerir funcionários"} as const;
    case "PORTAL_PROFESSOR_BLOCKED": return {mode:"dependency",owner:"escola",path:"/admin/professores",label:"Gerir professores"} as const;
    case "STUDENTS_MISSING": return {mode:"workspace",owner:"escola",path:"/admin/migracao",label:"Importar alunos"} as const;
    case "ACADEMIC_ROOMS_REVIEW": return {mode:"workspace",owner:"escola",path:"/admin/turmas",label:"Conferir turmas e salas"} as const;
    // Advisory de pauta concluída: workspace de documentos existente (mesma
    // rota do fix_cta do finding), nunca «Pendência por verificar».
    case "PAUTA_TRIMESTRAL_DISPONIVEL": return {mode:"workspace",owner:"escola",path:"/operacoes/documentos-oficiais",label:"Consultar documentos"} as const;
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
 * already mapped to a supported resolver. Ordered by deadline x impact
 * (director-queue); ties keep server ordering. No new task store. */
export function contextualQueueCodes(state: SetupStateResponse["data"], todayLuanda?: string): string[] {
  if(!contextualSnapshotIsActive(state)||!Array.isArray(state?.operational_readiness?.blockers))return [];
  const canonical=new Set(state.operational_readiness.blockers.map(b=>b.code));
  const {pending}=schoolStatusFindings(state.badges,state.blockers,state.operational_readiness);
  const eligible=pending.filter(f=>f.code&&canonical.has(f.code)&&authorizedContextualTarget(state,[f.code]));
  const today=todayLuanda??new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda"}).format(new Date());
  return [...new Set(orderQueueCodes(eligible,state.operational_readiness.resolution?.grade_launch,today).map(f=>f.code as string))];
}

/**
 * Kinds que cada superfície pode sugerir em ambiente. Distribuição apenas:
 * o snapshot autorizado e o servidor continuam a decidir; um kind fora da
 * superfície nunca é sugerido aqui, mesmo que a pendência exista.
 * - dashboard é a única superfície transversal, e mesmo assim sem
 *   assessment-realization/council-minutes (acompanhamento, não pendência
 *   obrigatória — a realização de avaliações é advisory em setupStateContract);
 * - secretaria não recebe kinds financeiros; financeiro não recebe kinds
 *   académicos/docentes.
 */
export const AMBIENT_RESOLUTION_KINDS: Record<OperationalAssistContext, readonly ResolutionKind[]> = {
  teachers: ["teachers"],
  classes: ["curriculum", "academic"],
  academic: ["evaluation", "calendar", "curriculum"],
  finance: ["prices", "financial-start", "banking"],
  secretaria: ["teachers", "academic"],
  timetables: ["timetables"],
  evaluation: ["evaluation", "assessment-realization", "grades-launch"],
  direccao: ["grades-launch", "teachers", "timetables", "evaluation", "assessment-realization", "calendar", "curriculum", "academic"],
  dashboard: ["grades-launch", "prices", "financial-start", "teachers", "timetables", "banking", "evaluation", "calendar", "curriculum", "academic"],
};

export function ambientResolutionCandidate(state: SetupStateResponse["data"], pathname: string, isEligible: (code: string) => boolean = () => true) {
  const context = deriveOperationalAssistContext(pathname);
  if (!context || !contextualSnapshotIsActive(state) || state?.operational_readiness_unavailable) return null;
  // Preservação de contexto: nunca sugerir pendências de outra escola nesta
  // rota. O segmento da rota pode ser slug (o fetch resolve o alias e
  // valida o canónico); só um segmento UUID divergente do escola_id do
  // snapshot é prova de desencontro — mesma regra de fetchSetupState.
  const schoolSegment = /^\/escola\/([^/]+)(?:\/|$)/.exec(pathname)?.[1];
  if (schoolSegment && /^[0-9a-f-]{36}$/i.test(schoolSegment) &&
      state?.escola_id?.toLowerCase() !== schoolSegment.toLowerCase()) return null;
  const readiness = state?.operational_readiness;
  const codes = new Set(readiness?.blockers?.map(b=>b.code));
  const {pending} = schoolStatusFindings(state?.badges,state?.blockers,readiness);
  const allowed = AMBIENT_RESOLUTION_KINDS[context];
  for(const finding of pending) {
    if(!finding.code || !codes.has(finding.code) || !isEligible(finding.code))continue;
    const target=authorizedContextualTarget(state,[finding.code]);
    if(!target || !allowed.includes(target.kind))continue;
    // Guardas de snapshot existentes por kind: sem os dados do resolvedor
    // no snapshot autorizado, não sugerir. Kinds sem guarda aqui
    // (prices/financial-start já exigem contagem positiva em
    // authorizedContextualTarget) não ganham guardas inventadas que
    // pudessem suprimir pendências reais se o servidor omitir o campo.
    if(target.kind==="teachers" && !target.snapshot?.teachers)continue;
    if(target.kind==="curriculum" && !target.snapshot?.curricula?.length)continue;
    if(target.kind==="calendar" && !target.snapshot?.calendar)continue;
    if(target.kind==="grades-launch" && !target.snapshot?.grade_launch)continue;
    if(!finding.title || !finding.detail)continue;
    return {code:target.code,title:finding.title,detail:finding.detail,actionLabel:target.policy.actionLabel};
  }
  return null;
}

/** Who a pending finding can be handed to, by resolver kind. The server
 * re-derives this from the code; the client never chooses recipients. */
export type AssistAssignmentTarget = "financeiro" | "secretaria" | "direcao";
export function assistAssignmentTarget(code?: string): AssistAssignmentTarget | null {
  // Presentation matches the narrow canonical assignment writer, not every
  // local alias or resolver. SQL independently revalidates actual findings.
  switch(code){
    case "FINANCE_PRICING_MISSING": case "FINANCE_ZERO_PRICE_REVIEW":
    case "FINANCE_START_PENDING": case "FINANCE_IBAN_MISSING": return "financeiro";
    case "TEAM_TEACHERS_MISSING": case "TEAM_TEACHER_CONSISTENCY":
    case "TEACHER_ASSIGNMENTS_MISSING": case "TEACHER_ASSIGNMENT_MIRROR_PENDING":
    case "TEACHER_ASSIGNMENT_INCONSISTENCY": case "ACADEMIC_TURMAS_INVALID":
    case "ONBOARDING_NOT_FINISHED": return "secretaria";
    case "HORARIOS_SLOTS_MISSING": case "HORARIOS_PUBLISH_MISSING":
    case "ACADEMIC_EVALUATION_MISSING": case "ACADEMIC_CURRICULUM_UNPUBLISHED":
    case "ACADEMIC_OFFER_CURRICULUM_MISSING": case "ACADEMIC_PERIODS_INVALID":
    case "ACADEMIC_MED_PROFILE_MISSING": case "ASSESSMENT_REALIZATION_PENDING": return "direcao";
    default:return null;
  }
}
export const ASSIST_ASSIGNMENT_LABELS: Record<AssistAssignmentTarget, string> = {
  financeiro: "Financeiro", secretaria: "Secretaria", direcao: "Direção",
};
