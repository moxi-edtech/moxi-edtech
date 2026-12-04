import assert from "node:assert/strict";
import test from "node:test";
import { reportSchema, responseContext, schoolParamFromPath } from "../../src/lib/support/report-contract";
const id = "ab123456-1234-4234-9234-ab1234567890";
test("captures only the allowlisted context", () => {
  assert.deepEqual(responseContext("secretaria.documents.list", { status: 503, headers: new Headers({ "X-Correlation-ID": id, Authorization: "secret" }) }), { operation: "secretaria.documents.list", status: 503, correlationId: id });
  assert.deepEqual(responseContext("page.load", { status: 500, headers: new Headers({ "X-Correlation-ID": "secret" }) }), { operation: "page.load", status: 500 });
});
test("rejects injected fields, malformed references and unbounded notes", () => {
  const base = { reportId: id, operation: "manual" };
  assert.equal(reportSchema.safeParse(base).success, true);
  for (const extra of [{ reporter_id: id }, { schoolParam: "../other" }, { correlationId: "token" }, { operation: "raw/path" }, { note: "a".repeat(1001) }, { status: 200 }]) assert.equal(reportSchema.safeParse({ ...base, ...extra }).success, false);
});
test("extracts only school scope, never student identifiers or query strings", () => {
  assert.equal(schoolParamFromPath("/escola/zinga/secretaria/alunos/secret"), "zinga");
  assert.equal(schoolParamFromPath("/secretaria"), undefined);
});
