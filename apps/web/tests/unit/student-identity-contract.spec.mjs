import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const web = path => readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
const sql = path => readFileSync(new URL("../../../../supabase/migration_candidates/"+path,import.meta.url),"utf8");
test("registration reuses canonical student before creating external auth account",()=>{
 const route=web("app/api/escolas/[id]/alunos/novo/route.ts");
 assert.ok(route.indexOf("student_identity_check_new")<route.indexOf("callAuthAdminJob(req, 'createUser'"));
 assert.ok(route.indexOf("identityCheck.data?.reused")<route.indexOf("checkAlunoPlanLimit(s as any"));
 assert.doesNotMatch(route,/findUserByEmail/);
 assert.match(route,/\.from\('alunos'\)\s*\.insert\(insertPayload\)/);
});
test("admission and import use canonical resolver",()=>{
 const source=sql("student_identity_rpc_integration.sql");
 assert.match(source,/v_aluno_id := internal\.student_identity_resolve/);
 assert.match(source,/sa\.escola_id = p_escola_id/);
 assert.match(source,/auth\.uid\(\) IS NULL/);
 assert.doesNotMatch(source,/ORDER BY a\.created_at DESC NULLS LAST\s+LIMIT 1/);
 assert.match(web("app/api/secretaria/admissoes/convert/route.ts"),/identityConflictResponse/);
 assert.doesNotMatch(web("app/api/migracao/alunos/importar/route.ts"),/findImportIdentityBlocks/);
});
test("technical reconciliation is not an operational school task",()=>{
 assert.doesNotMatch(web("components/secretaria/AlunosSecretariaPage.tsx"),/StudentIdentityReviewModal|identityReviewOpen/);
 assert.equal(existsSync(new URL("../../src/app/api/secretaria/alunos/reconciliacao/route.ts",import.meta.url)),false);
 assert.match(web("app/api/super-admin/integridade/alunos/route.ts"),/requireSuperAdminRoute/);
 assert.match(web("app/super-admin/health/page.tsx"),/StudentIntegrityTab/);
 const helper=web("lib/student-integrity/conflict-response.ts");
 assert.match(helper,/student_integrity_report_block/);
 assert.match(helper,/if \(!error && typeof data === "string"\)/);
});
test("automatic archive remains internal, reversible, guarded and evidence-driven",()=>{
 const review=sql("student_identity_review.sql");
 const engine=sql("student_integrity_engine.sql");
 assert.match(review,/REVOKE ALL ON FUNCTION internal\.student_identity_archive/);
 assert.match(review,/status=l\.prior_status/);
 assert.match(review,/FOR KEY SHARE/);
 assert.match(engine,/cardinality\(internal\.student_identity_dependencies\(s\.id\)\)=0/);
 assert.match(engine,/identity_and_academic_evidence/);
 assert.match(engine,/restored_by_admin/);
 assert.match(engine,/FOR UPDATE SKIP LOCKED/);
 assert.doesNotMatch(review+engine,/DELETE FROM public\.alunos/);
 assert.match(sql("student_integrity_schedule.sql"),/cron\.schedule/);
});
