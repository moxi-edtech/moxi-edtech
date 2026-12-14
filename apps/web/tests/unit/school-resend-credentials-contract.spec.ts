import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("../../src/app/api/escolas/[id]/usuarios/resend/route.ts", import.meta.url), "utf8");
const ui = readFileSync(new URL("../../src/app/escola/[id]/(portal)/professores/page.tsx", import.meta.url), "utf8");
test("school recovery uses exact account after live scoped authorization", () => {
  assert.match(route, /userId: z.string\(\).uuid\(\)/);
  assert.match(route, /klasse_auth_session_live/);
  assert.match(route, /klasse_password_rotation_status/);
  assert.match(route, /\.eq\('escola_id', access.escolaId\).eq\('user_id', userId\)/);
  assert.ok(route.indexOf("const access = await authorize()") < route.indexOf("'getUserById'"));
  assert.match(route, /'getUserById', \{ userId \}, dispatchAuthAdminJob/);
  assert.match(route, /account\?\.id !== userId/);
  assert.ok(route.indexOf("const revalidated = await authorize()") < route.indexOf("recovery.auth.resetPasswordForEmail"));
  assert.doesNotMatch(route, /callAuthAdminJob\(req, ['"](?:listUsers|inviteUserByEmail|generateLink|updateUserById)['"]/);
});
test("school recovery never reports delivery on a failed request", () => {
  assert.match(route, /if \(!accepted\) return sent\?\.error\?\.status === 429/);
  assert.match(route, /RECOVERY_NOT_CONFIRMED/);
  assert.match(route, /X-Correlation-ID/);
  assert.match(ui, /userId: prof.user_id, email: prof.email/);
  assert.match(ui, /Pedido de recuperação aceite/);
});
