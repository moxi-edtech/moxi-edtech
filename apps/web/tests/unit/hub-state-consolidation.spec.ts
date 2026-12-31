import assert from "node:assert/strict";
import test from "node:test";
import { schoolStatusFindings, type OperationalReadiness } from "../../src/lib/setupStateContract";
import {
  LIMIT_CLASSIFICATIONS,
  SURFACE_ROLES,
  classifyAdvisoryFinding,
  classifyMandatoryFinding,
  deriveModulePendencyStates,
  derivePendencyPresentation,
  limitClassification,
  moduleIdForFinding,
  previewNeedsConfirmation,
  queuePreview,
  resolveEditableSuggestion,
} from "../../src/lib/config/hubStateConsolidation";

const readiness = (blockers: OperationalReadiness["blockers"]): OperationalReadiness => ({
  ok: true,
  ano_letivo: 2026,
  summary: { operational_ok: blockers?.length === 0, academico_ok: true, financeiro_ok: true, equipe_ok: true, horarios_ok: true, portais_ok: true },
  blockers,
});

test("hub counts equal Estado counts for the same snapshot", () => {
  const blockers = [
    { code: "FINANCE_PRICING_MISSING", title: "Propinas", severity: "high" },
    { code: "ACADEMIC_ROOMS_REVIEW", title: "Salas", severity: "low" },
    { code: "ASSESSMENT_REALIZATION_PENDING", title: "Avaliações", severity: "low" },
  ];
  const estado = schoolStatusFindings({}, [], readiness(blockers));
  const hub = derivePendencyPresentation({ blockers: [], readiness: readiness(blockers) });
  assert.equal(hub.counts.obrigatorio, estado.pending.length);
  assert.equal(hub.counts.sugestao, estado.advisory.length);
  assert.equal(hub.counts.acompanhamento, estado.academic.length);
  assert.equal(hub.ready, false);
});

test("permission denied is visibility, never a mandatory pendency", () => {
  const p = derivePendencyPresentation({ readiness: readiness([]), feeVisibility: "denied" });
  assert.equal(p.counts.obrigatorio, 0);
  assert.equal(p.counts.visibilidade, 1);
  assert.equal(p.ready, true);
});

test("unavailable or unverified never renders ready", () => {
  assert.equal(derivePendencyPresentation({ readiness: null }).ready, false);
  assert.equal(derivePendencyPresentation({ readiness: readiness([]), feeVisibility: "unavailable" }).ready, false);
  assert.equal(derivePendencyPresentation({ readiness: readiness([]), readOnly: true }).headline, "Ano lectivo em consulta");
  assert.equal(derivePendencyPresentation({ readiness: readiness([]) }).headline, "Escola pronta a funcionar");
});

test("module cards derive real state; undiagnosed modules never claim ready", () => {
  const p = derivePendencyPresentation({
    readiness: readiness([{ code: "FINANCE_IBAN_MISSING", title: "IBAN" }, { code: "ACADEMIC_ROOMS_REVIEW", title: "Salas" }]),
  });
  const states = deriveModulePendencyStates(p);
  assert.equal(states.identidade.status, "pendente");
  assert.equal(states.turmas.status, "sugestao");
  assert.equal(states.sistema.label, "1 por resolver");
  assert.equal(states.assinatura.status, "sem-diagnostico");
  assert.equal(moduleIdForFinding("FINANCE_CONFIG_MISSING"), "mensalidades");
  assert.equal(moduleIdForFinding("UNKNOWN_CODE"), null);
});

test("preview confirmation only for consequential changes", () => {
  assert.equal(previewNeedsConfirmation([{ label: "Dia", before: "5", after: "10", consequential: true }]), true);
  assert.equal(previewNeedsConfirmation([{ label: "Dia", before: "10", after: "10", consequential: true }]), false);
  assert.equal(previewNeedsConfirmation([{ label: "Nome", before: "A", after: "B" }]), false);
  const rows = queuePreview(derivePendencyPresentation({ readiness: readiness([{ code: "FINANCE_IBAN_MISSING", title: "IBAN" }]) }));
  assert.equal(rows.length, 1);
  assert.match(rows[0].after, /reverificação/);
});

test("roles are explicit and distinct: hub configures, estado diagnoses, assist resolves", () => {
  assert.equal(SURFACE_ROLES.hub.verb, "configurar");
  assert.equal(SURFACE_ROLES.estado.verb, "diagnosticar");
  assert.equal(SURFACE_ROLES.assist.verb, "resolver");
  assert.match(SURFACE_ROLES.hub.purpose, /Configura/);
  assert.match(SURFACE_ROLES.estado.purpose, /o que falta e porquê/);
  assert.match(SURFACE_ROLES.estado.purpose, /sem edição duplicada/);
  assert.match(SURFACE_ROLES.assist.purpose, /sem sair do contexto/);
  const verbs = new Set(Object.values(SURFACE_ROLES).map((role) => role.verb));
  assert.equal(verbs.size, 3);
});

test("advisory never blocks readiness and can be deferred", () => {
  // Server verdict operational_ok=true with only advisory findings present:
  // presentation must still say ready — suggestions are not pendencies.
  const advisoryOnly: OperationalReadiness = {
    ok: true,
    ano_letivo: 2026,
    summary: { operational_ok: true, academico_ok: true, financeiro_ok: true, equipe_ok: true, horarios_ok: true, portais_ok: true },
    blockers: [
      { code: "ACADEMIC_ROOMS_REVIEW", title: "Salas" },
      { code: "STUDENTS_MISSING", title: "Alunos" },
      { code: "ASSESSMENT_REALIZATION_PENDING", title: "Avaliações" },
    ],
  };
  const p = derivePendencyPresentation({ readiness: advisoryOnly });
  assert.equal(p.counts.obrigatorio, 0);
  assert.equal(p.ready, true);
  assert.equal(p.headline, "Escola pronta a funcionar");
  assert.ok(p.suggestions.length > 0);
  for (const suggestion of p.suggestions) {
    assert.equal(suggestion.blocksReadiness, false);
    assert.equal(suggestion.canDefer, true);
    assert.equal(suggestion.criterion, null);
  }
  const states = deriveModulePendencyStates(p);
  assert.equal(states.turmas.status, "sugestao");
  assert.match(states.turmas.label, /opcional/);
});

