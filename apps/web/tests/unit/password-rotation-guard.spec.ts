import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { readRecoveryFragment, hasRecoveryLinkError, isRecoveryResponsePath, isPublicRecoveryResource, isSupabaseSessionCookieName, isRecoveryRateLimited, recoveryRetryRemaining, RECOVERY_RETRY_SECONDS, classifyRecoveryProofError } from "../../src/lib/auth/recovery-fragment";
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
  assert.equal(passwordRotationRecoveryPath(clear), "/reset-password");
  assert.equal(passwordRotationRecoveryPath({ ...clear, required: true, generation: "g" }), "/reset-password");
  assert.equal(isPasswordRotationExemptPath("/mudar-senha"), false);
  assert.equal(passwordRotationRecoveryPath({ ...clear, can_recover: true }), "/reset-password");
  assert.equal(isPasswordRotationExemptPath("/api/auth/password-rotation"), true);
  assert.equal(isPasswordRotationExemptPath("/api/auth/password-rotation/admin"), false);
  assert.equal(isPasswordRotationExemptPath("/api/aluno/perfil/senha"), false);
});

test("password recovery UI retains the existing rotation and logout contract", () => {
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  assert.ok(page.includes('fetch("/api/auth/password-rotation"'));
  assert.ok(page.includes('mode: "recovery", next: nextPwd'));
  assert.ok(page.includes('if (!rotation.notRequired || rotation.sessionStale)'));
  assert.ok(page.includes('fetch("/api/auth/logout"'));
  assert.ok(page.includes('supabase.auth.updateUser({ password: nextPwd })'));
  assert.ok(page.includes('href="/forgot-password"'));
  assert.ok(page.includes('autoComplete = "new-password"'));
  assert.ok(page.includes('autoComplete="current-password"'));
  assert.ok(page.includes('aria-pressed={visible}'));
  assert.ok(page.includes('strengthInfo.score !== 5 || !passwordsMatch'));
  assert.ok(page.includes('bg-background text-foreground'));
  assert.ok(!page.includes("bg-slate-50"));
});

test("central login points to the canonical recovery page and recovery handles provider errors", () => {
  const login = readFileSync(new URL("../../../auth/app/login/LoginForm.tsx", import.meta.url), "utf8");
  const forgot = readFileSync(new URL("../../src/components/auth/RecoveryRequestForm.tsx", import.meta.url), "utf8");
  assert.ok(login.includes("NEXT_PUBLIC_KLASSE_K12_URL"));
  assert.ok(login.includes("https://app.klasse.ao"));
  assert.ok(login.includes("/forgot-password"));
  assert.ok(!login.includes('href="/forgot-password"'));
  assert.ok(forgot.includes("requestPasswordRecovery(address, window.location.origin)"));
  assert.ok(!forgot.includes("supabaseClient"));
  assert.ok(forgot.includes('recoveryError.code !== "user_not_found"'));
  assert.ok(forgot.includes("if (!address || inFlight.current) return"));
  assert.ok(forgot.includes("Se o e-mail estiver registado"));
  assert.ok(forgot.includes("Não foi possível solicitar o link"));
  assert.ok(!forgot.includes("BrandPanel"));
});

test("recovery fragment accepts a single well-formed token only", () => {
  const token = "pkce_" + "a".repeat(56);
  assert.deepEqual(readRecoveryFragment("#token_hash=" + token), { present: true, token });
  assert.deepEqual(readRecoveryFragment(""), { present: false, token: null });
  assert.deepEqual(readRecoveryFragment("#access_token=legacy"), { present: false, token: null });
  for (const invalid of ["#token_hash=", "#token_hash=short", "#token_hash=" + token + "&token_hash=" + token, "#token_hash=" + token + "&access_token=other", "#token_hash=" + "a".repeat(129)]) {
    assert.deepEqual(readRecoveryFragment(invalid), { present: true, token: null });
  }
});

