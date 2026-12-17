import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
test("reset accepts a manual password, keeps an explicit rotation choice and defaults to safe", () => {
  const route = read("../../src/app/api/super-admin/users/reset-password/route.ts");
  const ui = read("../../src/components/super-admin/UsuariosListClient.tsx");
  assert.ok(route.includes("mustChange: z.boolean().default(true)"));
  assert.ok(route.includes("password_admin_assignment_required: mustChange"));
  assert.ok(route.indexOf("p_generation: null") < route.indexOf("updateUserById(userId"));
  assert.ok(route.includes("p_generation: generation"));
  assert.ok(route.includes("klasse_auth_session_live"));
  assert.ok(route.includes("klasse_password_rotation_status"));
  assert.ok(route.includes("private, no-store"));
  assert.ok(!route.includes("tempPassword: password"));
  assert.ok(ui.includes("crypto.getRandomValues"));
  assert.ok(!ui.includes("Math.random()"));
  assert.ok(ui.includes("onChange={e => setResetPassword(e.target.value)}"));
  assert.ok(ui.includes("setResetMustChange(true)"));
});
test("new DB generation is atomic with the hash write and session revocation", () => {
  const sql = read("../../../../supabase/ops/candidates/super_admin_password_assignment.sql");
  assert.match(sql,/deferrable initially deferred/);
  assert.ok(sql.includes("write_tx=pg_current_xact_id()"));
  assert.ok(sql.includes("case when required then null else clock_timestamp() end"));
  assert.ok(sql.includes("delete from auth.sessions where user_id=new.id"));
  assert.ok(sql.includes("delete from auth.one_time_tokens"));
  assert.ok(sql.includes("from public,anon,authenticated"));
});
