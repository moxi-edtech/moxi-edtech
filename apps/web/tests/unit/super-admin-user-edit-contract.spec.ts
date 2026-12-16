import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("email edit sends only changed fields and never resubmits an unchanged school or role", () => {
  const ui = source("components/super-admin/UsuariosListClient.tsx");
  const handler = ui.slice(ui.indexOf("const handleSave ="), ui.indexOf("const handleDelete ="));
  assert.match(handler, /const updates: Partial<Usuario> = \{\}/);
  assert.match(handler, /if \(nextSchool !== original.escola_id\)/);
  assert.match(handler, /nextPapel !== original.papel_escola/);
  assert.doesNotMatch(handler, /\.\.\.editForm/);
  assert.match(handler, /json\?\.ok !== true/);
  assert.match(handler, /notifyError\(message\)/);
  assert.match(handler, /\/api\/super-admin\/users\/list/);
});

test("the exact Auth UUID is reconciled through the existing guarded job before profile sync", () => {
  const route = source("app/api/super-admin/users/update/route.ts");
  assert.match(route, /isSuperAdminRole\(role\)/);
  assert.match(route, /callAuthAdminJob\(request, 'getUserById', \{ userId \}, dispatchAuthAdminJob\)/);
  assert.match(route, /actual\?\.user\?\.id !== userId/);
  assert.match(route, /actualEmail !== currentEmail && actualEmail !== nextEmail/);
  assert.match(route, /if \(actualEmail !== nextEmail\)/);
  assert.match(route, /changed\?\.user\?\.id !== userId/);
  assert.match(route, /persisted\?\.user_id !== userId/);
  assert.match(route, /persisted.email, persisted.email_real, persisted.email_auth/);
  assert.doesNotMatch(route, /'findUserByEmail'/);
});

test("local invocation retains the existing job token and HTTP fallback for other callers", () => {
  const helper = source("lib/auth-admin-job.ts");
  assert.match(helper, /if \(!token\)/);
  assert.match(helper, /"x-job-token": token/);
  assert.match(helper, /if \(dispatch\)/);
  assert.match(helper, /new Request\("http:\/\/localhost\/api\/jobs\/auth-admin"/);
  assert.match(helper, /return sendAuthAdminJob\(/);
  assert.match(helper, /!response.ok \|\| !data\?\.ok/);
  assert.doesNotMatch(helper, /new URL\(req\.url\)/);
});
