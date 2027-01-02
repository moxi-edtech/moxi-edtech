import assert from "node:assert/strict";
import { test } from "node:test";
import { schoolNamePattern } from "../../src/lib/super-admin/school-name-pattern";

const finds = (term: string, name: string) => new RegExp(schoolNamePattern(term), "i").test(name);
test("a school is found with or without accents", () => {
  assert.ok(finds("colegio sao", "Colégio  São Pedro"));
  assert.ok(finds("COLÉGIO", "colegio Alfa"));
  assert.ok(finds("INSTITUTO TECNICO", "Instituto Técnico"));
  assert.ok(!finds("colegio beta", "Colégio Alfa"));
});
test("symbols are literal", () => {
  assert.ok(finds("n.º 12 (sede)", "Escola N.º 12 (Sede)"));
  assert.ok(!finds(".*", "Alfa"));
  assert.ok(!finds("%", "Alfa"));
  assert.ok(finds("a\\b", "a\\b"));
});
