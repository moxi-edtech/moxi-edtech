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
