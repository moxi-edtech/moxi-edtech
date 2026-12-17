import test from "node:test";
import assert from "node:assert/strict";
import { parseNewPriceRuleImpact } from "../../src/lib/financeiro/price-rule-impact";
import {
  hasPriceRuleScope,
  newPriceRuleAssistImpact,
  newPriceRulePreviewBlocksSave,
  newPriceRulePreviewKey,
  newPriceRulePreviewScopes,
  newPriceRulePreviewSummary,
  newPriceRulePreviewView,
  newPriceRuleScopeLabel,
} from "../../src/lib/financeiro/new-price-rule-preview";

const scope = {
  escolaId: "escola-1",
  sessionId: "sessao-1",
  year: 2026,
  cursoId: null,
  classeId: null,
};
const contract = (coveredClasses: number, activeEnrollments: number) => ({
  ok: true,
  escola_id: scope.escolaId,
  session_id: scope.sessionId,
  ano_letivo: scope.year,
  curso_id: null,
  classe_id: null,
  covered_pairs: coveredClasses,
  covered_classes: coveredClasses,
  active_enrollments: activeEnrollments,
});

test("contract aggregate maps to a factual population preview", () => {
  const impact = parseNewPriceRuleImpact(contract(12, 340), scope);
  const view = newPriceRulePreviewView("ready", impact);
  assert.equal(view.kind, "ready");
  assert.match(view.message, /12 classes, com 340 matrículas activas/);
  assert.match(view.message, /dados no momento da consulta/);
  assert.doesNotMatch(view.message, /oferta/i);
});

test("singular wording for one class and one active enrolment", () => {
  const view = newPriceRulePreviewView("ready", {
    coveredPairs: 1,
    coveredClasses: 1,
    activeEnrollments: 1,
  });
  assert.equal(view.kind, "ready");
  if (view.kind === "ready") {
    assert.equal(view.classesLabel, "1 classe");
    assert.equal(view.enrollmentsLabel, "1 matrícula activa");
  }
});

test("zero classes is an honest empty state, only from the contract", () => {
  const impact = parseNewPriceRuleImpact(contract(0, 0), scope);
  assert.deepEqual(impact, { coveredPairs: 0, coveredClasses: 0, activeEnrollments: 0 });
  const view = newPriceRulePreviewView("ready", impact);
  assert.equal(view.kind, "empty");
  assert.match(view.message, /não há classes abrangidas/);
  assert.match(view.message, /Pode guardar na mesma/);
});

test("missing or mismatched contract response is unavailable, never zero", () => {
  const mismatched = parseNewPriceRuleImpact(
    { ...contract(3, 40), session_id: "outra-sessao" },
    scope,
  );
  assert.equal(mismatched, null);
  for (const view of [
    newPriceRulePreviewView("unavailable"),
    newPriceRulePreviewView("ready", mismatched),
    newPriceRulePreviewView("ready", null),
  ]) {
    assert.equal(view.kind, "unavailable");
    assert.match(view.message, /Não consegui confirmar/);
    assert.match(view.message, /Pode guardar na mesma/);
    assert.doesNotMatch(view.message, /0 classes/);
  }
});

test("loading state is announced in plain language", () => {
  const view = newPriceRulePreviewView("loading");
  assert.equal(view.kind, "loading");
  assert.match(view.message, /A verificar as classes abrangidas/);
});

test("preview never blocks saving, in any state", () => {
  for (const view of [
    newPriceRulePreviewView("loading"),
    newPriceRulePreviewView("unavailable"),
    newPriceRulePreviewView("ready", { coveredPairs: 0, coveredClasses: 0, activeEnrollments: 0 }),
    newPriceRulePreviewView("ready", { coveredPairs: 2, coveredClasses: 2, activeEnrollments: 9 }),
  ]) {
    assert.equal(newPriceRulePreviewBlocksSave(view), false);
  }
});

