import type { SetupBlocker } from "../setupStateContract";

/**
 * Projecção académica do snapshot para o Director Pedagógico (e Director
 * Geral sem fence completa). Allowlist server-side: só findings cujo
 * resolvedor é académico/docente/horários/calendário/currículo/avaliação/
 * notas, e só campos académicos do snapshot. Preços, início financeiro,
 * IBAN e métricas financeiras nunca atravessam — filtrar na UI não chega.
 */
// Allowlist explícita de códigos académicos (espelho dos kinds académicos de
// setupContextualResolution, sem importar a cadeia client para o servidor).
// Código novo só atravessa depois de entrar aqui deliberadamente.
const ACADEMIC_CODES = new Set([
  "GRADES_LAUNCH_PENDING", "PAUTA_TRIMESTRAL_DISPONIVEL", "ASSESSMENT_REALIZATION_PENDING",
  "HORARIOS_SLOTS_MISSING", "HORARIOS_PUBLISH_MISSING",
  "TEAM_TEACHERS_MISSING", "TEAM_TEACHER_CONSISTENCY", "TEACHER_ASSIGNMENTS_MISSING",
  "TEACHER_ASSIGNMENT_MIRROR_PENDING", "TEACHER_ASSIGNMENT_INCONSISTENCY",
  "NO_AVALIACAO_MODEL", "ACADEMIC_EVALUATION_MISSING",
  "CONFIGURE_ANO_LETIVO", "NO_ACTIVE_ANO_LETIVO", "PERIODOS_INVALID", "PERIODOS_OVERLAP",
  "PESOS_NOT_100", "ACADEMIC_YEAR_MISSING", "ACADEMIC_MED_PROFILE_MISSING", "ACADEMIC_PERIODS_INVALID",
  "OFFERING_MISSING", "OFFERING_AMBIGUOUS", "OFFICIAL_PROFILE_MISSING_OR_INVALID",
  "NO_CURRICULO_DRAFT", "NO_CURRICULO_PUBLISHED", "ACADEMIC_OFFER_CURRICULUM_MISSING",
  "ACADEMIC_CURRICULUM_UNPUBLISHED",
  "NO_TURMAS", "TURMAS_MISSING_DISCIPLINAS", "ACADEMIC_TURMAS_INVALID", "ONBOARDING_NOT_FINISHED",
  "ACADEMIC_COURSES_MISSING", "ACADEMIC_ROOMS_REVIEW", "STUDENTS_MISSING",
  "PORTAL_PROFESSOR_BLOCKED",
]);

export function isAcademicFinding(blocker: SetupBlocker): boolean {
  return !!blocker.code && ACADEMIC_CODES.has(blocker.code);
}

type AnyRecord = Record<string, unknown>;
const record = (v: unknown): AnyRecord => (v && typeof v === "object" && !Array.isArray(v) ? v as AnyRecord : {});

export function filterSnapshotForAcademicScope(data: AnyRecord): AnyRecord {
  const readiness = record(data.operational_readiness);
  const resolution = record(readiness.resolution);
  const summary = record(readiness.summary);
  const blockers = (Array.isArray(data.blockers) ? data.blockers as SetupBlocker[] : []).filter(isAcademicFinding);
  const readinessBlockers = (Array.isArray(readiness.blockers) ? readiness.blockers as SetupBlocker[] : []).filter(isAcademicFinding);
  const nextAction = record(data.next_action);
  return {
    escola_id: data.escola_id,
    actor_id: data.actor_id,
    ano_letivo_id: data.ano_letivo_id ?? null,
    ano_letivo_ativo: data.ano_letivo_ativo,
    ano_letivo: data.ano_letivo ?? null,
    stage: data.stage,
    ...(typeof nextAction.key === "string" && isAcademicFinding({ code: nextAction.key })
      ? { next_action: nextAction } : {}),
    blockers,
    badges: data.badges,
    completion_percent: data.completion_percent,
    onboarding_finalizado: data.onboarding_finalizado,
    needs_academic_setup: data.needs_academic_setup,
    assist_scope: "academic",
    operational_readiness_unavailable: data.operational_readiness_unavailable,
    operational_readiness: data.operational_readiness == null ? data.operational_readiness ?? null : {
      ok: readiness.ok,
      ano_letivo: readiness.ano_letivo,
      summary: {
        academico_ok: summary.academico_ok,
        equipe_ok: summary.equipe_ok,
        horarios_ok: summary.horarios_ok,
      },
      badges: readiness.badges,
      blockers: readinessBlockers,
      resolution: {
        session_id: resolution.session_id ?? null,
        active: resolution.active === true,
        prices: [],
        curricula: resolution.curricula,
        calendar: resolution.calendar,
        official_profiles: resolution.official_profiles,
        teachers: resolution.teachers,
        timetables: resolution.timetables,
        academic_followups: (Array.isArray(resolution.academic_followups)
          ? resolution.academic_followups as SetupBlocker[] : []).filter(isAcademicFinding),
        assessment_realization_pending: resolution.assessment_realization_pending,
        grade_launch: resolution.grade_launch ?? null,
      },
    },
  };
}
