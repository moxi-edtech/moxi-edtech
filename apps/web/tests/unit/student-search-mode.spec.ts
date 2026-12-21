import assert from "node:assert/strict";
import test from "node:test";
import { isKlasseStudentSearch, studentSearchQuery, studentSearchValue } from "../../src/lib/alunos/student-search-mode";

test("a pesquisa padrão mantém nome e processo da escola sem marcador interno", () => {
  assert.equal(studentSearchQuery("004001", false), "004001");
  assert.equal(studentSearchQuery("Ana Silva", false), "Ana Silva");
  assert.equal(isKlasseStudentSearch("004001"), false);
});

test("o modo KLASSE é explícito e volta ao padrão sem perder o número", () => {
  const explicit = studentSearchQuery("004001", true);
  assert.equal(explicit, "KLASSE: 004001");
  assert.equal(isKlasseStudentSearch(explicit), true);
  assert.equal(studentSearchQuery(explicit, true), explicit);
  assert.equal(studentSearchQuery(studentSearchValue(explicit), false), "004001");
  assert.equal(studentSearchValue(studentSearchQuery("", true)), "");
});
