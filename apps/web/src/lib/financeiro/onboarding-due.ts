import { validDueDay } from "./tuition-due-policy";

/**
 * Vencimento no onboarding: estado por âmbito, impacto e contrato atómico.
 *
 * Sem default silencioso: dia ausente é estado inválido visível, nunca um
 * dia assumido. Âmbito = combinação curso/classe das regras de preço que o
 * onboarding já define (`pricingRules`).
 *
 * CONTRATO ATÓMICO (#711, consumido tal como está): um único pedido ao
 * finalize grava preços + vencimento (comum ou próprio por classe/curso,
 * dias distintos incluídos) atomicamente, com chave de idempotência e
 * expectativas CAS (`expected.common_day` + regras observadas). Não há
 * segunda chamada de activação do vencimento comum. Sucesso só é
 * anunciado quando a resposta confirma a parte financeira
 * (`onboardingFinanceConfirmed`); se o servidor ainda não expuser o
 * contrato (integração da #711 pendente), a UI detecta-o e bloqueia só
 * esse caminho com explicação honesta — sem fallback silencioso e sem
 * anunciar gravado o que não foi confirmado.
 */

export type OnboardingDueMode = "common" | "specific";

export interface OnboardingDueScope {
  id: string;
  cursoNome: string;
  classeNome: string;
}

export interface OnboardingDueSelection {
  mode: OnboardingDueMode | null;
  commonDay: number | null;
  /** Dia por âmbito no modo próprio; `null` = por definir (inválido). */
  specificDays: Readonly<Record<string, number | null>>;
}

export const emptyDueSelection = (): OnboardingDueSelection => ({
  mode: null,
  commonDay: null,
  specificDays: {},
});

/** Dia escolhido para um âmbito, ou `null` quando ainda não foi definido. */
export function dueDayForScope(
  selection: OnboardingDueSelection,
  scopeId: string,
): number | null {
  if (selection.mode === "common") return selection.commonDay;
  if (selection.mode === "specific") return selection.specificDays[scopeId] ?? null;
  return null;
}

/** Define o dia de um âmbito. Só muda por acção explícita do utilizador. */
export function setScopeDueDay(
  selection: OnboardingDueSelection,
  scopeId: string,
  day: number | null,
): OnboardingDueSelection {
  return {
    ...selection,
    specificDays: { ...selection.specificDays, [scopeId]: day },
  };
}

/**
 * Atalho explícito: aplica o mesmo dia aos âmbitos indicados.
 * Nunca é chamado por omissão nem ao mudar de modo.
 */
export function applyDueDayToScopes(
  selection: OnboardingDueSelection,
  scopeIds: readonly string[],
  day: number,
): OnboardingDueSelection {
  if (!validDueDay(day)) return selection;
  const specificDays = { ...selection.specificDays };
  for (const id of scopeIds) specificDays[id] = day;
  return { ...selection, specificDays };
}

export interface DueSelectionProblem {
  scopeId: string | null;
  message: string;
}

/** Validação completa; lista vazia = selecção válida. Dia 1–28 por âmbito. */
export function dueSelectionProblems(
  scopes: readonly OnboardingDueScope[],
  selection: OnboardingDueSelection,
): DueSelectionProblem[] {
  if (!selection.mode) {
    return [{ scopeId: null, message: "Escolha vencimento comum ou vencimento próprio por classe ou curso." }];
  }
  if (selection.mode === "common") {
    return validDueDay(selection.commonDay)
      ? []
      : [{ scopeId: null, message: "Seleccione o dia de vencimento comum (1 a 28)." }];
  }
  if (scopes.length === 0) {
    return [{ scopeId: null, message: "Defina primeiro as classes e os cursos para escolher o vencimento de cada um." }];
  }
  return scopes
    .filter((scope) => !validDueDay(selection.specificDays[scope.id] ?? null))
    .map((scope) => ({
      scopeId: scope.id,
      message: `Seleccione o dia de vencimento de ${scope.classeNome} (${scope.cursoNome}), entre 1 e 28.`,
    }));
}

/** Dias distintos no modo próprio; `null` se incompleto ou modo comum. */
export function specificDueDays(
  scopes: readonly OnboardingDueScope[],
  selection: OnboardingDueSelection,
): number[] | null {
  if (selection.mode !== "specific" || scopes.length === 0) return null;
  const days = scopes.map((scope) => selection.specificDays[scope.id] ?? null);
  if (!days.every((day) => validDueDay(day))) return null;
  return [...new Set(days as number[])];
}

/**
 * O contrato atómico grava comum e próprio (dias distintos incluídos),
 * também substituindo política comum activa após confirmação de impacto.
 * Só bloqueia selecção incompleta/inválida.
 */
