import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { studentAccessState } from "../../src/lib/student-integrity/access-state.ts";
const row = { acesso_liberado: true, usuario_auth_id: "synthetic-user", profile_id: "synthetic-user" };
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("provisioned account is not evidence of a login", () => {
  assert.deepEqual(studentAccessState(row, { last_login: null }), {
    conta_provisionada: true, first_login_state: "not_signed_in", last_login: null,
  });
  assert.equal(studentAccessState(row, { last_login: "2026-12-11T10:00:00Z" }).first_login_state, "signed_in");
  assert.equal(studentAccessState(row, undefined).first_login_state, "unknown");
});
test("unbound, unreleased and conflicting identities cannot be displayed as confirmed accounts", () => {
  for (const candidate of [
    {...row, profile_id: null}, {...row, usuario_auth_id: null},
    {...row, profile_id: "other"}, {...row, acesso_liberado: false},
  ]) {
    assert.equal(studentAccessState(candidate, { last_login: "2026-12-11T10:00:00Z" }).conta_provisionada, false);
    assert.equal(studentAccessState(candidate, { last_login: null }).first_login_state, "unknown");
  }
});
test("list uses authenticated tenant-scoped batch lookup, no profile timestamp or identity IDs in output", () => {
  const route = read("../../src/app/api/secretaria/alunos/gestao-acessos/route.ts");
  assert.match(route, /rpc\("klasse_auth_session_live"\)/);
  assert.match(route, /rpc\("tenant_profiles_by_ids", \{ p_user_ids: ids.slice\(i, i \+ 100\)/);
  assert.doesNotMatch(route, /profile\?\.updated_at/);
  assert.match(route, /map\(\(\{ usuario_auth_id, profile_id, \.\.\.row \}/);
});
test("explicit recovery reuses authorized canonical writer, returns partial successes and private credentials", () => {
  const route = read("../../src/app/api/secretaria/alunos/gerir-acesso/route.ts");
  assert.match(route, /requireRoleInSchool/);
  assert.match(route, /userId !== aluno.profile_id/);
  assert.match(route, /provisionStudentAccessForOperator\(s, user.id, escolaId, id, true, userId\)/);
  assert.doesNotMatch(route, /callAuthAdminJob|sendMail\(/);
  assert.match(route, /status: falhas.length \? 207 : 200/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  const ui = read("../../src/components/secretaria/AcessoPortalManager.tsx");
  assert.match(ui, /window.confirm/);
  assert.match(ui, /actionInFlight.current/);
  assert.match(ui, /Primeiro login pendente/);
  assert.match(ui, /Redefinir senha e imprimir/);
});
