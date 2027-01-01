import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  applyDueDayToScopes,
  buildDueImpact,
  buildOnboardingFinancePayload,
  reviewedFinanceExpectation,
  dueSelectionProblems,
  dueSelectionRecordableNow,
  dueSelectionSignature,
  emptyDueSelection,
  onboardingFinanceConfirmed,
  onboardingFinanceErrorMessage,
  setScopeDueDay,
} from "../../src/lib/financeiro/onboarding-due";

const read = (path: string) => readFileSync("src/" + path, "utf8");
const wizard = () => read("components/escola/onboarding/AcademicSetupWizard.tsx");
const financial = () => read("components/escola/onboarding/AcademicStepFinancial.tsx");
const scopes = [
  { id: "Geral::7ª Classe", cursoNome: "Geral", classeNome: "7ª Classe" },
  { id: "Informática::10ª Classe", cursoNome: "Informática", classeNome: "10ª Classe" },
];

test("specific due state starts empty per scope and missing days block", () => {
  const empty = emptyDueSelection();
  assert.deepEqual(empty, { mode: null, commonDay: null, specificDays: {} });
  assert.equal(dueSelectionProblems(scopes, empty).length, 1);
  const specific = { ...empty, mode: "specific" as const };
  assert.equal(dueSelectionProblems(scopes, specific).length, 2);
  const one = setScopeDueDay(specific, scopes[0].id, 5);
  // Defining one scope never fills the other silently.
  assert.equal(one.specificDays[scopes[1].id] ?? null, null);
  assert.equal(dueSelectionProblems(scopes, one).length, 1);
  assert.match(dueSelectionProblems(scopes, one)[0].message, /10ª Classe/);
  const invalid = setScopeDueDay(one, scopes[1].id, 29);
  assert.equal(dueSelectionProblems(scopes, invalid).length, 1);
  const zero = setScopeDueDay(one, scopes[1].id, 0);
  assert.equal(dueSelectionProblems(scopes, zero).length, 1);
  const complete = setScopeDueDay(one, scopes[1].id, 15);
  assert.deepEqual(dueSelectionProblems(scopes, complete), []);
  assert.deepEqual(dueSelectionProblems(scopes, { ...empty, mode: "common" }), [
    { scopeId: null, message: "Seleccione o dia de vencimento comum (1 a 28)." },
  ]);
  assert.deepEqual(dueSelectionProblems(scopes, { ...empty, mode: "common", commonDay: 28 }), []);
});

