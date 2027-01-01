import assert from "node:assert/strict";
import test from "node:test";
import { deferDashboardRead, exactCount, metricLabel, parseSchools, parsePaymentStatuses, sumCounts, parseOutboxSummary } from "../../src/lib/super-admin/global-metrics";

const school = (id: string, alunos_ativos: number) => ({ id, nome: "Escola sintética", plano: "essencial", onboarding_finalizado: false, progresso_onboarding: 0, alunos_ativos, turmas: 1, ultimo_acesso: null });

test("duas escolas, sem perda por limite ou duplicação", () => {
  const rows = [school("fixture-a", 5), school("fixture-b", 9)];
  const result = parseSchools(rows, 2);
  assert.ok(result);
  assert.equal(sumCounts(result.map(r => r.alunos_ativos)), 14);
  assert.equal(parseSchools(rows.slice(0, 1), 2), undefined);
  assert.equal(parseSchools([rows[0], rows[0]], 2), undefined);
  assert.equal(parseSchools([{ ...rows[0], alunos_ativos: null }], 1), undefined);
  assert.equal(parseSchools([], 0)?.length, 0);
  assert.equal(parseSchools([], undefined), undefined);
});

test("zero real é diferente de indisponível", () => {
  assert.equal(exactCount({ count: 0, error: null }), 0);
  assert.equal(exactCount({ count: null, error: null }), undefined);
  assert.equal(exactCount({ count: 0, error: { code: "42501" } }), undefined);
  assert.equal(exactCount({ count: -1, error: null }), undefined);
  assert.equal(metricLabel(0), "0");
  assert.equal(metricLabel(undefined), "—");
  assert.equal(sumCounts([Number.MAX_SAFE_INTEGER, 1]), undefined);
});

test("pagamentos consolidados de todas as linhas, sem estimativas", () => {
  const rows = [{ status: "pago", total: 2 }, { status: "pago", total: 3 }, { status: "pendente", total: 5 }];
  assert.deepEqual(parsePaymentStatuses(rows, 3), { pagamentos: [{ status: "pago", total: 5 }, { status: "pendente", total: 5 }], eficiencia: 50 });
  assert.equal(parsePaymentStatuses(rows, 4), undefined);
  assert.equal(parsePaymentStatuses([{ status: "pago", total: null }], 1), undefined);
  assert.equal(parsePaymentStatuses([], 0)?.eficiencia, undefined);
  assert.equal(parsePaymentStatuses([{ status: "pendente", total: 4 }], 1)?.eficiencia, 0);
});

test("outbox: complete valid summary or unavailable, never partial/fabricated zero", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const row = { status: "failed", total: 3, oldest: "2026-01-01T11:00:00Z" };
  assert.equal(parseOutboxSummary([row], now)?.failed.total, 3);
  assert.equal(parseOutboxSummary([row], now)?.failed.oldest_age_minutes, 60);
  assert.equal(parseOutboxSummary([row, row], now), undefined);
  assert.equal(parseOutboxSummary([{ ...row, total: null }], now), undefined);
  assert.equal(parseOutboxSummary([{ ...row, status: "unexpected" }], now), undefined);
  assert.equal(parseOutboxSummary([{ ...row, oldest: null }], now), undefined);
  assert.equal(Object.keys(parseOutboxSummary([], now) ?? {}).length, 0);
});


test("optional privileged dashboard reads fail independently when the service key is absent", async () => {
  const missingKey = () => { throw new Error("SUPABASE_SERVICE_ROLE_KEY missing"); };
  let authenticatedReads = 0;
  const settled = await Promise.allSettled([
    deferDashboardRead(missingKey),
    deferDashboardRead(missingKey),
    deferDashboardRead(() => { authenticatedReads++; return Promise.resolve({ data: [school("fixture-a", 5)] }); }),
    deferDashboardRead(missingKey),
    deferDashboardRead(() => { authenticatedReads++; return { data: { total: 1 } }; }),
    deferDashboardRead(async () => { throw new Error("OUTBOX_UNAVAILABLE"); }),
  ] as const);
  assert.deepEqual(settled.map(r => r.status), ["rejected", "rejected", "fulfilled", "rejected", "fulfilled", "rejected"]);
  assert.equal(authenticatedReads, 2);
  assert.equal(metricLabel(exactCount(undefined)), "—");
});