test("new recovery contract uses branded fragment, explicit isolated POST and one SMTP issuer", () => {
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../../src/app/api/auth/password-rotation/route.ts", import.meta.url), "utf8");
  const admin = readFileSync(new URL("../../src/app/api/super-admin/users/reset-password/route.ts", import.meta.url), "utf8");
  const templates = JSON.parse(readFileSync(new URL("../../../../supabase/templates/klasse-auth-draft.json", import.meta.url), "utf8"));
  assert.equal(Object.keys(templates.templates).length, 13);
  assert.ok(templates.templates.recovery.html.includes("https://app.klasse.ao/reset-password#token_hash={{ .TokenHash }}"));
  assert.ok(!templates.templates.recovery.html.includes("ConfirmationURL"));
  assert.ok(page.includes("window.history.replaceState"));
  assert.ok(!page.includes("verifyOtp("));
  assert.ok(page.includes("tokenHash: token"));
  assert.ok(route.includes('auth.verifyOtp({ token_hash: tokenHash, type: "recovery" })'));
  assert.ok(route.includes("persistSession: false"));
  assert.ok(route.includes('scope: "global"'));
  assert.ok(!route.includes("export async function GET"));
  assert.ok(admin.includes("requestPasswordRecovery(email, new URL(request.url).origin, { url, key: anon })"));
  assert.ok(!admin.includes("action_link"));
});

