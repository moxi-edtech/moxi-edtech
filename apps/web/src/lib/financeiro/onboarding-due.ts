import { validDueDay } from "./tuition-due-policy";

/**
 * Vencimento no onboarding: estado por âmbito, impacto e contrato esperado.
 *
 * Sem default silencioso: dia ausente é estado inválido visível, nunca um
 * dia assumido. Âmbito = combinação curso/classe das regras de preço que o
 * onboarding já define (`pricingRules`).
 *
 * CONTRATO TRANSACCIONAL ESPERADO (frente backend — ainda NÃO existe; a UI
 * não envia este payload enquanto o servidor o ignorar):
 * um único pedido grava preços + política de vencimento atomicamente.
 * Ver `buildOnboardingFinancePayload` e `OnboardingFinanceResult`.
 * Enquanto não existir: modo comum grava pelo finalize actual e activa a
 * política depois, com retry visível; vencimento próprio com dias distintos
 * por classe/curso (ou com política comum activa) fica definido e resumido,
 * mas a conclusão é bloqueada com explicação — nunca se anuncia gravado o
 * que o servidor não confirmou. O servidor ainda aplica um dia por omissão
 * quando o dia falta e o mesmo dia a todas as regras específicas; a UI nunca
 * envia dia ausente.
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
 * O que o contrato actual consegue gravar com verdade:
 * - comum: dia único nas regras + activação da política depois do finalize;
 * - próprio com um só dia e sem política comum activa: esse dia em cada regra;
 * - próprio com dias distintos, ou com política comum activa: ainda não.
 */
export function dueSelectionRecordableNow(
  scopes: readonly OnboardingDueScope[],
  selection: OnboardingDueSelection,
  existingCommonDay: number | null,
): { recordable: true; finalizeDay: number } | { recordable: false; reason: string } {
  if (dueSelectionProblems(scopes, selection).length > 0) {
    return { recordable: false, reason: "Complete a escolha do vencimento antes de concluir." };
  }
  if (selection.mode === "common") {
    return { recordable: true, finalizeDay: selection.commonDay as number };
  }
  const distinct = specificDueDays(scopes, selection) ?? [];
  if (existingCommonDay !== null) {
    return {
      recordable: false,
      reason: `Esta escola já tem vencimento comum no dia ${existingCommonDay}. Para usar vencimento próprio por classe ou curso, desactive primeiro o vencimento comum em Taxas e propinas e volte a esta configuração. As suas escolhas ficam guardadas nesta sessão.`,
    };
  }
  if (distinct.length !== 1) {
    return {
      recordable: false,
      reason: "Ainda não é possível gravar dias de vencimento diferentes por classe ou curso nesta configuração inicial. As suas escolhas ficam guardadas nesta sessão: escolha vencimento comum para concluir agora, ou conclua com um único dia e ajuste depois cada classe ou curso em Taxas e propinas.",
    };
  }
  return { recordable: true, finalizeDay: distinct[0] };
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
/* Contrato transaccional esperado (backend; ainda não enviado)        */
/* ------------------------------------------------------------------ */

export interface OnboardingFinancePriceRule {
  cursoNome: string;
  classeNome: string;
  valorMatricula: number;
  valorMensalidade: number;
}

/**
 * Payload único esperado: preços + modo + dia por âmbito + expectativas de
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
  };
}
