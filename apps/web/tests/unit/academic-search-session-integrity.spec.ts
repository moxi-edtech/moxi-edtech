import assert from "node:assert/strict";
import test from "node:test";
import { academicReadError } from "../../src/lib/academic-year/read-error";
import { parseTurmaSearch } from "../../src/lib/ui/turma-search";

test("session revocation and password rotation are distinct from forbidden and empty result", () => {
  assert.equal(academicReadError({ code: "42501", message: "SESSION_REVOKED" })?.status, 401);
  assert.equal(academicReadError({ code: "42501", message: "PASSWORD_ROTATION_REQUIRED" })?.code, "PASSWORD_ROTATION_REQUIRED");
  assert.equal(academicReadError({ code: "42501", message: "forbidden" })?.status, 403);
  assert.equal(academicReadError({ code: "PGRST301" })?.status, 401);
  assert.equal(academicReadError({ code: "57014" }), null);
  assert.equal(academicReadError(null), null);
});

test("Portuguese class ordinal variants use the same safe search grammar", () => {
  for (const query of ["10ª Classe", "10.ª Classe", "10 º Classe"]) {
    assert.deepEqual(parseTurmaSearch(query), { value: "10ª Classe", valid: true });
  }
  assert.deepEqual(parseTurmaSearch("10ª Classe, (curso)"), { value: "10ª Classe curso", valid: true });
  assert.equal(parseTurmaSearch("a".repeat(81)).valid, false);
});
