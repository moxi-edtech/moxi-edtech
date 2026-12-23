// Pure presentation rules for the academic experience surfaces.
//
// These helpers exist so honesty rules are testable behaviour, not copy
// scattered through components: missing permission is never a pending task,
// an unavailable service is never an empty result, an average declares
// whether it is complete, and no profile value is invented before load.

export type FailureKind = "session" | "permission" | "conflict" | "unavailable" | "error";

export function failureKind(status: number | null | undefined): FailureKind {
  if (status === 401) return "session";
  if (status === 403) return "permission";
  if (status === 409) return "conflict";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  return "error";
}

/**
 * Plain-language message for a failed request. The fallback is only used
 * for failures the status does not explain; permission and unavailability
 * always get their own wording so they are never read as "empty" or
 * "nothing pending".
 */
export function failureMessage(status: number | null | undefined, fallback: string): string {
  switch (failureKind(status)) {
    case "session":
      return "A sessão expirou. Entre novamente para continuar.";
    case "permission":
      return "Sem permissão para esta consulta. Não é uma pendência dos dados: se devia ter acesso, peça à gestão da escola.";
    case "conflict":
      return "Os dados mudaram entretanto. Actualize e tente novamente.";
    case "unavailable":
      return "Serviço indisponível neste momento. Não foi possível confirmar os dados; tente novamente daqui a pouco.";
    default:
      return fallback;
  }
}

// --- Professor profile -------------------------------------------------------

export type ProfessorProfile = {
  nome_completo: string | null;
  email: string | null;
  bio: string | null;
  naturalidade: string | null;
  provincia: string | null;
  genero: string | null;
  data_nascimento: string | null;
  numero_bi: string | null;
  telefone_principal: string | null;
  carga_horaria_maxima: number | null;
  turnos_disponiveis: Array<"Manhã" | "Tarde" | "Noite">;
  habilitacoes: string | null;
  area_formacao: string | null;
  vinculo_contratual: string | null;
  disciplinas_habilitadas: string[];
};

/** Empty profile before load: every value unknown, none invented. */
export function emptyProfessorProfile(): ProfessorProfile {
  return {
    nome_completo: null,
    email: null,
    bio: null,
    naturalidade: null,
    provincia: null,
    genero: null,
    data_nascimento: null,
    numero_bi: null,
    telefone_principal: null,
    carga_horaria_maxima: null,
    turnos_disponiveis: [],
    habilitacoes: null,
    area_formacao: null,
    vinculo_contratual: null,
    disciplinas_habilitadas: [],
  };
}

/** Saving is only possible over data that actually loaded. */
export function canSaveProfessorProfile(state: { loaded: boolean; saving: boolean }): boolean {
  return state.loaded && !state.saving;
}

// --- Grade averages ----------------------------------------------------------

export type GradeComponentValues = {
  mac?: number | null;
  npp?: number | null;
  npt?: number | null;
  mt?: number | null;
};

export type AverageState = {
  kind: "unknown-components" | "complete" | "provisional" | "in-progress" | "awaiting-average";
  /** Component codes the server declared active; empty when it declared none. */
  activeComponents: string[];
  /** Declared components still without a value. */
  missingComponents: string[];
  label: string;
};

const COMPONENT_VALUE: Record<string, keyof GradeComponentValues> = {
  MAC: "mac",
  NPP: "npp",
  NPT: "npt",
  PT: "npt",
};

function hasValue(value: number | null | undefined): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Completeness of a trimester average from the components the server
 * declared. An empty component declaration means the model is unknown:
 * MAC/NPT are never assumed active.
 */
export function averageState(components: readonly string[], row: GradeComponentValues): AverageState {
  const declared = Array.from(new Set(components.map((item) => item.trim().toUpperCase()).filter(Boolean)));
  const active = declared.filter((code) => code in COMPONENT_VALUE);
  if (active.length === 0) {
    return {
      kind: "unknown-components",
      activeComponents: [],
      missingComponents: [],
      label: "Componentes de avaliação não indicados; não é possível dizer se a média está completa.",
    };
  }
  const missing = active.filter((code) => !hasValue(row[COMPONENT_VALUE[code]]));
  if (hasValue(row.mt) && missing.length === 0) {
    return { kind: "complete", activeComponents: active, missingComponents: [], label: "Média completa." };
  }
  if (hasValue(row.mt)) {
    return {
      kind: "provisional",
      activeComponents: active,
      missingComponents: missing,
      label: `Média provisória: falta ${missing.join(", ")}. Pode mudar quando o lançamento estiver completo.`,
    };
  }
  if (missing.length > 0) {
    return {
      kind: "in-progress",
      activeComponents: active,
      missingComponents: missing,
      label: `Em apuramento: falta ${missing.join(", ")}. Ainda não há média trimestral.`,
    };
  }
  return {
    kind: "awaiting-average",
    activeComponents: active,
    missingComponents: [],
    label: "Componentes completos; a média trimestral ainda não foi calculada.",
  };
}

