import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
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

test("o selector existe na lista canónica da Secretaria e da Direcção Pedagógica", () => {
  const read = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
  const shared = read("components/escola-admin/AlunosListClient.tsx");
  for (const page of [
    "app/escola/[id]/(portal)/secretaria/(portal-secretaria)/alunos/page.tsx",
    "app/escola/[id]/direccao/page.tsx",
  ]) {
    assert.match(read(page), /import AlunosListClient from "@\/components\/escola-admin\/AlunosListClient"/);
    assert.match(read(page), /<AlunosListClient\b/);
  }
  assert.match(shared, /<StudentSearchModeToggle query=\{q\}/);
  assert.match(shared, /value=\{visibleQuery\}/);
  assert.match(shared, /searchParams\.set\("q", debouncedQ\.trim\(\)\)/);
  assert.match(shared, /loading \|\| changingSearchMode/);
});
