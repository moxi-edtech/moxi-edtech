import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
test("resend dispatches the existing Auth job locally, with recipient reconciliation", () => {
  const route = read("app/api/super-admin/users/resend-invite/route.ts");
  assert.match(route, /isSuperAdminRole\(currentRole\)/);
  assert.match(route, /callAuthAdminJob\(request, "getUserById", \{ userId \}, dispatchAuthAdminJob\)/);
  assert.match(route, /actualEmail !== expectedEmail/);
  assert.match(route, /changed\?\.user\?\.id !== userId/);
  assert.match(route, /randomInt\(chars.length\)/);
  assert.doesNotMatch(route, /Math.random|\.from\("alunos"\)/);
  assert.match(route, /status: sent.ok \? 200 : 502/);
});
test("the UI requires affirmative submission and does not hide resend failures", () => {
  const ui = read("components/super-admin/UsuariosListClient.tsx");
  const handler = ui.slice(ui.indexOf("const handleResendInvite"), ui.indexOf("const filteredUsers"));
  assert.match(handler, /json\?\.ok !== true \|\| json\?\.emailStatus\?\.ok !== true/);
  assert.match(handler, /notifyError\(message\)/);
});