export function dueSelectionRecordableNow(
  scopes: readonly OnboardingDueScope[],
  selection: OnboardingDueSelection,
  _existingCommonDay: number | null,
): { recordable: true; finalizeDay: number | null } | { recordable: false; reason: string } {
  if (dueSelectionProblems(scopes, selection).length > 0) {
    return { recordable: false, reason: "Complete a escolha do vencimento antes de concluir." };
  }
  return {
    recordable: true,
    finalizeDay: selection.mode === "common" ? (selection.commonDay as number) : null,
  };
}

/* ------------------------------------------------------------------ */
/* Impacto antes de substituir                                         */
/* ------------------------------------------------------------------ */

export type ExistingDueSnapshot =
  | { status: "loading" }
  | { status: "unavailable" }
  | {
      status: "loaded";
      /** Dia da política comum activa, ou `null` se não há política comum. */
      commonDay: number | null;
      /** Dia actual por âmbito (regra própria ou herdada), quando conhecido. */
      currentDayByScopeId: Readonly<Record<string, number | null>>;
      existingRuleCount: number;
      /** Exact CAS snapshot captured alongside the preview. */
      expectedRules?: readonly { id: string; updated_at: string | null }[];
      context?: string;
      generalDay?: number | null;
    };

export interface DueImpactLine {
  scopeId: string;
  label: string;
  currentDay: number | null;
  newDay: number | null;
  changes: boolean;
}

export interface DueImpact {
  status: ExistingDueSnapshot["status"];
  lines: DueImpactLine[];
  /** Política comum activa que seria substituída ou desactivada. */
  commonPolicyReplaced: { currentDay: number; newDay: number | null } | null;
  requiresConfirmation: boolean;
}

export function buildDueImpact(
  scopes: readonly OnboardingDueScope[],
  selection: OnboardingDueSelection,
  existing: ExistingDueSnapshot,
): DueImpact {
  if (existing.status !== "loaded") {
    return { status: existing.status, lines: [], commonPolicyReplaced: null, requiresConfirmation: false };
  }
  const lines = scopes.map((scope) => {
    const currentDay = existing.commonDay ?? existing.currentDayByScopeId[scope.id] ?? null;
    const newDay = dueDayForScope(selection, scope.id);
    return {
      scopeId: scope.id,
      label: `${scope.classeNome} · ${scope.cursoNome}`,
      currentDay: validDueDay(currentDay) ? currentDay : null,
      newDay: validDueDay(newDay) ? newDay : null,
      changes: validDueDay(currentDay) && validDueDay(newDay) && currentDay !== newDay,
    };
  });
  const commonPolicyReplaced =
    existing.commonDay !== null &&
    (selection.mode === "specific" ||
      (selection.mode === "common" && validDueDay(selection.commonDay) && selection.commonDay !== existing.commonDay))
      ? {
          currentDay: existing.commonDay,
          newDay: selection.mode === "common" ? selection.commonDay : null,
        }
      : null;
  return {
    status: "loaded",
    lines,
    commonPolicyReplaced,
    requiresConfirmation: commonPolicyReplaced !== null || lines.some((line) => line.changes),
  };
}

/** Assinatura da selecção confirmada; mudar a selecção exige nova confirmação. */
export function dueSelectionSignature(
  scopes: readonly OnboardingDueScope[],
  selection: OnboardingDueSelection,
): string {
  return JSON.stringify([
    selection.mode,
    selection.commonDay,
    scopes.map((scope) => [scope.id, selection.specificDays[scope.id] ?? null]),
  ]);
}

/* ------------------------------------------------------------------ */
/* Contrato atómico do finalize (#711; enviado num único pedido)      */
/* ------------------------------------------------------------------ */

export interface OnboardingFinancePriceRule {
  cursoNome: string;
  classeNome: string;
  valorMatricula: number;
  valorMensalidade: number;
}

/**
 * Payload único: preços + modo + dia por âmbito + expectativas de
 * concorrência que a UI consegue fornecer + chave de idempotência gerada
 * pela UI (uma por tentativa de conclusão; repetir com a mesma chave tem de
 * devolver o mesmo resultado sem duplicar). O servidor valida dia 1–28 por
 * âmbito, rejeita dia ausente sem assumir nenhum dia, e grava tudo ou nada.
 */
export interface OnboardingFinancePayload {
  idempotency_key: string;
  ano_letivo: number;
  session_id: string;
  prices: OnboardingFinancePriceRule[];
  due:
    | { mode: "common"; common_day: number }
    | {
        mode: "specific";
        scopes: { cursoNome: string; classeNome: string; dia_vencimento: number }[];
      };
  expected: {
    /** Política comum observada pela UI (`null` = sem política comum). */
    common_day: number | null;
    /** Regras existentes observadas pela UI, para protecção concorrente. */
    rules: { id: string; updated_at: string | null }[];
  };
  /** AAAA-MM ou `por-comecar`. Ausente quando a escola já o definiu no Financeiro. */
  inicio?: string;
}

