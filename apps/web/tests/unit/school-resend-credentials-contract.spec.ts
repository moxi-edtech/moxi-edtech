import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isRecoveryRateLimited } from "../../src/lib/auth/recovery-fragment";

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
  assert.ok(route.indexOf("const revalidated = await authorize()") < route.indexOf("await requestPasswordRecovery("));
  assert.doesNotMatch(route, /callAuthAdminJob\(req, ['"](?:listUsers|inviteUserByEmail|generateLink|updateUserById)['"]/);
});
test("school recovery never reports delivery on a failed request", () => {
  assert.match(route, /const accepted = !!sent && !sent\.error/);
  assert.match(route, /const rateLimited = isRecoveryRateLimited\(sent\?\.error\)/);
  const guard = /if \(!accepted\) return rateLimited\s*\? fail\(429, 'RECOVERY_RATE_LIMITED', [^\n]+\)\s*: fail\(502, 'RECOVERY_NOT_CONFIRMED', [^\n]+\)/.exec(route);
  assert.ok(guard, "failed requests must return 429 or 502 before acknowledging acceptance");
  const success = route.indexOf("return respond({ ok: true, emailStatus:");
  assert.ok(success > guard.index, "success must come after the failure guard");
  assert.match(route, /X-Correlation-ID/);
  assert.match(ui, /userId: prof.user_id, email: prof.email/);
  const resend = ui.slice(ui.indexOf("const handleResendInvite"), ui.indexOf("const handleResetPassword"));
  const uiGuard = /if \(!res\.ok \|\| !json\?\.ok\) throw new Error/.exec(resend);
  assert.ok(uiGuard, "the UI must reject both HTTP and application failures");
  assert.ok(resend.indexOf('showToast("Pedido aceite.') > uiGuard.index, "the UI must only confirm acceptance after success");
  assert.doesNotMatch(resend, /e-mail (?:enviado|entregue) com sucesso/i);
});

test("school recovery recognises provider throttling without treating other errors as throttling", () => {
  assert.equal(isRecoveryRateLimited({ status: 429 }), true);
  assert.equal(isRecoveryRateLimited({ status: 400, code: "over_email_send_rate_limit" }), true);
  assert.equal(isRecoveryRateLimited({ code: "over_request_rate_limit" }), true);
  assert.equal(isRecoveryRateLimited({ status: 503, code: "unexpected_failure" }), false);
  assert.equal(isRecoveryRateLimited(null), false);
});
