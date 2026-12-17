import assert from "node:assert/strict";
import { test } from "node:test";
import { reportSchema } from "../../src/lib/super-admin/operational-report";
import { operationDiagnostics } from "../../src/lib/command-center/operation-failure";

test("MRR indisponível e coorte vazia são estados diferentes", () => {
  const billing = (mrr: unknown) => reportSchema.safeParse({ section: "billing", data: { mrr, schools: 0, conflicts: 0, received: 0, receiptConflicts:0, activeContracts:0, pendingContracts:0, overdueContracts:0, invalidActiveContracts:0, duplicateActiveSchools:0 } });
  assert.equal(billing(null).success, true);
  assert.equal(billing(0).success, true);
  assert.equal(billing("0").success, false);
  assert.equal(billing(NaN).success, false);
  assert.equal(reportSchema.safeParse({ section: "usage", data: { visits: 4 } }).success, false);
  assert.equal(reportSchema.safeParse({ section: "academic", data: { total: 0, items: [] } }).success, true);
});

test("a falha da mutação associa escola autorizada, fase e resposta ao mesmo pedido", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const trace = operationDiagnostics("balcao.reconciliation");
  const escola = "00000000-0000-4000-8000-000000000001";
  trace.authorized(escola);
  const response = trace.failure({ code: "23505", details: "informação privada" }, "finalization", 409, "Não foi possível concluir.", "RECONCILIATION_FAILED");
  const body = await response.json();
  const event = log.mock.calls[0].arguments[1];
  assert.equal(body.code, "RECONCILIATION_FAILED");
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("X-Correlation-ID"), event.requestId);
  assert.equal(body.requestId, event.requestId);
  assert.deepEqual([event.phase, event.school, event.code], ["finalization", escola, "23505"]);
  assert.match(response.headers.get("Server-Timing") ?? "", /^cc;dur=/);
  assert.doesNotMatch(JSON.stringify([event, body]), /informação privada/);
  assert.doesNotMatch(JSON.stringify(body), new RegExp(escola));
});
