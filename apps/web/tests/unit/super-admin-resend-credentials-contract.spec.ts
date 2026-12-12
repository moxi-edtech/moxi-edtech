import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("recovery validates existing Auth UUID and canonical recipient before requesting a link", () => {
  const route = read("app/api/super-admin/users/resend-invite/route.ts");
  assert.match(route, /isSuperAdminRole\(currentRole\)/);
  assert.match(route, /callAuthAdminJob\(request, "getUserById", \{ userId \}, dispatchAuthAdminJob\)/);
  assert.match(route, /actualEmail !== expectedEmail/);
  assert.match(route, /actualEmail !== email/);
  assert.match(route, /banned_until/);
  assert.match(route, /!escolaRow \|\| !membershipRow/);
  assert.match(route, /flowType: "implicit", persistSession: false/);
  assert.match(route, /recovery.auth.resetPasswordForEmail\(actualEmail, \{ redirectTo \}\)/);
  assert.match(route, /status: accepted \? 200 : rateLimited \? 429 : 502/);
  assert.match(route, /acao: "RESET_PASSWORD_SOLICITADO"/);
  assert.doesNotMatch(route, /updateUserById|generateLink|inviteUserByEmail|sendMail|tempPassword|senha_temp|\.from\("alunos"\)/);
});

test("legacy resend requests cannot regenerate or email a password", () => {
  const route = read("app/api/super-admin/users/resend-invite/route.ts");
  assert.match(route, /z.enum\(\["recovery", "credentials", "invite"\]\)/);
  assert.equal((route.match(/\.resetPasswordForEmail\(/g) ?? []).length, 1);
});

test("UI requests recovery and acknowledges submission, not delivery", () => {
  const ui = read("components/super-admin/UsuariosListClient.tsx");
  const handler = ui.slice(ui.indexOf("const handleResendInvite"), ui.indexOf("const filteredUsers"));
  assert.match(handler, /mode: "recovery"/);
  assert.match(handler, /json\?\.ok !== true \|\| json\?\.emailStatus\?\.ok !== true/);
  assert.match(handler, /A entrega ainda não está confirmada/);
  assert.match(handler, /notifyError\(message\)/);
  assert.match(ui, /"Enviar link"/);
});
