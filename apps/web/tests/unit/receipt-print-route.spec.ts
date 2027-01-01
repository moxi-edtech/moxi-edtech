import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isFinanceiroReceiptPrintRequest } from "../../src/lib/auth/receipt-print-route.ts";

const receipt = "/secretaria/documentos/8c33eaea-8eb5-4c11-aa5b-4bc8c18cd09d/recibo/print";
test("operational receipt display admits Financeiro only on the exact print route", () => {
  for (const method of ["GET","HEAD"]) {
    assert.equal(isFinanceiroReceiptPrintRequest(receipt, method, "financeiro"), true);
    assert.equal(isFinanceiroReceiptPrintRequest(receipt + "/", method, "financeiro"), true);
  }
  for (const method of ["POST","PATCH","DELETE","OPTIONS"]) {
    assert.equal(isFinanceiroReceiptPrintRequest(receipt, method, "financeiro"), false);
  }
  for (const role of ["aluno","professor","secretaria","diretor","admin_financeiro",null,undefined]) {
    assert.equal(isFinanceiroReceiptPrintRequest(receipt,"GET",role),false);
  }
  for (const route of ["/secretaria", "/secretaria/documentos", "/secretaria/documentos/id/recibo/print",
    receipt.replace("/recibo/","/declaracao/"),receipt + "/extra",receipt + "?x=1",
    "/secretaria/documentos/../recibo/print","/api" + receipt,"/escola/outra" + receipt,receipt.replace("/secretaria/","/SECRETARIA/")]) {
    assert.equal(isFinanceiroReceiptPrintRequest(route,"GET","financeiro"),false,route);
  }
});
test("the route predicate is integrated after product and session checks", () => {
  const middleware = readFileSync(new URL("../../src/middleware.ts",import.meta.url),"utf8");
  assert.match(middleware,/if \(!portalRule\.roles\.includes\(String\(authContext\.role\)\) &&\s*!isFinanceiroReceiptPrintRequest\(pathname, request\.method, authContext\.role\)\)/);
  assert.ok(middleware.lastIndexOf("product_context_role_mismatch") < middleware.indexOf("!isFinanceiroReceiptPrintRequest(pathname"));
});
