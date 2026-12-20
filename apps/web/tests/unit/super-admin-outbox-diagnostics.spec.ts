import assert from "node:assert/strict";
import test from "node:test";
import { parseFailureFilters, describeOperation, describeFailure } from "../../src/lib/super-admin/outbox-diagnostics";
const now = Date.parse("2026-11-28T12:00:00Z");
const parse = (s: string) => parseFailureFilters(new URLSearchParams(s), now);
test("strict filters: global default, school and operation, time window and page boundaries", () => {
  assert.deepEqual(parse(""), { offset:0, schoolId:null, status:null, operation:null, since:null });
  assert.deepEqual(parse("offset=25&school=00000000-0000-4000-8000-000000000001&status=dead&operation=financeiro_recibo_pagamento&period=7d"), { offset:25,schoolId:"00000000-0000-4000-8000-000000000001", status:"dead",operation:"financeiro_recibo_pagamento",since:"2026-11-21T12:00:00.000Z" });
  for (const s of ["offset=-1","offset=1","offset=1e2","offset=100025","school=bad","school=","status=sent","operation=x,y","period=90d","status=dead&status=failed"]) assert.equal(parse(s),null,s);
  assert.equal(parse("operation=other")?.operation,"other");
});
test("operation and diagnostics never expose unknown event type or raw error text", () => {
  assert.equal(describeOperation("secretaria_expediente_email").module,"Secretaria");
  assert.equal(describeOperation("synthetic-secret").operation,"other");
  assert.doesNotMatch(JSON.stringify(describeOperation("synthetic-secret")),/synthetic-secret/);
  const error = describeFailure("financeiro_recibo_pagamento","dead","23503:synthetic-secret");
  assert.equal(error.cause,"Referência relacionada inválida · 23503");
  assert.doesNotMatch(JSON.stringify(error),/synthetic-secret/);
  assert.equal(describeFailure("financeiro_recibo_pagamento","dead","RECEIPT_PAYMENT_VOIDED").disposition,"business_block");
  assert.equal(describeFailure("auth_provision_student","failed","[object Object]").cause,null);
});
