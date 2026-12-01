import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const web = path => readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
const sql = path => readFileSync(new URL("../../../../supabase/migration_candidates/"+path,import.meta.url),"utf8");
test("registration and its durable Auth event commit in one transaction",()=>{
 const route=web("app/api/escolas/[id]/alunos/novo/route.ts");
 const auth=sql("student_integrity_auth.sql");
 assert.match(route,/student_integrity_register/);
 assert.doesNotMatch(route,/callAuthAdminJob|findUserByEmail/);
 assert.match(auth,/INSERT INTO public\.alunos/);
 assert.match(auth,/INSERT INTO public\.outbox_events/);
 assert.match(auth,/INSERT INTO internal\.student_integrity_auth_requests/);
 assert.match(auth,/raw_app_meta_data->>'student_integrity_event_id'/);
 assert.match(auth,/GRANT EXECUTE ON FUNCTION public\.student_integrity_auth_context\(uuid\),public\.student_integrity_auth_bind\(uuid,uuid\) TO service_role/);
 const worker=web("app/api/jobs/outbox/route.ts");
 assert.match(worker,/processTopic\("auth_provision_student_registration"/);
 assert.match(worker,/student_integrity_auth_bind/);
 assert.match(sql("student_integrity_outbox_ownership.sql"),/event_type IN \('pagamento_registrado','nota_lancada','presenca_lancada','matricula_criada'\)/);
});
test("student edits have one database transaction and preserve Auth login email",()=>{
 const route=web("app/api/secretaria/alunos/[id]/route.ts");
 const edit=sql("student_integrity_atomic_edit.sql");
 assert.match(route,/rpc\('student_integrity_edit'/);
 assert.doesNotMatch(route,/\.from\('profiles'\)\.update/);
 assert.match(edit,/corrigir_nome_aluno_balcao/);
 assert.match(edit,/UPDATE public\.alunos/);
 assert.match(edit,/UPDATE public\.profiles/);
 assert.doesNotMatch(edit,/UPDATE public\.profiles[^;]*\bemail\s*=/);
});
test("school receives evidence only, with deduplicated requests and role scoped replies",()=>{
 const evidence=sql("student_integrity_evidence.sql");
 assert.match(evidence,/UNIQUE\(case_id,kind\)/);
 assert.match(evidence,/INSERT INTO public\.notifications/);
 assert.match(evidence,/identity_review_authorize/);
 assert.match(evidence,/user_has_role_in_school\(e\.escola_id/);
 assert.match(web("app/api/super-admin/integridade/evidencias/route.ts"),/requireSuperAdminRoute/);
 assert.match(web("app/api/secretaria/integridade/evidencia/route.ts"),/student_integrity_submit_evidence/);
 assert.doesNotMatch(evidence,/UPDATE public\.(notas|pagamentos|financeiro_ledger)/);
});
test("nonempty academic candidate retains enrollment identity and financial diagnosis does not mutate ledger",()=>{
 const academic=sql("student_integrity_academic_move.sql");
 assert.match(academic,/UPDATE public\.matriculas SET aluno_id=t\.id/);
 assert.match(academic,/IDENTITY_MOVE_POSTCONDITION/);
 assert.match(academic,/IDENTITY_MOVE_RESTORE_REQUIRED/);
 const financial=sql("student_integrity_financial_diagnosis.sql");
 assert.match(financial,/overlapping_competences/);
 assert.doesNotMatch(financial,/UPDATE public\.|DELETE FROM public\.|INSERT INTO public\./);
});
test("admission and import use canonical resolver",()=>{
 const source=sql("student_identity_rpc_integration.sql");
 assert.match(source,/internal\.resolve_student_identity/);
 assert.match(source,/IDENTITY_RPC_BASE_DRIFT/);
 assert.match(source,/1d5f64f0110257f9128af057cabbbaf2/);
 assert.match(source,/b0bfad84183a4e15e74c6a4cf0b64848/);
 assert.doesNotMatch(source,/CREATE\s+OR\s+REPLACE\s+FUNCTION/i);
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

test("student integrity shares the existing #525 write fence and error contract",()=>{
 const guard=sql("student_identity_guard.sql");
 assert.match(guard,/PERFORM internal\.archived_identity_fence\(p_escola_id\)/);
 assert.doesNotMatch(guard,/CREATE TABLE internal\.student_identity_write_fence/);
 const helper=web("lib/student-integrity/conflict-response.ts");
 assert.match(helper,/message === "STUDENT_IDENTITY_CONFLICT"/);
 assert.match(helper,/message === "ARCHIVED_STUDENT_IDENTITY_CONFLICT"/);
});

test("reviewed aliases affect resolution only, not the deployed write guards",()=>{
 const guard=sql("student_identity_guard.sql"), review=sql("student_identity_review.sql");
 assert.match(guard,/RETURN internal\.resolve_student_identity/);
 assert.doesNotMatch(guard,/CREATE TRIGGER|CREATE INDEX/);
 assert.match(review,/CREATE OR REPLACE FUNCTION internal\.resolve_student_identity/);
 assert.match(review,/IDENTITY_CANONICAL_RESOLVER_DRIFT/);
 assert.doesNotMatch(review,/CREATE OR REPLACE FUNCTION internal\.archived_identity_matches/);
 assert.match(review,/STUDENT_IDENTITY_CONFLICT/);
});
