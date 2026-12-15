import assert from "node:assert/strict";
import test from "node:test";
import { schoolStatusFindings, type OperationalReadiness } from "../../src/lib/setupStateContract";
import {
  deriveModulePendencyStates,
  derivePendencyPresentation,
  moduleIdForFinding,
  previewNeedsConfirmation,
  queuePreview,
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
  assert.equal(moduleIdForFinding("FINANCE_CONFIG_MISSING"), "financeiro");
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
