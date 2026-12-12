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
  assert.match(route,/profile.role !== 'professor'/);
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
  assert.equal(codes.length,13);
  assert.equal(new Set(codes).size,codes.length);
  assert.match(route,/TEACHER_PASSWORD_RESET_FAILED', \{ requestId, code, status \}/);
  assert.match(route,/'X-Correlation-ID': requestId/);
  assert.match(ui,/json\?\.requestId/);
  assert.doesNotMatch(route,/console\.(?:warn|error|log)\([^\n]*(?:tempPassword|senha_temp|updated\.error)/);
});