export type DirectedGradeRow = {
  nota_final: number | null;
  status: string | null;
  needs_config: boolean;
  has_missing: boolean;
};

/**
 * Label for a directed-class grade from the calculated summary. Unknown
 * states are declared as such instead of falling back to a dash, and a
 * grade with missing components is never presented as final.
 */
export function directedGradeLabel(row: DirectedGradeRow): string | null {
  if (row.status === "ISENTO") return "Isento";
  if (row.status === "NAO_CONTA") return "Sem média";
  if (row.needs_config || row.status === "PENDENTE_CONFIG") return "Por configurar";
  if (row.has_missing) return hasValue(row.nota_final) ? "Em apuramento — pode mudar" : "Em apuramento";
  if (!hasValue(row.nota_final)) return "Sem classificação neste resumo";
  return null;
}

// --- Lesson plans ------------------------------------------------------------

const PLAN_STATUS_LABELS: Record<string, string> = {
  rascunho: "Rascunho",
  enviado: "Enviado para revisão",
  pendente: "Por rever",
  devolvido: "Devolvido para correcção",
  aprovado: "Aprovado",
};

/** Plan status in plain Portuguese; unknown codes are never shown raw. */
export function planStatusLabel(status: string | null | undefined): string {
  return PLAN_STATUS_LABELS[(status ?? "").trim().toLowerCase()] ?? "Estado por confirmar";
}

/**
 * Material link validation for the plan form. An empty link is absent, not
 * invalid. This mirrors the server rule (a valid URL) and additionally
 * requires http(s), since the link is opened from the plan.
 */
export function materialLinkError(value: string): string | null {
  const link = value.trim();
  if (!link) return null;
  if (link.length > 2000) return "O link deve ter até 2000 caracteres.";
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return "Informe um link válido, a começar por http:// ou https://.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Informe um link válido, a começar por http:// ou https://.";
  }
  return null;
}

// --- Timetable proposals -----------------------------------------------------

/** Actionable explanation for a proposal made against a superseded timetable. */
export function staleProposalMessage(mode: "director" | "manager"): string {
  return mode === "director"
    ? "O horário publicado mudou depois desta proposta, por isso ela já não corresponde ao horário actual. Envie uma nova proposta sobre o horário actual."
    : "O horário publicado mudou depois desta proposta, por isso ela não pode ser aceite como está. Recuse-a indicando o motivo, para o director de turma enviar uma nova proposta sobre o horário actual.";
}

// --- Grade reopening exceptions ----------------------------------------------
//
// Administrative approval and effective availability for grade entry are two
// different facts. Approval is recorded by the school; entry only becomes
// available when the server confirms the teacher's current assignment, the
// assessed subject and the active term in the exact scope (the scoped
// `can_edit` of GET /api/professor/notas/reabertura). The interface must
// never present the first as proof of the second.

export type ReopeningDecision = "APROVADO" | "REJEITADO" | "EXPIRADO";

export type ReopeningScope = {
  professor?: string | null | undefined;
  turma?: string | null | undefined;
  disciplina?: string | null | undefined;
  anoLectivo?: string | number | null | undefined;
  trimestre?: number | null | undefined;
};

/** Plain label for a stored reopening status; raw codes are never shown. */
export function reopeningStatusLabel(status: string | null | undefined, expiraEm?: string | null, now = Date.now()): string {
  const expired = Boolean(expiraEm) && Number.isFinite(Date.parse(expiraEm as string)) && Date.parse(expiraEm as string) <= now;
  switch ((status ?? "").trim().toUpperCase()) {
    case "PENDENTE":
      return expired ? "Pedido com prazo terminado" : "Aguarda decisão";
    case "APROVADO": {
      if (expired) return "Autorização com prazo terminado";
      const ate = expiraEm ? new Intl.DateTimeFormat("pt-AO",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(expiraEm)) : null;
      return ate ? `Aprovado pela escola · válido até ${ate}` : "Aprovado pela escola";
    }
    case "REJEITADO":
      return "Pedido rejeitado";
    case "EXPIRADO":
      return "Autorização revogada";
    default:
      return "Estado por confirmar";
  }
}