test("scope labels use school, course and class wording", () => {
  assert.equal(newPriceRuleScopeLabel({}), "Toda a escola");
  assert.equal(newPriceRuleScopeLabel({ cursoNome: "Ciências" }), "Ciências");
  assert.equal(
    newPriceRuleScopeLabel({ cursoNome: "Ciências", classeNome: "10.ª classe" }),
    "Ciências · 10.ª classe",
  );
  assert.equal(newPriceRuleScopeLabel({ classeNome: "10.ª classe" }), "10.ª classe");
});

test("only creations are previewed: new default rule or classes without own rule", () => {
  assert.deepEqual(
    newPriceRulePreviewScopes({
      newScope: { cursoId: "curso-1", classeId: null, label: "Ciências" },
      targets: [{ cursoId: "curso-1", classeId: "classe-1", label: "Ciências · 10.ª", hasOwnRule: false }],
    }),
    [{ cursoId: "curso-1", classeId: null, label: "Ciências" }],
  );
  assert.deepEqual(
    newPriceRulePreviewScopes({
      targets: [
        { cursoId: "curso-1", classeId: "classe-1", label: "Ciências · 10.ª", hasOwnRule: true },
        { cursoId: null, classeId: "classe-2", label: "Ensino geral · 7.ª", hasOwnRule: false },
      ],
    }),
    [{ cursoId: null, classeId: "classe-2", label: "Ensino geral · 7.ª" }],
  );
  assert.deepEqual(newPriceRulePreviewScopes({ targets: [] }), []);
});

test("existing rule in the exact scope is detected before previewing a creation", () => {
  const rows = [
    { curso_id: null, classe_id: null },
    { curso_id: "curso-1", classe_id: null },
    { curso_id: "curso-1", classe_id: "classe-1" },
  ];
  assert.equal(hasPriceRuleScope(rows, null, null), true);
  assert.equal(hasPriceRuleScope(rows, "curso-1", null), true);
  assert.equal(hasPriceRuleScope(rows, "curso-1", "classe-2"), false);
  assert.equal(hasPriceRuleScope(rows, null, "classe-1"), false);
});

test("assist impact carries scope and factual note, nothing while loading or unavailable", () => {
  const impact = newPriceRuleAssistImpact("Toda a escola", "ready", {
    coveredPairs: 4,
    coveredClasses: 4,
    activeEnrollments: 120,
  });
  assert.equal(impact?.scope, "Toda a escola");
  assert.deepEqual(impact?.changes, []);
  assert.match(impact?.note ?? "", /4 classes, com 120 matrículas activas/);
  assert.equal(newPriceRuleAssistImpact("Toda a escola", "loading"), null);
  assert.equal(newPriceRuleAssistImpact("Toda a escola", "unavailable"), null);
});

test("multi-rule summary counts states and never sums populations", () => {
  const ready = newPriceRulePreviewView("ready", {
    coveredPairs: 1,
    coveredClasses: 1,
    activeEnrollments: 30,
  });
  const empty = newPriceRulePreviewView("ready", {
    coveredPairs: 0,
    coveredClasses: 0,
    activeEnrollments: 0,
  });
  const unavailable = newPriceRulePreviewView("unavailable");
  assert.match(newPriceRulePreviewSummary([ready, empty]), /Alcance confirmado para 2 regras novas/);
  const partial = newPriceRulePreviewSummary([ready, unavailable]);
  assert.match(partial, /confirmado para 1 regra nova; falta confirmar 1 regra/);
  assert.doesNotMatch(partial, /30/);
  assert.match(newPriceRulePreviewSummary([unavailable, unavailable]), /Não consegui confirmar/);
  assert.match(
    newPriceRulePreviewSummary([ready, newPriceRulePreviewView("loading")]),
    /A verificar/,
  );
  assert.equal(newPriceRulePreviewSummary([]), "");
});

test("preview key changes with scope, session and year", () => {
  const base = newPriceRulePreviewKey(scope);
  assert.notEqual(base, newPriceRulePreviewKey({ ...scope, cursoId: "curso-1" }));
  assert.notEqual(base, newPriceRulePreviewKey({ ...scope, sessionId: "sessao-2" }));
  assert.notEqual(base, newPriceRulePreviewKey({ ...scope, year: 2027 }));
  assert.equal(base, newPriceRulePreviewKey({ ...scope }));
});
