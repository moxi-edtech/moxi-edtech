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

test("as buscas do portal não apresentam selector de número interno", () => {
  const read = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
  const shared = read("components/escola-admin/AlunosListClient.tsx");
  for (const page of [
    "app/escola/[id]/(portal)/secretaria/(portal-secretaria)/alunos/page.tsx",
    "app/escola/[id]/direccao/page.tsx",
  ]) {
    assert.match(read(page), /import AlunosListClient from "@\/components\/escola-admin\/AlunosListClient"/);
    assert.match(read(page), /<AlunosListClient\b/);
  }
  for (const component of [
    "components/escola-admin/AlunosListClient.tsx",
    "components/secretaria/AlunosListClient.tsx",
    "components/secretaria/AlunosSecretariaPage.tsx",
    "components/CommandPalette.tsx",
    "components/GlobalSearch.tsx",
  ]) {
    assert.doesNotMatch(read(component), /StudentSearchModeToggle|Número KLASSE…/);
  }
  assert.match(shared, /placeholder="Nome ou processo da escola…"/);
  assert.match(shared, /value=\{q\}/);
  assert.match(shared, /searchParams\.set\("q", debouncedQ\.trim\(\)\)/);
  assert.match(shared, /loading \|\| changingSearchMode/);
});

test("student search release keeps the private-reader attestation in the same transaction", () => {
  const sql = readFileSync(new URL("../../../../supabase/ops/candidates/student_search_separate_identifiers_v1.sql", import.meta.url), "utf8");
  assert.equal((sql.match(/^COMMIT;$/gm) ?? []).length, 1);
  assert.match(sql, /END \$student_process\$;[\s\S]*DO \$student_search_attestation\$/);
  assert.match(sql, /reader_fingerprint IS DISTINCT FROM reviewed/);
  assert.match(sql, /pedagogical_read_boundary_ready\(\) IS DISTINCT FROM true/);
  assert.match(sql, /END \$student_search_attestation\$;\s*COMMIT;\s*$/);
});