test("password recovery security headers cannot be weakened by the generic middleware", () => {
  for (const path of ["/reset-password", "/reset-password/", "/api/auth/password-rotation", "/api/auth/password-rotation/"]) {
    assert.equal(isRecoveryResponsePath(path), true);
  }
  for (const path of ["/", "/login", "/reset-password/extra", "/api/auth/password-rotation/admin", "/api/financeiro"]) {
    assert.equal(isRecoveryResponsePath(path), false);
  }
  const middleware = readFileSync(new URL("../../src/middleware.ts", import.meta.url), "utf8");
  assert.match(middleware, /if \(isRecoveryResponsePath\(request.nextUrl.pathname\)\) \{[\s\S]*?Referrer-Policy', 'no-referrer'/);
  assert.match(middleware, /matcher: \[[\s\S]*?'\/reset-password'/);
  const config = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  assert.ok(config.includes('source: "/reset-password"'));
  assert.ok(config.includes('source: "/api/auth/password-rotation"'));
  const route = readFileSync(new URL("../../src/app/api/auth/password-rotation/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes('"Referrer-Policy": "no-referrer"'));
});

test("verified MFA is checked before legacy fallback and recovery completion", () => {
  const route = readFileSync(new URL("../../src/app/api/auth/password-rotation/route.ts", import.meta.url), "utf8");
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  assert.ok(route.indexOf("mfa.listFactors") < route.indexOf("!verifiedFactors.length"));
  assert.ok(route.includes("verifiedFactors.length && !state.aal2"));
  assert.ok(route.includes('code: "MFA_REQUIRED"'));
  assert.ok(!route.includes("mfa.challengeAndVerify"));
  assert.ok(!page.includes("mfaCode"));
});

test("legacy institutional link uses a fixed public redirect without consuming credentials", () => {
  const bridge = readFileSync(new URL("../../../auth/app/reset-password/route.ts", import.meta.url), "utf8");
  const middleware = readFileSync(new URL("../../../auth/middleware.ts", import.meta.url), "utf8");
  assert.ok(bridge.includes('NextResponse.redirect("https://app.klasse.ao/reset-password", 307)'));
  assert.ok(bridge.includes('"Cache-Control", "private, no-store"'));
  assert.ok(bridge.includes('"Referrer-Policy", "no-referrer"'));
  assert.doesNotMatch(bridge, /verifyOtp|createClient|request\.url/);
  assert.match(middleware, /request\.method === "GET" && pathname === "\/reset-password"/);
});

test("first access and recovery share one page without relaxing temporary-password proof", () => {
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../../src/app/api/auth/password-rotation/route.ts", import.meta.url), "utf8");
  const config = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  assert.equal(existsSync(new URL("../../src/app/(auth)/mudar-senha/page.tsx", import.meta.url)), false);
  assert.ok(config.includes('source: "/mudar-senha", destination: "/reset-password"'));
  assert.ok(page.includes('readPasswordRotationStatus(supabase)'));
  assert.ok(page.includes('rotation.required && !rotation.can_recover ? "temporary" : "recovery"'));
  assert.ok(page.includes('mode: "temporary", current: currentPwd, next: nextPwd'));
  assert.ok(page.includes('if (mode === "temporary" && rotation.notRequired && !rotation.sessionStale)'));
  assert.ok(route.includes('password: input.current'));
  assert.ok(route.includes('if (!state.can_recover)'));
});

test("new staff accounts receive a recovery link instead of an emailed temporary password", () => {
  const create = readFileSync(new URL("../../src/app/api/super-admin/users/create/route.ts", import.meta.url), "utf8");
  const form = readFileSync(new URL("../../src/app/super-admin/usuarios/novo/page.tsx", import.meta.url), "utf8");
  assert.ok(create.includes('const useRecoveryLink = effectiveRoleEnum !== "aluno"'));
  assert.ok(create.includes('requestPasswordRecovery(email.trim().toLowerCase(), new URL(request.url).origin'));
  assert.ok(create.includes('kind: "recovery"'));
  assert.ok(create.includes('(!useRecoveryLink || Boolean(tempPassword?.trim()))'));
  assert.ok(create.includes('randomBytes(24)'));
  assert.ok(form.includes('emailStatus?.kind === "recovery"'));
  assert.ok(form.includes('emailStatus?.attempted && !emailStatus.ok'));
});

test("PKCE verifier is not a session and recovery assets bypass auth without exempting APIs", () => {
  assert.equal(isSupabaseSessionCookieName("sb-project-auth-token-code-verifier"), false);
  assert.equal(isSupabaseSessionCookieName("sb-project-auth-token.0"), true);
  assert.equal(isSupabaseSessionCookieName("sb-project-refresh-token"), true);
  assert.equal(isSupabaseSessionCookieName("klasse_ctx"), false);
  for (const path of ["/reset-password", "/forgot-password/", "/_next/static/chunks/app/(auth)/reset-password/page.js", "/fonts/sora-variable.ttf", "/manifest.json", "/_next/image"]) {
    assert.equal(isPublicRecoveryResource(path, "GET"), true);
    assert.equal(isPublicRecoveryResource(path, "HEAD"), true);
    assert.equal(isPublicRecoveryResource(path, "POST"), false);
  }
  for (const path of ["/api/auth/password-rotation", "/api/aluno/private.js", "/escola/school/professor", "/reset-password/extra", "/_next/static/../api/private", "/_next/static/%2e%2e/api/private"]) {
    assert.equal(isPublicRecoveryResource(path, "GET"), false);
  }
  const middleware = readFileSync(new URL("../../src/middleware.ts", import.meta.url), "utf8");
  assert.ok(middleware.includes("isSupabaseSessionCookieName(name)"));
  assert.ok(middleware.indexOf("if (isPublicRecoveryResource(pathname, request.method))") < middleware.indexOf("const hasCookie = hasLikelySupabaseSessionCookie(request)"));
  const providers = readFileSync(new URL("../../src/components/providers/AppRouteProviders.tsx", import.meta.url), "utf8");
  assert.ok(providers.includes("schoolPublic || recoveryPublic"));
  const worker = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  assert.ok(worker.includes("!networkResponse.redirected"));
  assert.ok(worker.includes('!contentType.includes("text/html")'));
});

test("recovery rate limits use a neutral acknowledgement and bounded retry countdown", () => {
  assert.equal(isRecoveryRateLimited({ status: 429 }), true);
  assert.equal(isRecoveryRateLimited({ code: "over_email_send_rate_limit" }), true);
  assert.equal(isRecoveryRateLimited({ code: "over_request_rate_limit" }), true);
  assert.equal(isRecoveryRateLimited({ status: 503 }), false);
  assert.equal(isRecoveryRateLimited({ code: "user_not_found" }), false);
  assert.equal(isRecoveryRateLimited(null), false);
  assert.equal(RECOVERY_RETRY_SECONDS, 300);
  assert.equal(recoveryRetryRemaining(60000, 1001), 59);
  assert.equal(recoveryRetryRemaining(60000, 62000), 0);
  const page = readFileSync(new URL("../../src/components/auth/RecoveryRequestForm.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("isRecoveryRateLimited(recoveryError)"));
  assert.ok(page.includes("recoveryRetryRemaining(retryDeadline.current, Date.now()) > 0"));
  assert.ok(page.includes("disabled={loading || retrySeconds > 0}"));
  assert.ok(page.includes("window.clearTimeout(timer)"));
  assert.ok(page.includes("Utilize apenas o link mais recente"));
});

 test("provider error never falls back to an unrelated session", () => {
  assert.equal(hasRecoveryLinkError("", "#error_code=otp_expired"), true);
  assert.equal(hasRecoveryLinkError("?error=access_denied", ""), true);
  assert.equal(hasRecoveryLinkError("", "#token_hash=" + "a".repeat(64)), false);
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  assert.ok(page.indexOf("if (hasRecoveryLinkError(") < page.indexOf("const resolveSession"));
  assert.ok(page.includes('if (!token && !supabase)'));
});

test("ambiguous provider errors stay ambiguous; explicit reasons and throttling remain distinct", () => {
  assert.equal(classifyRecoveryProofError({code:"otp_expired",message:"Email link is invalid or has expired"}), "invalid_or_expired");
  assert.equal(classifyRecoveryProofError({code:"otp_expired",message:"One-time token not found"}), "invalid_or_expired");
  assert.equal(classifyRecoveryProofError({code:"otp_expired",message:"Token has expired"}), "expired");
  assert.equal(classifyRecoveryProofError({code:"otp_expired",message:"Token already used"}), "already_used");
  assert.equal(classifyRecoveryProofError({code:"otp_expired",message:"Token superseded"}), "superseded");
  assert.equal(classifyRecoveryProofError({status:429}), "rate_limited");
  assert.equal(classifyRecoveryProofError({status:503}), "verification_failed");
});

test("unusable recovery proof renders the shared request form and never retains submitted passwords", () => {
  const page = readFileSync(new URL("../../src/app/(auth)/reset-password/page.tsx", import.meta.url), "utf8");
  const forgot = readFileSync(new URL("../../src/app/(auth)/forgot-password/page.tsx", import.meta.url), "utf8");
  const form = readFileSync(new URL("../../src/components/auth/RecoveryRequestForm.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../../src/app/api/auth/password-rotation/route.ts", import.meta.url), "utf8");
  assert.match(page, /rotation.code === "RECOVERY_LINK_UNUSABLE"[\s\S]*?recoveryToken.current = null;[\s\S]*?setNextPwd\(""\); setConfirm\(""\);[\s\S]*?setStatus\("invalid"\)/);
  assert.match(page, /status === "invalid"[\s\S]*?<RecoveryRequestForm \/>/);
  assert.ok(forgot.includes("<RecoveryRequestForm />"));
  assert.equal(form.split("Se o e-mail estiver registado, consulte a caixa de entrada. Utilize apenas o link mais recente.").length, 3);
  assert.match(route, /RECOVERY_PROOF_REJECTED", { requestId: recoveryRequestId, reason }/);
  assert.match(route, /RECOVERY_PROOF_OUTCOME", { requestId: recoveryRequestId, passwordUpdated }/);
  assert.doesNotMatch(route, /console\.(?:info|warn)\([^\n]*(?:tokenHash|input\.next|proof\.error)/);
});

test("email template and local Auth provider use the same recovery policy", () => {
  const config = readFileSync(new URL("../../../../supabase/config.toml", import.meta.url), "utf8");
  const templates = JSON.parse(readFileSync(new URL("../../../../supabase/templates/klasse-auth-draft.json", import.meta.url), "utf8"));
  assert.match(config, /\[auth.email\][\s\S]*?max_frequency = "5m"/);
  assert.match(templates.templates.recovery.html, /link mais recente/);
  assert.match(templates.templates.recovery.html, /#token_hash=\{\{ \.TokenHash \}\}/);
});