/**
 * Resposta esperada: sucesso só depois da gravação atómica confirmada, com o
 * estado final ecoado para a UI anunciar apenas o que ficou gravado.
 * Erros esperados (sem gravação parcial): 400 selecção inválida (dia ausente
 * ou fora de 1–28), 403 sem permissão, 409 o preçário/política mudou desde a
 * leitura (expectativas não conferem), 503 indisponível — repetir com a
 * mesma chave de idempotência é seguro.
 */
export interface OnboardingFinanceResult {
  ok: true;
  due:
    | { mode: "common"; common_day: number }
    | { mode: "specific"; scopes: { cursoNome: string; classeNome: string; dia_vencimento: number }[] };
  changed_rules: number;
}

export function buildOnboardingFinancePayload(input: {
  idempotencyKey: string;
  anoLetivo: number;
  sessionId: string;
  prices: readonly OnboardingFinancePriceRule[];
  scopes: readonly OnboardingDueScope[];
  selection: OnboardingDueSelection;
  expectedCommonDay: number | null;
  expectedRules: readonly { id: string; updated_at: string | null }[];
  inicio?: string | null;
}): OnboardingFinancePayload {
  const problems = dueSelectionProblems(input.scopes, input.selection);
  if (problems.length > 0) throw new Error(problems[0].message);
  if (!input.idempotencyKey.trim()) throw new Error("Falta a chave de idempotência.");
  if (!input.sessionId.trim() || !Number.isInteger(input.anoLetivo)) {
    throw new Error("Falta a escola ou o ano lectivo.");
  }
  const priceKeys = new Set(input.prices.map((p) => `${p.cursoNome}::${p.classeNome}`));
  for (const scope of input.scopes) {
    if (!priceKeys.has(scope.id)) throw new Error(`Falta o preço de ${scope.classeNome} (${scope.cursoNome}).`);
  }
  return {
    idempotency_key: input.idempotencyKey,
    ano_letivo: input.anoLetivo,
    session_id: input.sessionId,
    prices: input.prices.map((price) => ({ ...price })),
    due:
      input.selection.mode === "common"
        ? { mode: "common", common_day: input.selection.commonDay as number }
        : {
            mode: "specific",
            scopes: input.scopes.map((scope) => ({
              cursoNome: scope.cursoNome,
              classeNome: scope.classeNome,
              dia_vencimento: input.selection.specificDays[scope.id] as number,
            })),
          },
    expected: {
      common_day: input.expectedCommonDay,
      rules: input.expectedRules.map((rule) => ({ ...rule })),
    },
    ...(input.inicio ? { inicio: input.inicio } : {}),
  };
}

/**
 * Sucesso financeiro só com confirmação atómica do servidor. Uma resposta
 * sem confirmação financeira (servidor anterior ao contrato da #711) não
 * é sucesso: a UI bloqueia esse caminho e regista a dependência.
 */
export function onboardingFinanceConfirmed(json: unknown): boolean {
  if (!json || typeof json !== "object") return false;
  const body = json as { ok?: unknown; finance?: { ok?: unknown }; summary?: { finance?: { ok?: unknown } } };
  return body.ok === true && (body.finance?.ok === true || body.summary?.finance?.ok === true);
}

/** Mensagens honestas por código do contrato; nunca sucesso fingido. */
export function onboardingFinanceErrorMessage(code: string | null | undefined, fallback?: string): string {
  switch (code) {
    case "ONBOARDING_FINANCE_UNAVAILABLE":
    case "ONBOARDING_FINANCE_CONFIRM_REQUIRED":
      return "A gravação atómica de preços e vencimento ainda não está disponível neste servidor. Nada foi anunciado como gravado; tente novamente após a actualização.";
    case "TUITION_DUE_STALE":
      return "Os preços ou o vencimento mudaram entretanto. Actualize, reveja o impacto e confirme novamente.";
    case "TUITION_DUE_CONCURRENT_CHANGE":
      return "Outra alteração financeira está em curso. Tente novamente daqui a pouco.";
    case "ONBOARDING_GENERAL_DUE_REQUIRED":
      return "Seleccione o vencimento geral da escola antes de concluir.";
    default:
      return fallback?.trim() ? fallback : "Não foi possível concluir a configuração financeira.";
  }
}

/** The reviewed snapshot, never a replacement read at submission time. */
export function reviewedFinanceExpectation(snapshot: ExistingDueSnapshot, context: string) {
  if (snapshot.status !== "loaded" || snapshot.context !== context || !snapshot.expectedRules || snapshot.expectedRules.length !== snapshot.existingRuleCount || new Set(snapshot.expectedRules.map(r=>r.id)).size !== snapshot.existingRuleCount) throw new Error("Volte ao preçário e reveja os valores actuais antes de concluir.");
  return { common_day: snapshot.commonDay, rules: snapshot.expectedRules.map(r=>({...r})).sort((a,b)=>a.id.localeCompare(b.id)) };
}