test("applying one day to several scopes only happens explicitly", () => {
  const specific = { ...emptyDueSelection(), mode: "specific" as const };
  const applied = applyDueDayToScopes(specific, scopes.map((scope) => scope.id), 10);
  assert.deepEqual(applied.specificDays, { [scopes[0].id]: 10, [scopes[1].id]: 10 });
  assert.deepEqual(applyDueDayToScopes(specific, [scopes[0].id], 31).specificDays, {});
  const source = financial();
  assert.match(source, /Aplicar a todas/);
  assert.match(source, /Só é aplicado quando carregar no botão/);
  assert.doesNotMatch(wizard(), /applyDueDayToScopes\(current, pricingRules[\s\S]{0,80}useEffect/);
});

test("impact shows current to new per scope and replaced common policy", () => {
  const selection = { mode: "common" as const, commonDay: 15, specificDays: {} };
  const impact = buildDueImpact(scopes, selection, {
    status: "loaded",
    commonDay: 5,
    currentDayByScopeId: {},
    existingRuleCount: 2,
  });
  assert.deepEqual(impact.commonPolicyReplaced, { currentDay: 5, newDay: 15 });
  assert.deepEqual(
    impact.lines.map((line) => [line.currentDay, line.newDay, line.changes]),
    [[5, 15, true], [5, 15, true]],
  );
  assert.equal(impact.requiresConfirmation, true);

  const specific = {
    mode: "specific" as const,
    commonDay: null,
    specificDays: { [scopes[0].id]: 5, [scopes[1].id]: 20 },
  };
  const specificImpact = buildDueImpact(scopes, specific, {
    status: "loaded",
    commonDay: null,
    currentDayByScopeId: { [scopes[0].id]: 5, [scopes[1].id]: 10 },
    existingRuleCount: 2,
  });
  assert.equal(specificImpact.commonPolicyReplaced, null);
  assert.deepEqual(specificImpact.lines.map((line) => line.changes), [false, true]);
  assert.equal(specificImpact.requiresConfirmation, true);

  const unchanged = buildDueImpact(scopes, { ...selection, commonDay: 5 }, {
    status: "loaded", commonDay: 5, currentDayByScopeId: {}, existingRuleCount: 2,
  });
  assert.equal(unchanged.requiresConfirmation, false);
});

test("unavailable existing data is honest and confirmation is signature-bound", () => {
  const selection = { mode: "common" as const, commonDay: 15, specificDays: {} };
  for (const status of ["loading", "unavailable"] as const) {
    const impact = buildDueImpact(scopes, selection, { status });
    assert.deepEqual(impact.lines, []);
    assert.equal(impact.requiresConfirmation, false);
  }
  assert.match(financial(), /Não foi possível verificar o vencimento actual/);
  assert.match(financial(), /Cancelar não altera o que está guardado/);
  const source = wizard();
  assert.match(source, /confirmDueReplacement/);
  assert.match(source, /if \(!\(await confirmDueReplacement\(\)\)\) return;/);
  assert.notEqual(
    dueSelectionSignature(scopes, selection),
    dueSelectionSignature(scopes, { ...selection, commonDay: 16 }),
  );
});

test("specific distinct days now conclude through the atomic contract", () => {
  const distinct = {
    mode: "specific" as const, commonDay: null,
    specificDays: { [scopes[0].id]: 5, [scopes[1].id]: 15 },
  };
  assert.deepEqual(dueSelectionRecordableNow(scopes, distinct, null), {
    recordable: true, finalizeDay: null,
  });
  // Replacing an active common policy is allowed after impact confirmation.
  assert.equal(dueSelectionRecordableNow(scopes, distinct, 5).recordable, true);
  const uniform = { ...distinct, specificDays: { [scopes[0].id]: 15, [scopes[1].id]: 15 } };
  assert.deepEqual(dueSelectionRecordableNow(scopes, uniform, null), {
    recordable: true, finalizeDay: null,
  });
  assert.deepEqual(
    dueSelectionRecordableNow(scopes, { mode: "common", commonDay: 5, specificDays: {} }, 10),
    { recordable: true, finalizeDay: 5 },
  );
  assert.equal(
    dueSelectionRecordableNow(scopes, { mode: null, commonDay: null, specificDays: {} }, null).recordable,
    false,
  );
  // The atomic payload is what the wizard sends, in one finalize call.
  assert.match(wizard(), /buildOnboardingFinancePayload\(/);
  assert.match(wizard(), /JSON\.stringify\(\{\.\.\.request, finance\}\)/);
  assert.doesNotMatch(wizard(), /pricingRules,\s*\n\s*turnos,/);
});

test("finance success requires atomic confirmation; unavailable contract blocks honestly", () => {
  assert.equal(onboardingFinanceConfirmed({ ok: true, finance: { ok: true } }), true);
  assert.equal(onboardingFinanceConfirmed({ ok: true, summary: { finance: { ok: true } } }), true);
  assert.equal(onboardingFinanceConfirmed({ ok: true, summary: {} }), false);
  assert.equal(onboardingFinanceConfirmed({ ok: false, finance: { ok: true } }), false);
  assert.equal(onboardingFinanceConfirmed(null), false);
  assert.match(onboardingFinanceErrorMessage("ONBOARDING_FINANCE_UNAVAILABLE"), /ainda não está disponível/);
  assert.match(onboardingFinanceErrorMessage("TUITION_DUE_STALE"), /mudaram/);
  assert.match(wizard(), /onboardingFinanceConfirmed\(json\)/);
});

test("transactional payload builder covers common, specific, CAS and idempotency", () => {
  const base = {
    idempotencyKey: "onboarding-123",
    anoLetivo: 2026,
    sessionId: "session-1",
    prices: scopes.map((scope) => ({
      cursoNome: scope.cursoNome, classeNome: scope.classeNome,
      valorMatricula: 5000, valorMensalidade: 15000,
    })),
    scopes,
    expectedCommonDay: 5,
    expectedRules: [{ id: "rule-1", updated_at: "2026-01-01T00:00:00Z" }],
  };
  assert.deepEqual(
    buildOnboardingFinancePayload({
      ...base, selection: { mode: "common", commonDay: 15, specificDays: {} },
    }).due,
    { mode: "common", common_day: 15 },
  );
  const specific = buildOnboardingFinancePayload({
    ...base,
    selection: {
      mode: "specific", commonDay: null,
      specificDays: { [scopes[0].id]: 5, [scopes[1].id]: 15 },
    },
  });
  assert.deepEqual(specific.due, {
    mode: "specific",
    scopes: [
      { cursoNome: "Geral", classeNome: "7ª Classe", dia_vencimento: 5 },
      { cursoNome: "Informática", classeNome: "10ª Classe", dia_vencimento: 15 },
    ],
  });
  assert.equal(specific.idempotency_key, "onboarding-123");
  assert.deepEqual(specific.expected, {
    common_day: 5,
    rules: [{ id: "rule-1", updated_at: "2026-01-01T00:00:00Z" }],
  });
  assert.throws(() => buildOnboardingFinancePayload({
    ...base, selection: { mode: "specific", commonDay: null, specificDays: { [scopes[0].id]: 5 } },
  }), /Seleccione o dia/);
  assert.throws(() => buildOnboardingFinancePayload({
    ...base, selection: { mode: "common", commonDay: 29, specificDays: {} },
  }), /Seleccione o dia/);
  assert.throws(() => buildOnboardingFinancePayload({
    ...base, idempotencyKey: " ",
    selection: { mode: "common", commonDay: 15, specificDays: {} },
  }), /idempotência/);
});

test("onboarding due UI has no silent day-10 fallback anywhere", () => {
  for (const source of [
    wizard(),
    financial(),
    read("components/escola/onboarding/academicSetupTypes.ts"),
    read("components/financeiro/DueDaySelect.tsx"),
    read("lib/financeiro/onboarding-due.ts"),
  ]) {
    assert.doesNotMatch(source, /\|\|\s*10\b/);
    assert.doesNotMatch(source, /\?\?\s*10\b/);
    assert.doesNotMatch(source, /useState<number>\((5|10)\)/);
  }
  assert.match(wizard(), /mode: null,\s+commonDay: null,\s+specificDays: \{\}/);
  assert.match(financial(), /name="onboarding-due-mode"/);
  assert.match(financial(), /Dia de vencimento de cada classe e curso/);
  assert.match(read("components/financeiro/DueDaySelect.tsx"), /Seleccione o dia/);
  assert.match(read("components/financeiro/DueDaySelect.tsx"), /Array\.from\(\{ length: 28 \}/);
  assert.match(read("components/financeiro/DueDaySelect.tsx"), /min-h-11/);
  assert.match(read("components/financeiro/DueDaySelect.tsx"), /aria-describedby/);
});

test("onboarding never promises automatic invoice generation", () => {
  assert.doesNotMatch(financial(), /geradas automaticamente/);
  assert.doesNotMatch(financial(), /cobrança automática/);
  assert.match(financial(), /quando as mensalidades forem geradas no Financeiro/);
});

test("single atomic finalize: no second common-due activation call", () => {
  const source = wizard();
  assert.doesNotMatch(source, /applyCommonDuePolicy/);
  assert.doesNotMatch(source, /collection_policy: true/);
  assert.doesNotMatch(source, /saveFinanceiroPriceRule/);
  assert.doesNotMatch(source, /Preços guardados; vencimento comum por activar/);
  // CAS snapshot is read before the single finalize and sent as expected.
  assert.match(source, /fetchTuitionDuePolicy/);
  assert.match(source, /fetchCompleteFinanceiroPriceRows/);
  assert.match(source, /expectedCommonDay: expected\.common_day/);
  assert.match(source, /expectedRules: expected\.rules/);
  const generate = source.slice(source.indexOf("const handleGenerateTurmas"));
  assert.equal(generate.split("onboarding/core/finalize").length - 1, 1);
  assert.ok(generate.indexOf("buildOnboardingFinancePayload") < generate.indexOf("onboarding/core/finalize"));
  const submit = generate.slice(0, generate.indexOf("const refreshSetupGuide"));
  assert.doesNotMatch(submit,/fetchTuitionDuePolicy|fetchCompleteFinanceiroPriceRows/);
  assert.match(submit,/body: financeAttemptRef\.current\.body/);
  assert.ok(generate.indexOf("onboardingFinanceConfirmed(json)") > generate.indexOf("onboarding/core/finalize"));
});

test("class capacity is explicit: suggested 70 visible, never presumed", () => {
  const source = wizard();
  assert.match(source, /ClassCapacityField value=\{generationCapacity\}/);
  assert.match(source, /useState\(""\)/);
  assert.match(source, /parseClassCapacity\(generationCapacity\)/);
  assert.match(source, /capacidadeMaxima,/);
  const field = read("components/academico/ClassCapacityField.tsx");
  assert.match(field, /SUGGESTED_CLASS_CAPACITY/);
  assert.match(field, /Usar \{SUGGESTED_CLASS_CAPACITY\}/);
  assert.match(field, /min-h-11/);
  const capacity = read("lib/academico/class-capacity.ts");
  assert.match(capacity, /SUGGESTED_CLASS_CAPACITY = 70/);
  assert.match(capacity, />=1&&n<=80/);
});

test("dead price clients are absent and the old route stays a redirect", () => {
  for (const path of [
    "src/components/financeiro/TabelasMensalidadeClient.tsx",
    "src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/PrecosClient.tsx",
    "src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/usePrecosLogic.ts",
    "src/app/escola/[id]/(portal)/financeiro/configuracoes/precos/page.tsx",
  ]) {
    assert.equal(existsSync(path), false, path);
  }
  const config = readFileSync("next.config.ts", "utf8");
  assert.match(config, /source: "\/escola\/:id\/financeiro\/configuracoes\/precos", destination: "\/escola\/:id\/financeiro\/tabelas-mensalidade"/);
});

test("reviewed CAS snapshot cannot be substituted or cross-context",()=>{
 const snapshot={status:"loaded" as const,commonDay:5,currentDayByScopeId:{},existingRuleCount:1,context:"school:session:2026",expectedRules:[{id:"r",updated_at:"2026-01-01T00:00:00Z"}]};
 const expected=reviewedFinanceExpectation(snapshot,snapshot.context);
 assert.deepEqual(expected,{common_day:5,rules:snapshot.expectedRules});
 assert.notEqual(expected.rules,snapshot.expectedRules);
 assert.throws(()=>reviewedFinanceExpectation(snapshot,"other:session:2026"));
 assert.throws(()=>reviewedFinanceExpectation({...snapshot,expectedRules:[]},snapshot.context));
 assert.throws(()=>reviewedFinanceExpectation({status:"unavailable"},snapshot.context));
});