test("blocking only on data, security or mandatory academic grounds", () => {
  const cases: Array<[string, string]> = [
    ["FINANCE_PRICING_MISSING", "dados"],
    ["TEAM_ADMIN_MISSING", "seguranca"],
    ["PESOS_NOT_100", "regras-academicas"],
    ["ACADEMIC_CURRICULUM_UNPUBLISHED", "regras-academicas"],
  ];
  for (const [code, criterion] of cases) {
    const finding = classifyMandatoryFinding({ code, title: code });
    assert.equal(finding.disposition, "bloqueante");
    assert.equal(finding.criterion, criterion);
    assert.equal(finding.blocksReadiness, true);
    assert.equal(finding.canDefer, false);
    assert.ok(finding.reason.length > 10);
  }
  const advisory = classifyAdvisoryFinding({ code: "ACADEMIC_ROOMS_REVIEW", title: "Salas" });
  assert.equal(advisory.disposition, "sugestao");
  assert.equal(advisory.blocksReadiness, false);
});

test("mandatory without a registered ground is flagged, never silently reclassified", () => {
  const p = derivePendencyPresentation({
    readiness: readiness([{ code: "FUTURE_UNKNOWN_CODE", title: "Novo" }]),
  });
  assert.equal(p.counts.obrigatorio, 1);
  assert.equal(p.ready, false);
  assert.equal(p.unclassifiedMandatory.length, 1);
  assert.equal(p.blocking[0].disposition, "bloqueante-por-confirmar");
  assert.equal(p.blocking[0].criterion, null);
  assert.match(p.blocking[0].reason, /por registar/);
});

test("server not-operational with zero mandatory findings is a registered conflict, not fake ready", () => {
  const conflicted: OperationalReadiness = {
    ok: true,
    ano_letivo: 2026,
    summary: { operational_ok: false, academico_ok: true, financeiro_ok: true, equipe_ok: true, horarios_ok: true, portais_ok: true },
    blockers: [{ code: "ACADEMIC_ROOMS_REVIEW", title: "Salas" }],
  };
  const p = derivePendencyPresentation({ readiness: conflicted });
  assert.equal(p.counts.obrigatorio, 0);
  assert.equal(p.operationalConflict, true);
  assert.equal(p.ready, false);
  assert.notEqual(p.headline, "Escola pronta a funcionar");
});

test("editable suggestion is never a silent default and never blocks a different choice", () => {
  const pending = resolveEditableSuggestion({ suggested: 70 });
  assert.equal(pending.state, "por-escolher");
  assert.equal(pending.value, null);
  const accepted = resolveEditableSuggestion({ suggested: 70, chosen: 70 });
  assert.equal(accepted.value, 70);
  assert.equal(accepted.edited, false);
  const changed = resolveEditableSuggestion({ suggested: 70, chosen: 45 });
  assert.equal(changed.value, 45);
  assert.equal(changed.edited, true);
  const dueDay = resolveEditableSuggestion({ suggested: 10, chosen: 25 });
  assert.equal(dueDay.value, 25);
});

test("bands and limits: suggestions editable, legal/integrity restrictions not editable with a reason", () => {
  for (const limit of LIMIT_CLASSIFICATIONS) {
    assert.ok(limit.reason.length > 10, limit.id);
    assert.ok(limit.owner.length > 0, limit.id);
    if (limit.kind === "sugestao-editavel") assert.equal(limit.editable, true, limit.id);
    else assert.equal(limit.editable, false, limit.id);
  }
  assert.equal(limitClassification("capacidade-turma")?.editable, true);
  assert.equal(limitClassification("dia-vencimento")?.editable, true);
  assert.equal(limitClassification("pesos-periodos")?.kind, "restricao-integridade");
  assert.equal(limitClassification("prazos-oficiais")?.kind, "restricao-legal");
  assert.match(limitClassification("ano-em-consulta")?.reason ?? "", /proteger os dados/);
  assert.equal(limitClassification("nao-existe"), null);
});

test("hub and Estado presentations are identical for the same snapshot, fees included", () => {
  const snapshot = {
    badges: { ano_letivo_ok: true, periodos_ok: true },
    blockers: [],
    readiness: readiness([
      { code: "FINANCE_IBAN_MISSING", title: "IBAN" },
      { code: "ACADEMIC_ROOMS_REVIEW", title: "Salas" },
    ]),
    feeVisibility: "ready" as const,
    feeSuggestionCount: 2,
  };
  const hub = derivePendencyPresentation(snapshot);
  const estado = derivePendencyPresentation(snapshot);
  assert.deepEqual(estado.counts, hub.counts);
  assert.equal(estado.headline, hub.headline);
  assert.equal(estado.ready, hub.ready);
  assert.equal(hub.counts.sugestao, 3);
  const denied = derivePendencyPresentation({ ...snapshot, feeVisibility: "denied", feeSuggestionCount: 0 });
  assert.equal(denied.counts.visibilidade, 1);
  assert.equal(denied.counts.obrigatorio, 1);
});
