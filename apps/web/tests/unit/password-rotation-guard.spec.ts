import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { readPasswordRotationStatus, passwordRotationBlocked, isPasswordRotationExemptPath, passwordRotationRecoveryPath } from "../../../../packages/auth-middleware/src/index";

const clear = { required: false, generation: null, session_stale: false, can_recover: false, aal2: false };
const mock = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) }) as any;
test("rotation authority fails closed on errors and incomplete responses", async () => {
  assert.deepEqual(await readPasswordRotationStatus(mock(clear)), clear);
  await assert.rejects(readPasswordRotationStatus(mock(null, { code: "PGRST" })));
  await assert.rejects(readPasswordRotationStatus(mock({ required: false })));
  await assert.rejects(readPasswordRotationStatus(mock({ ...clear, required: true })));
});
test("pending and stale sessions are blocked independently; only exact recovery paths are exempt", () => {
  assert.equal(passwordRotationBlocked(clear), false);
  assert.equal(passwordRotationBlocked({ ...clear, required: true }), true);
  assert.equal(passwordRotationBlocked({ ...clear, session_stale: true }), true);
  assert.equal(passwordRotationRecoveryPath(clear), "/mudar-senha");
  assert.equal(passwordRotationRecoveryPath({ ...clear, can_recover: true }), "/reset-password");
  assert.equal(isPasswordRotationExemptPath("/api/auth/password-rotation"), true);
  assert.equal(isPasswordRotationExemptPath("/api/auth/password-rotation/admin"), false);
  assert.equal(isPasswordRotationExemptPath("/api/aluno/perfil/senha"), false);
});

test("password recovery UI retains the existing rotation and logout contract", () => {
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  assert.ok(page.includes('fetch("/api/auth/password-rotation"'));
  assert.ok(page.includes('mode: "recovery", next: nextPwd'));
  assert.ok(page.includes('!rotation.reauthenticate'));
  assert.ok(page.includes('fetch("/api/auth/logout"'));
  assert.ok(!page.includes('supabase.auth.updateUser('));
  assert.ok(page.includes('window.location.replace("/login")'));
  assert.ok(page.includes('href="/forgot-password"'));
  assert.ok(page.includes('autoComplete="new-password"'));
  assert.ok(page.includes('aria-pressed={visible}'));
  assert.ok(page.includes('strengthInfo.score !== 5 || !passwordsMatch'));
  assert.ok(page.includes('bg-background text-foreground'));
  assert.ok(!page.includes("bg-slate-50"));
});

test("central login points to the canonical recovery page and recovery handles provider errors", () => {
  const login = readFileSync(new URL("../../../auth/app/login/LoginForm.tsx", import.meta.url), "utf8");
  const forgot = readFileSync(new URL("../../src/app/(auth)/forgot-password/page.tsx", import.meta.url), "utf8");
  assert.ok(login.includes("NEXT_PUBLIC_KLASSE_K12_URL"));
  assert.ok(login.includes("https://app.klasse.ao"));
  assert.ok(login.includes("/forgot-password"));
  assert.ok(!login.includes('href="/forgot-password"'));
  assert.ok(forgot.includes("resetPasswordForEmail(address"));
  assert.ok(forgot.includes('window.location.origin + "/reset-password"'));
  assert.ok(forgot.includes('recoveryError.code !== "user_not_found"'));
  assert.ok(forgot.includes("if (!address || inFlight.current) return"));
  assert.ok(forgot.includes("Se o e-mail estiver registado"));
  assert.ok(forgot.includes("Não foi possível solicitar o link"));
  assert.ok(!forgot.includes("BrandPanel"));
});

test("branded recovery uses an explicit POST, keeps credentials out of request URLs, and reuses reset UI", () => {
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  const verify = readFileSync(new URL("../../src/app/api/auth/recovery/verify/route.ts", import.meta.url), "utf8");
  const rotation = readFileSync(new URL("../../src/app/api/auth/password-rotation/route.ts", import.meta.url), "utf8");
  const template = readFileSync(new URL("../../../../supabase/templates/recovery.html", import.meta.url), "utf8");
  const bridge = readFileSync(new URL("../../../auth/app/reset-password/route.ts", import.meta.url), "utf8");
  assert.ok(template.includes("https://auth.klasse.ao/reset-password#token_hash={{ .TokenHash }}"));
  assert.ok(!template.includes(".ConfirmationURL"));
  assert.ok(bridge.includes('NextResponse.redirect("https://app.klasse.ao/reset-password", 307)'));
  assert.ok(page.includes('onClick={confirmRecoveryLink}'));
  assert.ok(page.includes('window.history.replaceState(null, "", window.location.pathname)'));
  assert.ok(page.includes('body: JSON.stringify({ token_hash })'));
  assert.ok(verify.includes('verifyOtp({ token_hash, type: "recovery" })'));
  assert.ok(verify.includes('request.headers.get("origin") !== new URL(request.url).origin'));
  assert.ok(!verify.includes("console."));
  assert.ok(rotation.includes('supabase.auth.updateUser({ password: input.next })'));
  assert.ok(rotation.includes('signOut({ scope: "global" })'));
  assert.ok(rotation.includes('passwordChanged: true'));
  assert.ok(rotation.includes('if (state.session_stale)'));
});
