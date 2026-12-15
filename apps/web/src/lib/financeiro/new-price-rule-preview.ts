import type { AssistImpact } from "../assist-experience";
import type { PriceRuleImpact } from "./price-rule-impact";

/**
 * Population preview for a price rule that does not exist yet, shown in the
 * general price list before saving.
 *
 * This module only formats the aggregate the existing
 * get_school_new_price_rule_impact contract already returned (through
 * fetchFinanceiroNewRuleImpact / parseNewPriceRuleImpact). It never
 * estimates classes, courses, turmas or enrolments beyond that contract,
 * and it never adds populations from different scopes together: each new
 * rule keeps its own factual line.
 */

export type NewPriceRulePreviewScope = {
  cursoId: string | null;
  classeId: string | null;
  /** Plain-language scope, e.g. "Toda a escola" or "Curso · Classe". */
  label: string;
};

export type NewPriceRulePreviewStatus = "loading" | "ready" | "unavailable";

export type NewPriceRulePreviewView =
  | { kind: "loading"; message: string }
  | { kind: "unavailable"; message: string }
  | { kind: "empty"; message: string }
  | { kind: "ready"; message: string; classesLabel: string; enrollmentsLabel: string };

const countLabel = (count: number, singular: string, plural: string) =>
  `${count} ${count === 1 ? singular : plural}`;

/** Scope wording shared with the price list: classes and courses, in place. */
export function newPriceRuleScopeLabel(scope: {
  cursoNome?: string | null;
  classeNome?: string | null;
}): string {
  const parts = [scope.cursoNome, scope.classeNome]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" · ") : "Toda a escola";
}

/**
 * Which creations in the general price list get a population preview.
 * A new default rule is one scope (school, course and/or class, exactly as
 * it will be saved); editing classes only previews the classes that will
 * receive a new rule of their own. Editing an existing rule previews
 * nothing here.
 */
export function newPriceRulePreviewScopes(input: {
  newScope?: NewPriceRulePreviewScope | null;
  targets?: readonly {
    cursoId: string | null;
    classeId: string;
    label: string;
    hasOwnRule: boolean;
  }[];
}): NewPriceRulePreviewScope[] {
  if (input.newScope) return [input.newScope];
  return (input.targets ?? [])
    .filter((target) => !target.hasOwnRule)
    .map((target) => ({
      cursoId: target.cursoId,
      classeId: target.classeId,
      label: target.label,
    }));
}

/** True when a rule already exists for the exact scope being created. */
export function hasPriceRuleScope(
  rows: readonly { curso_id: string | null; classe_id: string | null }[],
  cursoId: string | null,
  classeId: string | null,
): boolean {
  return rows.some(
    (row) => (row.curso_id ?? null) === cursoId && (row.classe_id ?? null) === classeId,
  );
}

/** Stable identity for one preview request; a changed scope is a new fact. */
export function newPriceRulePreviewKey(scope: {
  escolaId: string;
  sessionId: string;
  year: number;
  cursoId: string | null;
  classeId: string | null;
}): string {
  return JSON.stringify([
    scope.escolaId,
    scope.sessionId,
    scope.year,
    scope.cursoId,
    scope.classeId,
  ]);
}

/**
 * Contract aggregate → honest preview state. Zero classes is only stated
 * when the scoped response said so; a missing or rejected response is
 * "unavailable", never zero.
 */
export function newPriceRulePreviewView(
  status: NewPriceRulePreviewStatus,
  impact?: PriceRuleImpact | null,
): NewPriceRulePreviewView {
  if (status === "loading") {
    return { kind: "loading", message: "A verificar as classes abrangidas…" };
  }
  if (status === "unavailable" || !impact) {
    return {
      kind: "unavailable",
      message:
        "Não consegui confirmar quantas classes esta regra vai abranger. " +
        "Pode guardar na mesma; os valores são confirmados ao guardar.",
    };
  }
  if (impact.coveredClasses === 0) {
    return {
      kind: "empty",
      message:
        "Neste momento, não há classes abrangidas por esta regra. " +
        "Pode guardar na mesma.",
    };
  }
  const classesLabel = countLabel(impact.coveredClasses, "classe", "classes");
  const enrollmentsLabel = countLabel(
    impact.activeEnrollments,
    "matrícula activa",
    "matrículas activas",
  );
  return {
    kind: "ready",
    classesLabel,
    enrollmentsLabel,
    message:
      `A nova regra abrangerá ${classesLabel}, com ${enrollmentsLabel}. ` +
      "São os dados no momento da consulta.",
  };
}

/** Factual AssistImpact for the existing AssistImpactPreview component. */
export function newPriceRuleAssistImpact(
  scopeLabel: string,
  status: NewPriceRulePreviewStatus,
  impact?: PriceRuleImpact | null,
): AssistImpact | null {
  const view = newPriceRulePreviewView(status, impact);
  if (view.kind === "loading" || view.kind === "unavailable") return null;
  return { scope: scopeLabel, changes: [], note: view.message };
}

/**
 * Summary for several new rules at once. Counts preview states only; the
 * populations themselves stay on each rule's own line and are never summed.
 */
export function newPriceRulePreviewSummary(
  views: readonly NewPriceRulePreviewView[],
): string {
  const total = views.length;
  if (!total) return "";
  const loading = views.filter((view) => view.kind === "loading").length;
  if (loading) return "A verificar as classes abrangidas…";
  const unavailable = views.filter((view) => view.kind === "unavailable").length;
  const confirmed = total - unavailable;
  const rules = countLabel(total, "regra nova", "regras novas");
  if (!unavailable) {
    return `Alcance confirmado para ${rules}. São os dados no momento da consulta.`;
  }
  if (!confirmed) {
    return (
      "Não consegui confirmar quantas classes estas regras vão abranger. " +
      "Pode guardar na mesma; os valores são confirmados ao guardar."
    );
  }
  return (
    `Alcance confirmado para ${countLabel(confirmed, "regra nova", "regras novas")}; ` +
    `falta confirmar ${countLabel(unavailable, "regra", "regras")}. Pode guardar na mesma.`
  );
}

/**
 * The preview informs; it does not gate saving in the general price list.
 * Creating a rule here is an explicit, create-only write whose scope and
 * values the existing writer revalidates, so a failed or slow population
 * check must not make price configuration unavailable. (The pending-price
 * resolver keeps its own stricter confirmation, unchanged.)
 */
export function newPriceRulePreviewBlocksSave(
  _view: NewPriceRulePreviewView,
): boolean {
  return false;
}
