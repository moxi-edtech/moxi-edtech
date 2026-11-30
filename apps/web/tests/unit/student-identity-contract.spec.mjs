import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const web = (path) => readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
const sql = (path) => readFileSync(new URL("../../../../supabase/migration_candidates/"+path,import.meta.url),"utf8");
test("registration rejects identity conflict before creating an account",()=>{
  const route=web("app/api/escolas/[id]/alunos/novo/route.ts");
  assert.ok(route.indexOf("student_identity_check_new")<route.indexOf("callAuthAdminJob(req, 'createUser'"));
  assert.doesNotMatch(route,/findUserByEmail/);
  assert.match(route,/\.from\('alunos'\)\s*\.insert\(insertPayload\)/);
});
test("admission and imports share SQL resolver and never recover an arbitrary student",()=>{
  const source=sql("student_identity_rpc_integration.sql");
  assert.match(source,/v_aluno_id := internal\.student_identity_resolve/);
  assert.match(source,/sa\.escola_id = p_escola_id/);
  assert.match(source,/auth\.uid\(\) IS NULL/);
  assert.doesNotMatch(source,/ORDER BY a\.created_at DESC NULLS LAST\s+LIMIT 1/);
  assert.match(web("app/api/secretaria/admissoes/convert/route.ts"),/IDENTITY_REVIEW_REQUIRED/);
  assert.doesNotMatch(web("app/api/migracao/alunos/importar/route.ts"),/findImportIdentityBlocks/);
});
test("central validates tenant and role and accepts no raw academic or financial writes",()=>{
  const route=web("app/api/secretaria/alunos/reconciliacao/route.ts");
  assert.match(route,/resolveEscolaIdForUser/);
  assert.match(route,/requireRoleInSchool/);
  assert.match(route,/operationId: uuid/);
  assert.match(route,/student_identity_archive/);
  assert.match(route,/student_identity_restore/);
  assert.doesNotMatch(route,/\.from\("alunos"\)\s*\.delete/);
});
test("archive is an explicit auditable reversible action with a hard dependency gate",()=>{
  const source=sql("student_identity_review.sql");
  assert.match(source,/cardinality\(internal\.student_identity_dependencies\(s\.id\)\)<>0/);
  assert.match(source,/student_identity_archive_events/);
  assert.match(source,/status=l\.prior_status/);
  assert.match(source,/FOR KEY SHARE/);
  assert.doesNotMatch(source,/DELETE FROM public\.alunos/);
});
