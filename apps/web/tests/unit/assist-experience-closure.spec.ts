import assert from "node:assert/strict";
import test from "node:test";
import { assistResolutionFacts, assistResolutionProof } from "../../src/lib/assist-resolution-evidence";
import { parseAssistDeferral, assistDeferralKey } from "../../src/lib/assist-deferral-storage";
import { assistDurationBucket, createAssistSessionMetrics } from "../../src/lib/assistant/operational-assist-session";
import { assistAssignmentTarget, feeResolutionPolicy } from "../../src/lib/setupContextualResolution";

const readiness = (resolution: Record<string, unknown>, metrics: Record<string, number> = {}) => ({
  ok: true, ano_letivo: 2026, metrics,
  resolution: { session_id: "year", active: true, prices: [], ...resolution },
}) as never;

test("impact and evidence come from the authorized snapshot for non-price resolvers", () => {
  const teachers = assistResolutionFacts("teachers", "TEAM_TEACHERS_MISSING", readiness({
    teachers: { registered: 12, checks: [], classes: [{ id: "a", nome: "7ª A", missing: 2, conflicts: 0 }] },
  }));
  assert.match(teachers.impact?.scope ?? "", /1 turma/);
  assert.deepEqual(teachers.pendingLabels, ["7ª A"]);
  assert.ok(teachers.evidence.some(item => item.label === "Atribuições em falta" && item.value === "2"));

  const curriculum = assistResolutionFacts("curriculum", "NO_CURRICULO_PUBLISHED", readiness({
    curricula: [{ curso_id: "c", classe_id: "k", curso_nome: "Ciências", classe_nome: "10ª", turmas_count: 3, draft_version: 2 }],
  }));
  assert.match(curriculum.impact?.scope ?? "", /3 turmas/);
  assert.ok(curriculum.evidence.some(item => item.value === "Rascunho por publicar"));

  const banking = assistResolutionFacts("banking", "FINANCE_IBAN_MISSING", readiness({}));
  assert.ok(banking.evidence.every(item => !/AO\d/.test(item.value)), "never surface account identifiers");
});

test("before/after proof only compares the same session", () => {
  const before = readiness({ timetables: [
    { id: "1", nome: "7ª A", turno: "Manhã", disciplinas: 8, status: "rascunho", slots_ok: true },
    { id: "2", nome: "7ª B", turno: "Manhã", disciplinas: 8, status: "sem_horario", slots_ok: false },
  ] });
  const after = readiness({ timetables: [
    { id: "2", nome: "7ª B", turno: "Manhã", disciplinas: 8, status: "sem_horario", slots_ok: false },
  ] });
  const proof = assistResolutionProof("timetables", "HORARIOS_PUBLISH_MISSING", before, after);
  assert.deepEqual(proof.cleared, ["7ª A"]);
  assert.equal(proof.before, 2);
  assert.equal(proof.after, 1);
  const otherSession = readiness({ timetables: [] });
  (otherSession as { resolution: { session_id: string } }).resolution.session_id = "other";
  assert.deepEqual(assistResolutionProof("timetables", "HORARIOS_PUBLISH_MISSING", before, otherSession).cleared, []);
});

test("deferral envelope is scoped, expiring and strict", () => {
  const now = 1_000_000;
  assert.deepEqual(parseAssistDeferral(JSON.stringify({ version: 1, count: 2, until: now + 1000 }), now), { count: 2, until: now + 1000 });
  assert.equal(parseAssistDeferral(JSON.stringify({ version: 1, count: 2, until: now - 1 }), now), null);
  assert.equal(parseAssistDeferral(JSON.stringify({ version: 1, count: 9, until: now + 1000 }), now), null);
  assert.equal(parseAssistDeferral("not json", now), null);
  assert.notEqual(assistDeferralKey("a", "s", "y", "CODE"), assistDeferralKey("b", "s", "y", "CODE"));
});

test("metrics aggregate by closed dimensions and duration buckets, without identifiers", () => {
  const metrics = createAssistSessionMetrics();
  metrics.record("shown", undefined, { presentation: "ambient", source: "ambient" });
  metrics.record("deferred", undefined, { presentation: "ambient", source: "ambient" });
  metrics.record("opened", undefined, { presentation: "popover", kind: "fee-review", source: "radar" });
  metrics.record("verified", 45_000, { presentation: "popover", kind: "fee-review", source: "radar" });
  metrics.record("abandoned", undefined, { presentation: "workspace", kind: "teachers", source: "queue" });
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.aggregate.counts["verified:popover:fee-review:radar"], 1);
  assert.equal(snapshot.aggregate.durationBuckets["popover:fee-review:10-60s"], 1);
  assert.equal(assistDurationBucket(5_000), "<10s");
  assert.equal(assistDurationBucket(Number.NaN), null);
});

test("fee review maps to popover only in the unambiguous case; assignment target is derived from the code", () => {
  const review = { code: "rematricula-catalogo", title: "t", detail: "d", view: "catalogo", actionLabel: "Configurar" } as never;
  const facts = { offers: 4, matricula_zero: 0, confirmacao_zero: 0, confirmacao_sem_valor_proprio: 2, servico_rematricula: { valor_base: null } } as never;
  assert.equal(feeResolutionPolicy(review, facts, true).presentation, "popover");
  assert.equal(feeResolutionPolicy(review, facts, false).presentation, "workspace");
  assert.equal(assistAssignmentTarget("FINANCE_IBAN_MISSING"), "financeiro");
  assert.equal(assistAssignmentTarget("TEAM_TEACHERS_MISSING"), "secretaria");
  assert.equal(assistAssignmentTarget("HORARIOS_PUBLISH_MISSING"), "direcao");
  assert.equal(assistAssignmentTarget("UNKNOWN"), null);
});

test("assignment presentation does not offer unsupported setup aliases",()=>{
 for(const code of ["NO_ACTIVE_ANO_LETIVO","NO_AVALIACAO_MODEL","OFFERING_AMBIGUOUS","NO_CURRICULO_DRAFT","NO_TURMAS"])assert.equal(assistAssignmentTarget(code),null);
});
