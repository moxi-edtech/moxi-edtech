export type SetupBadges = {
  ano_letivo_ok?: boolean;
  periodos_ok?: boolean;
  avaliacao_ok?: boolean;
  curriculo_draft_ok?: boolean;
  curriculo_published_ok?: boolean;
  turmas_ok?: boolean;
};

/** Editing snapshot from the same authorized readiness query. No client-side diagnosis. */
export type SetupPriceRule = {
  id: string;
  curso_id: string | null;
  classe_id: string | null;
  valor_mensalidade: number | null;
  valor_matricula: number | null;
  valor_confirmacao: number | null;
  dia_vencimento: number | null;
  multa_atraso_percentual: number | null;
  propina_zero_confirmada: boolean;
  updated_at: string | null;
};
export type SetupPriceTarget = {
  curso_id: string | null;
  classe_id: string | null;
  curso_nome: string | null;
  classe_nome: string | null;
  reason: "preco" | "gratuidade";
  missing_amount: boolean;
  missing_due: boolean;
  rule: SetupPriceRule | null;
};
/** Presentation only: never count course/class pairs as distinct classes. */
type ClassCourseScope = Pick<SetupPriceTarget, "curso_id" | "classe_id" | "curso_nome" | "classe_nome">;
export function classCourseLabel(target: ClassCourseScope): string {
  const name = target.classe_nome?.trim();
  const course = target.curso_nome?.trim();
  return name ? [name, course].filter(Boolean).join(" · ") : course || "Classe por identificar";
}
export function pendingClassScope(targets: readonly ClassCourseScope[], expectedCount: number): string | null {
  if (!Number.isSafeInteger(expectedCount) || expectedCount <= 0 || targets.length !== expectedCount ||
      targets.some(t => !t.classe_id || !t.classe_nome?.trim())) return null;
  const courseIds = new Set(targets.map(t => t.curso_id));
  const classIds = new Set(targets.map(t => t.classe_id));
  if (targets.length === 1) return classCourseLabel(targets[0]);
  if (courseIds.size === 1 && classIds.size === targets.length) return `${classIds.size} classes`;
  return courseIds.size > 1 ? "classes de diferentes cursos" : null;
}

export type SetupCurriculumTarget = {
  curso_id: string | null; classe_id: string | null; curso_nome: string | null; classe_nome: string | null;
  turmas_count: number; draft_version: number | null;
};
export type SetupCalendarPeriod = {
  id: string; ano_letivo_id: string; tipo: string; numero: number; data_inicio: string; data_fim: string;
  peso: number | null; trava_notas_em: string | null; prazo_efectivo_em?:string|null; offering_id: string | null;
  scope_weight: number; invalid_lock: boolean; overlap: boolean;
  updated_at: string | null; offering_name?: string | null; scope_invalid: boolean;
};
export type SetupCalendarSnapshot = {
  data_inicio: string; data_fim: string; periods: SetupCalendarPeriod[]; official_structure_invalid?: boolean;
};
export type SetupMedActivity = {
  id: string; tipo: string; nome: string; numero: number|null;
  data_inicio: string; data_fim: string; grade_codes?: string[];
  education_subsystems?: string[]; education_levels?: string[]; cycles?: string[];
  course_types?: string[]; applies_to_all_offerings?: boolean;
};
export type SetupMedProfile = {
  curso_id:string; curso_nome:string|null; offering_id:string|null;
  subsistema:string|null; profile_id:string|null; profile_name:string|null;
  source_version:string|null; source_reference:string|null; source_url:string|null;
  issue:"OFFERING_MISSING"|"OFFERING_AMBIGUOUS"|"OFFICIAL_PROFILE_MISSING_OR_INVALID"|null;
  activities:SetupMedActivity[];
  grade_deadlines?:{period_id:string;numero:number;data_inicio:string;data_fim:string;trava_notas_em:string|null;prazo_efectivo_em:string|null;source_item_id:string;source_version:string;authority:"shared_term"}[];
};
export type SetupFinancialStartTarget = {
  curso_id:string|null; classe_id:string|null; curso_nome:string|null; classe_nome:string|null;
  pending_count:number; tabela_id:string|null; valor_mensalidade:number|null;
  reason:"scope_missing"|"price_review"|"inherited_price"|null;
};
export type SetupTeacherSnapshot = {
  registered:number;
  checks:{key:string;count:number}[];
  classes:{id:string;nome:string|null;missing:number;conflicts:number;mirrors?:number}[];
};
export type SetupResolutionSnapshot = {
  session_id: string | null;
  active: boolean;
  prices: SetupPriceTarget[];
  curricula?: SetupCurriculumTarget[];
  calendar?: SetupCalendarSnapshot | null;
  official_profiles?: SetupMedProfile[];
  financial_start?: SetupFinancialStartTarget[];
  teachers?:SetupTeacherSnapshot;
  timetables?:{id:string;nome:string|null;turno:string|null;disciplinas:number;status:"sem_horario"|"rascunho"|"publicado"|"publicacao_por_rever";slots_ok:boolean}[];
  academic_followups?:SetupBlocker[];
  assessment_realization_pending?:number;
  grade_launch?: SetupGradeLaunchSnapshot | null;
};
/** Contagens do leitor canónico de lançamento (school_grade_progress_v1).
 * Sem nomes: nomes só dentro do resolvedor autorizado. */
