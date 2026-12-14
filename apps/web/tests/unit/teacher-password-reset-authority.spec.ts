import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
test("teacher reset is scoped to one school and uses the canonical atomic assignment",()=>{
  const route=read("../../src/app/api/escolas/[id]/professores/[profileId]/reset-password/route.ts");
  assert.match(route,/hasPermission\(normalizePapel\(raw\), 'editar_usuario'\)/);
  assert.match(route,/klasse_auth_session_live/);
  assert.match(route,/rotation.data\?\.required === false/);
  assert.match(route,/memberships.data\?\.length !== 1/);
  assert.match(route,/klasse_teacher_credentials_target_v1/);
  assert.match(route,/eligibility.data !== true/);
  assert.match(route,/\.eq\('profile_id',profileId\)/);
  assert.match(route,/actor.id === profileId/);
  assert.match(route,/password_admin_assignment_scope: 'teacher'/);
  assert.match(route,/password_admin_assignment_required: true/);
  assert.ok(route.indexOf("p_generation: null")<route.indexOf("updateUserById(profileId"));
  assert.ok(route.indexOf("p_generation: generation")<route.indexOf("senha_temp: tempPassword"));
  assert.doesNotMatch(route,/Math\.random|callAuthAdminJob|buildCredentialsEmail/);
  assert.match(route,/private, no-store/);
});
test("database rechecks the exact teacher and school authorization before issuing a new generation",()=>{
  const sql=read("../../../../supabase/ops/candidates/super_admin_password_assignment.sql");
  assert.match(sql,/elsif assignment_scope = 'teacher'/);
  assert.match(sql,/if not required then raise exception 'TEACHER_PASSWORD_ROTATION_REQUIRED'/);
  assert.match(sql,/e.user_id=actor and e.escola_id=school/);
  assert.match(sql,/p.role::text='professor' and p.escola_id=school/);
  assert.match(sql,/t.escola_id=school and t.profile_id=new.id/);
  assert.match(sql,/e.escola_id is distinct from school/);
  assert.match(sql,/write_tx=pg_current_xact_id\(\)/);
  assert.match(sql,/delete from auth.sessions where user_id=new.id/);
});
test("reset requires explicit confirmation and protects against duplicate clicks",()=>{
  const ui=read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  assert.match(ui,/if \(!prof \|\| resetFlight.current\) return/);
  assert.match(ui,/onConfirm=\{confirmTeacherPasswordReset\}/);
  assert.match(ui,/json.mustChange !== true/);
  assert.match(ui,/setLastCredentials\(\{ email: json.email, senha: json.senha_temp, escolaId \}\)/);
});

test("teacher reset failures expose a support reference without leaking credentials",()=>{
  const route=read("../../src/app/api/escolas/[id]/professores/[profileId]/reset-password/route.ts");
  const ui=read("../../src/app/escola/[id]/(portal)/professores/page.tsx");
  const codes=[...route.matchAll(/fail\(\d+, '(RESET_[A-Z_]+)'/g)].map(x=>x[1]);
  assert.equal(codes.length,16);
  assert.equal(new Set(codes).size,codes.length);
  assert.match(route,/TEACHER_PASSWORD_RESET_FAILED', \{ requestId, code, status \}/);
  assert.match(route,/'X-Correlation-ID': requestId/);
  assert.match(ui,/json\?\.requestId/);
  assert.doesNotMatch(route,/console\.(?:warn|error|log)\([^\n]*(?:tempPassword|senha_temp|updated\.error)/);
});

test("legacy teacher identity needs the incremental database proof before any credential mutation",()=>{
  const route=read("../../src/app/api/escolas/[id]/professores/[profileId]/reset-password/route.ts");
  const sql=read("../../../../supabase/ops/candidates/teacher_credentials_identity_v2.sql");
  const job=read("../../src/app/api/jobs/auth-admin/route.ts");
  const edit=read("../../src/app/api/escolas/[id]/professores/[profileId]/update/route.ts");
  assert.ok(route.indexOf("klasse_teacher_credentials_target_v1")<route.indexOf("updateUserById(profileId"));
  assert.match(sql,/SECURITY INVOKER/);
  assert.match(sql,/FROM PUBLIC,anon,authenticated/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.klasse_teacher_credentials_target_v1\(uuid,uuid\) TO service_role/);
  assert.match(sql,/p\.role::text IN \('professor','encarregado'\)/);
  assert.match(sql,/FROM public\.encarregados/);
  assert.match(sql,/FROM public\.alunos/);
  assert.match(sql,/FROM public\.escola_administradores/);
  assert.match(sql,/not public\.klasse_teacher_credentials_target_v1\(school,new\.id\)/);
  assert.match(sql,/delete from auth\.sessions where user_id=new\.id/);
  assert.match(sql,/TEACHER_CREDENTIALS_BASELINE_DRIFT/);
  assert.doesNotMatch(sql,/UPDATE public\.profiles SET[^;]*\brole\s*=/i);
  const emailJob=job.slice(job.indexOf('case "updateTeacherEmail"'),job.indexOf('case "schoolStaffLifecycle"'));
  assert.ok(emailJob.indexOf("klasse_teacher_credentials_target_v1")<emailJob.indexOf("updateUserById"));
  assert.equal((edit.match(/}, dispatchAuthAdminJob\)/g)||[]).length,1);
  assert.match(edit,/EMAIL_UPDATED_DETAILS_FAILED/);
  assert.doesNotMatch(edit,/email: previousEmail, expectedEmail: newEmail/);
});

test("teacher email writes use an Auth transaction receipt, never a blind mirror or rollback",()=>{
  const job=read("../../src/app/api/jobs/auth-admin/route.ts");
  const email=job.slice(job.indexOf('case "updateTeacherEmail"'),job.indexOf('case "schoolStaffLifecycle"'));
  const sql=read("../../../../supabase/ops/candidates/teacher_credentials_identity_v2.sql");
  assert.equal((email.match(/admin\.auth\.admin\.updateUserById\(/g)||[]).length,1);
  assert.match(email,/teacher_email_expected_hash: digest\(oldEmail\)/);
  assert.match(email,/teacher_email_desired_hash: digest\(newEmail\)/);
  assert.match(email,/receipt\.data === true/);
  assert.doesNotMatch(email,/\.update\(mirrorFields\)|rollbackErr/);
  assert.match(sql,/CREATE CONSTRAINT TRIGGER klasse_teacher_email_assignment_finish/);
  assert.match(sql,/DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql,/expected := lower\(trim\(OLD\.email\)\)/);
  assert.match(sql,/desired := lower\(trim\(u\.email\)\)/);
  assert.match(sql,/EMAIL_STALE/);
  assert.match(sql,/UPDATE public\.profiles SET email=desired/);
  assert.match(sql,/teacher_email_receipts/);
  assert.match(sql,/DELETE FROM auth\.sessions WHERE user_id=NEW\.id/);
});
