import assert from "node:assert/strict";
import test from "node:test";
import { reportSchema, responseContext, schoolParamFromPath } from "../../src/lib/support/report-contract";
const id = "ab123456-1234-4234-9234-ab1234567890";
test("captures only the allowlisted context", () => {
  assert.deepEqual(responseContext("secretaria.documents.list", { status: 503, headers: new Headers({ "X-Correlation-ID": id, Authorization: "secret" }) }), { operation: "secretaria.documents.list", status: 503, correlationId: id });
  assert.deepEqual(responseContext("page.load", { status: 500, headers: new Headers({ "X-Correlation-ID": "secret" }) }), { operation: "page.load", status: 500 });
});
test("rejects injected fields, malformed references and unbounded notes", () => {
  const base = { reportId: id, operation: "page.load" };
  assert.equal(reportSchema.safeParse(base).success, true);
  for (const extra of [{ reporter_id: id }, { schoolParam: "../other" }, { correlationId: "token" }, { operation: "raw/path" }, { note: "a".repeat(1001) }, { status: 200 }]) assert.equal(reportSchema.safeParse({ ...base, ...extra }).success, false);
});
test("extracts only school scope, never student identifiers or query strings", () => {
  assert.equal(schoolParamFromPath("/escola/zinga/secretaria/alunos/secret"), "zinga");
  assert.equal(schoolParamFromPath("/secretaria"), undefined);
});

test("only approved operation routes and methods are classified", async () => {
  const { supportOperationForPath } = await import("../../src/lib/support/report-contract");
  assert.equal(supportOperationForPath("/api/secretaria/matriculas/123/finalizar","POST"),"enrollment.finalize");
  assert.equal(supportOperationForPath("/api/escolas/123/turmas/456/atribuir-professor","POST"),"teacher.assignment");
  assert.equal(supportOperationForPath("/api/secretaria/balcao/pagamentos","POST"),"balcao.payment");
  assert.equal(supportOperationForPath("/api/professor/notas","POST"),"grades.save");
  assert.equal(supportOperationForPath("/api/secretaria/documentos/emitir","POST"),"documents.issue");
  assert.equal(supportOperationForPath("/api/secretaria/documentos/emitidos","GET"),"secretaria.documents.list");
  assert.equal(supportOperationForPath("/api/secretaria/balcao/pagamentos","GET"),null);
  assert.equal(supportOperationForPath("/api/support/reports","POST"),null);
});

test("manual and contextual reports have distinct required fields in one contract", () => {
  const manual = { reportId:id, operation:"manual",category:"alunos",subject:"Aluno duplicado",note:"Dois registos do aluno" };
  assert.equal(reportSchema.safeParse(manual).success,true);
  assert.equal(reportSchema.safeParse({...manual,subject:" "}).success,false);
  assert.equal(reportSchema.safeParse({...manual,note:" "}).success,false);
  assert.equal(reportSchema.safeParse({...manual,category:"invalid"}).success,false);
  assert.equal(reportSchema.safeParse({...manual,correlationId:id}).success,false);
  assert.equal(reportSchema.safeParse({...manual,status:500}).success,false);
  assert.equal(reportSchema.safeParse({reportId:id,operation:"page.load"}).success,true);
  assert.equal(reportSchema.safeParse({reportId:id,operation:"grades.save",correlationId:id,status:503}).success,true);
  assert.equal(reportSchema.safeParse({reportId:id,operation:"grades.save",subject:"Outro problema"}).success,false);
});