export type SetupGradeLaunchSnapshot = {
  periodo_id: string; trimestre: number; ano: number;
  prazo_efectivo_em: string | null;
  total: number; concluidas: number; por_concluir: number; notas_pendentes: number;
  sem_alunos: number; indisponivel: number;
  professores_terminaram: number | null; professores_faltam: number | null;
  sem_professor: number | null;
};

export type OperationalReadiness = {
  resolution?: SetupResolutionSnapshot;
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
    advisory?: boolean;
  }>;
};

export type SetupStepKey =
  | "ano_letivo_ok"
  | "periodos_ok"
  | "avaliacao_ok"
  | "curriculo_published_ok"
  | "turmas_ok";

export const SETUP_STEPS: ReadonlyArray<{ key: SetupStepKey; label: string }> = [
  { key: "ano_letivo_ok", label: "Ano lectivo" },
  { key: "periodos_ok", label: "Calendário" },
  { key: "avaliacao_ok", label: "Modelo de avaliação" },
  { key: "curriculo_published_ok", label: "Currículos publicados" },
  { key: "turmas_ok", label: "Turmas" },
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
  p0: 0,
  high: 1,
  p1: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export function setupBlockerSeverityLabel(severity?: string): string | null {
  switch ((severity ?? "").toLowerCase()) {
    case "p0":
    case "critical":
      return "Crítica";
    case "p1":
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

/** Legacy deployments may still send the activity as an advisory blocker. */
export function isAcademicFollowup(blocker:SetupBlocker):boolean{
  return blocker.code==="ASSESSMENT_REALIZATION_PENDING";
}

/** Advisory findings do not make a school unready; all unknown findings remain pending. */
export function isSetupAdvisory(blocker: SetupBlocker): boolean {
  return blocker.advisory === true || isAcademicFollowup(blocker) || blocker.code === "ACADEMIC_ROOMS_REVIEW" || blocker.code === "STUDENTS_MISSING" || blocker.code === "TEACHER_ASSIGNMENTS_MISSING" || blocker.code === "TEACHER_ASSIGNMENT_INCONSISTENCY" || blocker.code === "TEACHER_ASSIGNMENT_MIRROR_PENDING";
}

const SCHOOL_LANGUAGE: Record<string, { title: string; detail?: string }> = {
  STUDENTS_MISSING: { title: "Alunos por matricular", detail: "Ainda não há alunos registados. Pode registá-los ou importá-los para começar as matrículas." },
  PORTAL_ALUNO_DISABLED: { title: "Portal dos alunos desactivado", detail: "O portal dos alunos ainda não está disponível. A equipa KLASSE pode verificar a activação." },
  TEAM_ADMIN_MISSING: { title: "Administrador por associar", detail: "Ainda falta associar um responsável pela administração da escola." },
  TEAM_TEACHER_CONSISTENCY: { title: "Atribuições dos professores por rever", detail: "Reparei que algumas atribuições docentes precisam de confirmação. Isso pode afectar os horários e o lançamento de notas." },
  ACADEMIC_MED_PROFILE_MISSING: {title:"Perfis oficiais por conciliar", detail: "Há cursos ou classes que precisam de associação ao calendário oficial para organizar os prazos académicos."},
  ACADEMIC_PERIODS_INVALID: { title: "Calendário por rever", detail: "Algumas datas ou regras do calendário precisam de ajuste para organizar os períodos e o lançamento de notas." },
  ACADEMIC_COURSES_MISSING: { title: "Cursos e classes por configurar", detail: "Ainda falta configurar os cursos e as classes para organizar as turmas." },
  ACADEMIC_TURMAS_INVALID: { title: "Turmas por regularizar", detail: "Algumas turmas precisam de ajustes nas disciplinas ou na configuração antes de prosseguir com as actividades lectivas." },
  FINANCE_CONFIG_MISSING: { title: "Regras de cobrança por configurar", detail: "Faltam regras de cobrança que ajudam a organizar os pagamentos da escola." },
  FINANCE_IBAN_MISSING: { title: "Dados bancários em falta", detail: "Ainda falta indicar o IBAN da escola para disponibilizar os dados de pagamento." },
  TEAM_TEACHERS_MISSING: { title: "Professores por registar", detail: "Reparei que ainda não há professores registados. Pode registá-los para começar as atribuições." },
  HORARIOS_PUBLISH_MISSING: { title: "Horários por publicar", detail: "Há turmas com horários por publicar. Os professores precisam dos horários para organizar as aulas." },
  PORTAL_PROFESSOR_BLOCKED: { title: "Portal dos professores", detail: "O portal dos professores depende do cadastro e das atribuições docentes. Comece pela gestão de professores." },
  FINANCE_ZERO_PRICE_REVIEW: { title: "Propinas gratuitas por confirmar", detail: "Algumas propinas estão a zero. Confirme se a gratuitidade é intencional." },
  FINANCE_PRICING_MISSING: { title: "Propinas por definir", detail: "Faltam valores de propina ou dias de vencimento para organizar as cobranças." },
  ACADEMIC_CURRICULUM_UNPUBLISHED: { title: "Currículos por publicar", detail: "Há currículos por publicar neste ano lectivo. As turmas precisam dessa configuração para avançar." },
  ACADEMIC_OFFER_CURRICULUM_MISSING: { title: "Currículos em falta nas turmas", detail: "Reparei que há classes sem currículo associado. Configure os currículos para organizar as disciplinas das turmas." },
  NO_CURRICULO_PUBLISHED: { title: "Currículos por publicar", detail: "Ainda falta publicar currículos para disponibilizar as disciplinas das turmas." },
  NO_CURRICULO_DRAFT: { title: "Currículos por configurar", detail: "Ainda falta configurar currículos para organizar as disciplinas." },
  ACADEMIC_ROOMS_REVIEW: { title: "Salas por associar (opcional)", detail: "Pode associar salas às turmas para facilitar a organização dos horários." },
  FINANCE_START_PENDING: { title: "Início das cobranças", detail: "Há matrículas cujo início das cobranças ainda precisa de ser definido." },
  ONBOARDING_NOT_FINISHED: { title: "Configuração inicial por concluir", detail: "Faltam alguns passos na configuração inicial da escola." },
  TEACHER_ASSIGNMENTS_MISSING: { title: "Professores por atribuir", detail: "Há turmas ou disciplinas sem professor atribuído. Pode completar as atribuições para organizar as aulas." },
  TEACHER_ASSIGNMENT_MIRROR_PENDING: { title: "Atribuições por confirmar", detail: "Algumas atribuições de professores ainda precisam de confirmação para ficarem consistentes nos horários." },
  TEACHER_ASSIGNMENT_INCONSISTENCY: { title: "Atribuições dos professores por rever", detail: "Reparei em diferenças entre as atribuições registadas. Vale a pena rever antes de publicar os horários." },
  ASSESSMENT_REALIZATION_PENDING: { title: "Avaliações por confirmar", detail: "Há avaliações previstas que ainda precisam de confirmação de realização." },
  NO_AVALIACAO_MODEL: { title: "Modelo de avaliação por definir", detail: "Ainda falta definir como as avaliações são registadas neste ano lectivo." },
  ACADEMIC_EVALUATION_MISSING: { title: "Avaliação por configurar", detail: "Falta concluir a configuração da avaliação para o lançamento de notas." },
  CONFIGURE_ANO_LETIVO: { title: "Ano lectivo por configurar", detail: "Vamos preparar o ano lectivo para organizar períodos, turmas e prazos." },
  NO_ACTIVE_ANO_LETIVO: { title: "Ano lectivo por activar", detail: "Ainda não há um ano lectivo activo. Sem ele, as turmas e os prazos ficam por organizar." },
  ACADEMIC_YEAR_MISSING: { title: "Ano lectivo por preparar", detail: "Falta preparar o ano lectivo para continuar a configuração da escola." },
  PERIODOS_INVALID: { title: "Períodos por rever", detail: "Algumas datas dos períodos precisam de ajuste para o calendário ficar consistente." },
  PERIODOS_OVERLAP: { title: "Períodos sobrepostos", detail: "Há períodos com datas sobrepostas. Ajuste as datas para organizar o ano lectivo." },
  PESOS_NOT_100: { title: "Pesos dos períodos por ajustar", detail: "Os pesos dos períodos ainda não somam 100%. Ajuste-os para o cálculo das notas ficar correcto." },
  SCHOOL_STATUS_BLOCKED: { title: "Estado da escola por verificar", detail: "A equipa KLASSE precisa de verificar o estado desta escola." },
  HORARIOS_SLOTS_MISSING: { title: "Tempos de aula por definir", detail: "Ainda faltam tempos de aula ou intervalos para organizar os horários." },
};
export function schoolFacingBlocker(blocker: SetupBlocker): SetupBlocker {
  const copy = blocker.code ? SCHOOL_LANGUAGE[blocker.code] : undefined;
  // These two findings can carry precise counts from the canonical reader.
  // Prefer the factual detail; natural-language copy is a fallback only.
  if (copy && (blocker.code === "FINANCE_START_PENDING" || blocker.code === "ACADEMIC_ROOMS_REVIEW" || blocker.code === "ASSESSMENT_REALIZATION_PENDING") && blocker.detail?.trim()) {
    return { ...blocker, ...copy, detail: blocker.detail };
  }
  return copy ? { ...blocker, ...copy } : blocker;
}

/** UI only: ignore a stale draft warning if this same year's published coverage is confirmed.
 * Do not suppress any warning about missing published coverage or actual disciplines. */
export function schoolStatusFindings(badges?: SetupBadges, setup: SetupBlocker[] = [], readiness?: OperationalReadiness | null) {
  const findings = sortSetupBlockers(mergeSetupBlockers(setup, readiness?.blockers))
    .filter(item => !(item.code === "NO_CURRICULO_DRAFT" && badges?.curriculo_published_ok === true))
    .filter(item => {
      if (readiness?.ok !== true) return true;
      const codes = new Set(readiness.blockers?.map(b=>b.code));
      if (readiness.resolution?.curricula?.length && codes.has("ACADEMIC_OFFER_CURRICULUM_MISSING") &&
          ["NO_CURRICULO_DRAFT","NO_CURRICULO_PUBLISHED","ACADEMIC_CURRICULUM_UNPUBLISHED"].includes(item.code ?? "")) return false;
      if (readiness.resolution?.calendar && codes.has("ACADEMIC_PERIODS_INVALID") &&
          ["PERIODOS_INVALID","PERIODOS_OVERLAP","PESOS_NOT_100"].includes(item.code ?? "")) return false;
      return true;
    })
    .map(item => {
      const blocker = schoolFacingBlocker(item);
      const metrics = readiness?.ok === true ? readiness.metrics : undefined;
      if (item.code === "FINANCE_PRICING_MISSING") {
        const count = metrics?.ofertas_sem_preco;
        if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) {
          const scope = pendingClassScope(readiness?.resolution?.prices?.filter(t => t.reason === "preco") ?? [], count);
          return { ...blocker, title: "Propinas ou vencimentos por definir", detail: scope ? `Reparei que falta definir a propina ou o vencimento para: ${scope}. Pode completar o preçário.` : "Reparei que ainda faltam valores de propina ou dias de vencimento. Pode completar o preçário para organizar as cobranças." };
        }
        return { ...blocker, title: "Preçário por verificar", detail: "Não foi possível confirmar a cobertura dos preços deste ano lectivo." };
      }
      if (item.code === "FINANCE_ZERO_PRICE_REVIEW" && typeof metrics?.ofertas_preco_zero_revisao === "number") {
        const count = metrics.ofertas_preco_zero_revisao;
        if (Number.isSafeInteger(count) && count > 0) {
          const scope = pendingClassScope(readiness?.resolution?.prices?.filter(t => t.reason === "gratuidade") ?? [], count);
          return { ...blocker, detail: scope ? `Há propinas a 0 Kz por confirmar: ${scope}. Confirme se a gratuitidade é intencional.` : "Há propinas a 0 Kz por confirmar. Confirme se a gratuitidade é intencional." };
        }
      }
      return blocker;
    });
  const pending = findings.filter(item => !isSetupAdvisory(item));
  const portalIndex = pending.findIndex(item=>item.code==="PORTAL_PROFESSOR_BLOCKED");
  if (portalIndex >= 0 && pending.some(item=>item.code==="TEAM_TEACHERS_MISSING" || item.code==="TEAM_TEACHER_CONSISTENCY")) {
    const [dependent] = pending.splice(portalIndex,1);
    pending.push(dependent);
  }
  const academic=sortSetupBlockers(mergeSetupBlockers(findings.filter(isAcademicFollowup),readiness?.ok===true?readiness.resolution?.academic_followups??[]:[])).map(schoolFacingBlocker);
  return { pending, advisory: findings.filter(item=>isSetupAdvisory(item)&&!isAcademicFollowup(item)), academic };
}

/** Read the canonical tuition/vencimento summary, never infer missing prices from other fees. */
export function operationalTuitionPendingCount(readiness: unknown, escolaId: string, year: number | null): number | null {
  if (!readiness || typeof readiness !== "object" || year === null) return null;
  const r = readiness as OperationalReadiness & { escola_id?: string };
  if (r.ok !== true || r.escola_id !== escolaId || r.ano_letivo !== year) return null;
  const missing = r.metrics?.ofertas_sem_preco;
  const review = r.metrics?.ofertas_preco_zero_revisao;
  if (typeof missing !== "number" || !Number.isSafeInteger(missing) || missing < 0 ||
      typeof review !== "number" || !Number.isSafeInteger(review) || review < 0 || !Number.isSafeInteger(missing + review)) return null;
  return missing + review;
}

/** SQL projection of configuration facts, never an enrollment/renewal eligibility decision. */
export type OperationalFeeConfiguration = {
  offers: number;
  matricula_zero: number;
  confirmacao_zero: number;
  confirmacao_sem_valor_proprio: number;
  servico_rematricula: { valor_base: number | null } | null;
};
export function operationalFeeConfiguration(readiness: unknown, escolaId: string, year: number | null): OperationalFeeConfiguration | null {
  if (operationalTuitionPendingCount(readiness, escolaId, year) === null) return null;
  const f = (readiness as { fee_configuration?: OperationalFeeConfiguration }).fee_configuration;
  if (!f || ![f.offers, f.matricula_zero, f.confirmacao_zero, f.confirmacao_sem_valor_proprio].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=f.offers)) return null;
  if (f.confirmacao_zero + f.confirmacao_sem_valor_proprio > f.offers) return null;
  if (f.servico_rematricula !== null && (!f.servico_rematricula || (f.servico_rematricula.valor_base !== null &&
      (typeof f.servico_rematricula.valor_base !== "number" || !Number.isFinite(f.servico_rematricula.valor_base))))) return null;
  return f;
}

/** Shared presentation projection; these are reviews, not operation eligibility rules. */
export type FeeConfigurationReview = { code: "matricula-zero" | "rematricula-catalogo" | "rematricula-zero"; title: string; detail: string; count?: number; view: "precos" | "catalogo"; actionLabel: string };
export function feeConfigurationReviews(f: OperationalFeeConfiguration | null): FeeConfigurationReview[] {
  if (!f || f.offers === 0) return [];
  const reviews: FeeConfigurationReview[] = [];
  if (f.matricula_zero > 0) reviews.push({code:"matricula-zero",title:"Matrícula a 0 Kz",detail:"Há classes com taxa de matrícula a 0 Kz. Se pretende cobrar pela inscrição, pode definir o valor.",count:f.matricula_zero,view:"precos",actionLabel:"Definir por curso ou classe"});
  const service = f.servico_rematricula;
  if (( !service || service.valor_base === null || service.valor_base <= 0) && f.confirmacao_sem_valor_proprio > 0) reviews.push({code:"rematricula-catalogo",title:"Taxa geral de rematrícula por rever",detail:"Há classes sem taxa própria de rematrícula e a taxa geral da escola não está válida. Defina a taxa geral ou uma taxa própria nessas classes.",count:f.confirmacao_sem_valor_proprio,view:"catalogo",actionLabel:"Definir taxa geral"});
  if (f.confirmacao_zero > 0) reviews.push({code:"rematricula-zero",title:"Rematrícula a 0 Kz",detail:"Há classes com taxa de rematrícula a 0 Kz. Confirme o valor antes de disponibilizar a rematrícula aos alunos.",count:f.confirmacao_zero,view:"precos",actionLabel:"Definir taxa própria"});
  return reviews;
}