function scopeText(scope: ReopeningScope): string {
  const parts = [
    scope.professor?.trim() || "professor identificado no pedido",
    scope.turma?.trim() || "turma do pedido",
    scope.disciplina?.trim() || "disciplina do pedido",
    scope.trimestre ? `${scope.trimestre}.º trimestre` : "trimestre do pedido",
    scope.anoLectivo ? `ano lectivo ${scope.anoLectivo}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

function horasLabel(duracaoHoras?: number): string {
  if (!duracaoHoras) return "";
  return duracaoHoras === 1 ? "1 hora" : `${duracaoHoras} horas`;
}

/** One factual line before confirming: who, which turma/disciplina, how long. */
export function reopeningDecisionImpact(decision: ReopeningDecision, scope: ReopeningScope, duracaoHoras?: number, expiraEm?: string | null): string {
  const ambito = scopeText(scope);
  if (decision === "APROVADO") {
    const ate = expiraEm ? new Intl.DateTimeFormat("pt-AO",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(expiraEm)) : null;
    const prazo = ate ? `, válido até ${ate}` : duracaoHoras ? `, durante ${horasLabel(duracaoHoras)}` : "";
    return `Aprovar a reabertura para ${ambito}${prazo}. O professor é avisado com esta validade.`;
  }
  if (decision === "EXPIRADO") return `Revogar a autorização de ${ambito}.`;
  return `Rejeitar o pedido de ${ambito}. O professor vê o motivo.`;
}

/** Short confirmation after the decision is saved, like the lesson plans. */
export function reopeningDecisionConfirmed(decision: ReopeningDecision, duracaoHoras?: number, expiraEm?: string | null): string {
  if (decision === "APROVADO") {
    const ate = expiraEm ? new Intl.DateTimeFormat("pt-AO",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(expiraEm)) : null;
    return ate ? `Reabertura aprovada · válido até ${ate}.` : `Reabertura aprovada${duracaoHoras ? ` por ${horasLabel(duracaoHoras)}` : ""}.`;
  }
  if (decision === "EXPIRADO") return "Autorização revogada.";
  return "Pedido rejeitado. O professor vê o motivo.";
}

/**
 * A decision only counts as confirmed when the server response carries the
 * decided item in the requested state. Anything else is unconfirmed, even
 * with a 2xx response.
 */
export function reopeningDecisionMatches(payload: unknown, requestId: string, decision: ReopeningDecision): boolean {
  if (!payload || typeof payload !== "object") return false;
  const body = payload as { ok?: unknown; item?: { id?: unknown; status?: unknown } | null };
  return body.ok === true && body.item?.id === requestId && body.item?.status === decision;
}

// --- Grade consultation ------------------------------------------------------

/**
 * Filters the institutional (pedagogical capability) grade reader cannot
 * apply yet. They are declared unavailable with the reason, never silently
 * ignored and never reported as a generic load failure.
 */
export function unsupportedInstitutionalFilters(filters: {
  professor?: string | null;
  ano?: number | null;
  classe?: string | null;
  turma?: string | null;
}): string[] {
  const unsupported: string[] = [];
  if (filters.professor) unsupported.push("professor");
  if (filters.ano != null && !filters.turma) unsupported.push("ano lectivo sem turma");
  if (filters.classe && !filters.turma) unsupported.push("classe sem turma");
  return unsupported;
}

export function unsupportedFilterMessage(unsupported: readonly string[]): string {
  return `Neste acesso, a consulta ainda não permite filtrar por ${unsupported.join(", ")}. Escolha a turma, a disciplina e o trimestre, ou limpe esses filtros. Não é um erro dos dados.`;
}

// --- Student recent grades ---------------------------------------------------

/**
 * The student home average is a simple mean of the recent published grades
 * computed in the interface. It is not the official trimester or final
 * average, which only the server calculates from the effective model, so it
 * is always declared provisional with its base.
 */
export function recentGradesAverageLabel(count: number): string {
  if (count <= 0) return "Sem notas publicadas";
  return `Média simples provisória de ${count} ${count === 1 ? "nota recente" : "notas recentes"}; não é a média oficial.`;
}
