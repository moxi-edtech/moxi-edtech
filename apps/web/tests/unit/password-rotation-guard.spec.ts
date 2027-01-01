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

test("central rotation uses the actual K12 handoff and creates an App-scoped session before recovery", async (t) => {
  const { buildPasswordRotationHandoffUrl, createSessionHandoffPayload } = await import("../../../auth/lib/sessionHandoff");
  const { GET } = await import("../../src/app/api/auth/handoff/route");
  const { decodeSessionHandoffPayload } = await import("../../src/lib/auth/sessionHandoff");
  const { resolveSharedCookieOptions } = await import("../../../../packages/auth-middleware/src/index");
  const app = "https://klasse-app-homologacao.fornet069.workers.dev";
  const auth = "https://klasse-auth-homologacao.fornet069.workers.dev";
  const project = "hjmcxqchhqrjxdwrootk";
  const fixedTestSecret = "local-integration-only-not-a-real-secret";
  t.mock.method(console, "info", () => {});
  const original = { ...process.env };
  try {
    process.env.KLASSE_SESSION_HANDOFF_SECRET = fixedTestSecret;
    process.env.SUPABASE_URL = "https://" + project + ".supabase.co";
    // Model two different host-bound cookies, not a shared parent domain.
    process.env.KLASSE_COOKIE_DOMAIN = new URL(app).hostname;
    process.env.KLASSE_AUTH_COOKIE_DOMAIN = new URL(app).hostname;
    const authCookie = resolveSharedCookieOptions({ nodeEnv: "production", browserHostname: new URL(auth).hostname, domainEnv: new URL(auth).hostname, isHttps: true });
    assert.equal(authCookie.domain, new URL(auth).hostname);
    assert.notEqual(authCookie.domain, new URL(app).hostname);
    const token = "header." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url") + ".signature";
    const refreshToken = "test-refresh-not-real";
    const target = buildPasswordRotationHandoffUrl({ productBase: app, recoveryPath: "/reset-password", accessToken: token, refreshToken });
    assert.ok(target);
    const handoff = new URL(target);
    assert.equal(handoff.origin, app);
    assert.equal(handoff.pathname, "/api/auth/handoff");
    const payload = decodeSessionHandoffPayload(handoff.searchParams.get("payload")!);
    assert.equal(payload?.destination, app + "/reset-password");
    assert.equal(payload?.access_token, token);
    assert.equal(payload?.refresh_token, refreshToken);
    // Invoke the actual App API handler with a browser request containing
    // no shared Auth cookie. The encrypted handoff, not the test harness,
    // must install the new App session.
    const response = await GET(new Request(target));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), app + "/reset-password");
    const setCookies = response.headers.getSetCookie();
    const storageKey = "sb-" + project + "-auth-token";
    const installed = setCookies.find(c => c.startsWith(storageKey + "=base64-"));
    assert.ok(installed);
    assert.match(installed, /;\s*Domain=klasse-app-homologacao\.fornet069\.workers\.dev/i);
    assert.doesNotMatch(installed, /klasse-auth-homologacao/);
    const value = installed.split(";")[0].slice(storageKey.length + 1);
    const session = JSON.parse(Buffer.from(decodeURIComponent(value).slice("base64-".length), "base64url").toString());
    assert.equal(session.access_token, token);
    assert.equal(session.refresh_token, refreshToken);
    // The mandatory recovery path remains the only destination even if
    // a caller requested student grades, another origin or a query.
    for (const recoveryPath of ["/escola/qa/aluno", "/reset-password?redirect=/notas", "https://other.invalid/reset-password", "//other.invalid/reset-password"]) {
      assert.equal(buildPasswordRotationHandoffUrl({ productBase: app, recoveryPath, accessToken: token, refreshToken }), null);
    }
    assert.equal(buildPasswordRotationHandoffUrl({ productBase: app, recoveryPath: "/reset-password", refreshToken }), null);
    assert.equal(buildPasswordRotationHandoffUrl({ productBase: app, recoveryPath: "/reset-password", accessToken: token }), null);
    assert.equal(isPasswordRotationExemptPath("/api/auth/handoff"), true);
    assert.equal(isPasswordRotationExemptPath("/reset-password"), true);
    assert.equal(isPasswordRotationExemptPath("/api/aluno/notas"), false);
    assert.equal(passwordRotationBlocked({ ...clear, required: true, generation: "g" }), true);
    // Ordinary same-product handoff retains its exact authorized return
    // URL. The rotation branch does not rewrite this contract.
    const normal = new URL("/api/auth/handoff", app);
    const returnTo = app + "/pauta/o-test/notas?periodo=T1";
    normal.searchParams.set("payload", createSessionHandoffPayload({ accessToken: token, refreshToken, destination: returnTo }));
    const normalResponse = await GET(new Request(normal));
    assert.equal(normalResponse.headers.get("location"), returnTo);
    const wrongOrigin = new URL("/api/auth/handoff", auth);
    wrongOrigin.searchParams.set("payload", handoff.searchParams.get("payload")!);
    const rejected = await GET(new Request(wrongOrigin));
    assert.notEqual(rejected.headers.get("location"), app + "/reset-password");
    assert.ok(!rejected.headers.getSetCookie().some(c => c.startsWith(storageKey + "=base64-")));
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
  }
});

test("central redirect follows live rotation handoff before any tenant selection; stale sessions logout", () => {
  const page = readFileSync(new URL("../../../auth/app/redirect/page.tsx", import.meta.url), "utf8");
  const stale = page.indexOf("if (rotation.session_stale) redirect(buildLogoutRecoveryUrl(loginSuffix))");
  const required = page.indexOf("if (rotation.required) {", stale);
  const handoff = page.indexOf("const recoveryHandoff = buildPasswordRotationHandoffUrl", required);
  const redirect = page.indexOf("redirect(recoveryHandoff)", handoff);
  const tenants = page.indexOf("const tenants = await getUserTenants(user.id)", redirect);
  assert.ok(stale >= 0 && stale < required && required < handoff && handoff < redirect && redirect < tenants);
  assert.ok(page.includes("if (!recoveryHandoff) redirect(buildLogoutRecoveryUrl(loginSuffix))"));
});

/**
 * Small conservative browser-cookie model keyed by name, canonical domain and
 * path. Host-only and explicit same-host Domain entries collide here; the
 * final canonical Set-Cookie must survive regardless of that implementation
 * distinction. Process headers in response order and honour Max-Age=0.
 */
function applyHandoffCookies(jar: Map<string, string>, headers: string[], hostname: string) {
  for (const header of headers) {
    const [pair, ...attrs] = header.split(";");
    const split = pair.indexOf("=");
    const name = pair.slice(0, split).trim();
    const value = pair.slice(split + 1);
    const attr = Object.fromEntries(attrs.map(part => {
      const [key, ...rest] = part.trim().split("=");
      return [key.toLowerCase(), rest.join("=")];
    }));
    const domain = (attr.domain || hostname).toLowerCase().replace(/^\./, "");
    if (hostname !== domain && !hostname.endsWith("." + domain)) continue;
    const key = [name, domain, attr.path || "/"].join("|");
    if (attr["max-age"] === "0") jar.delete(key);
    else jar.set(key, decodeURIComponent(value));
  }
}

test("handoff clears obsolete cookies first; live single- and multi-chunk sessions survive host-only and Domain scopes", async (t) => {
  const { createSessionHandoffPayload } = await import("../../../auth/lib/sessionHandoff");
  const { GET } = await import("../../src/app/api/auth/handoff/route");
  const stage = "https://klasse-app-homologacao.fornet069.workers.dev";
  const production = "https://app.klasse.ao";
  const storageKey = "sb-hjmcxqchhqrjxdwrootk-auth-token";
  const before = { ...process.env };
  t.mock.method(console, "info", () => {});
  try {
    process.env.KLASSE_SESSION_HANDOFF_SECRET = "local-cookie-order-test-only";
    process.env.SUPABASE_URL = "https://hjmcxqchhqrjxdwrootk.supabase.co";
    for (const scenario of [
      { app: stage, domain: undefined, nodeEnv: "test" },
      { app: stage, domain: new URL(stage).hostname, nodeEnv: "production" },
      { app: production, domain: ".klasse.ao", nodeEnv: "production" },
    ]) {
      // NODE_ENV can be readonly in TypeScript's Next ambient declaration.
      Object.assign(process.env, { NODE_ENV: scenario.nodeEnv });
      delete process.env.KLASSE_COOKIE_DOMAIN;
      delete process.env.KLASSE_AUTH_COOKIE_DOMAIN;
      if (scenario.domain) process.env.KLASSE_COOKIE_DOMAIN = scenario.domain;
      const host = new URL(scenario.app).hostname;
      const canonicalDomain = (scenario.domain || host).replace(/^\./, "");
      for (const multi of [false, true]) {
        const token = "header." + Buffer.from(JSON.stringify({
          exp: Math.floor(Date.now() / 1000) + 600,
          ...(multi ? { pad: "x".repeat(6000) } : {}),
        })).toString("base64url") + ".signature";
        const refreshToken = "synthetic-cookie-order-refresh";
        const handoff = new URL("/api/auth/handoff", scenario.app);
        handoff.searchParams.set("payload", createSessionHandoffPayload({
          accessToken: token, refreshToken, destination: scenario.app + "/reset-password",
        }));
        // Seed old unchunked and chunked session cookies at both applicable
        // host and shared scopes, exactly as a browser would send by name.
        const staleNames = [storageKey, ...Array.from({ length: 5 }, (_, i) => storageKey + "." + i)];
        const jar = new Map<string, string>();
        for (const name of staleNames) {
          for (const domain of new Set([host, canonicalDomain])) {
            jar.set([name, domain, "/"].join("|"), "stale");
          }
        }
        jar.set(["other-preference", host, "/"].join("|"), "keep");
        const response = await GET(new Request(handoff, {
          headers: { Cookie: staleNames.map(name => name + "=stale").join("; ") },
        }));
        assert.equal(response.headers.get("location"), scenario.app + "/reset-password");
        const headers = response.headers.getSetCookie();
        assert.ok(headers.length > 0);
        applyHandoffCookies(jar, headers, host);
        const active = [...jar.entries()].filter(([key]) => key.startsWith(storageKey));
        assert.ok(active.length > 0); // regression: old single host-only write was erased
        assert.ok(active.every(([key]) => key.split("|")[1] === canonicalDomain));
        assert.ok(active.every(([, value]) => value !== "stale"));
        assert.equal(jar.get(["other-preference", host, "/"].join("|")), "keep");
        if (multi) {
          assert.ok(active.length > 1);
          assert.deepEqual(active.map(([key]) => key.split("|")[0]).sort(), Array.from({ length: active.length }, (_, i) => storageKey + "." + i).sort());
        } else {
          assert.deepEqual(active.map(([key]) => key.split("|")[0]), [storageKey]);
        }
        const sessionValue = (multi ? active.sort(([a], [b]) => Number(a.split("|")[0].split(".").at(-1)) - Number(b.split("|")[0].split(".").at(-1))) : active).map(([, value]) => value).join("");
        assert.ok(sessionValue.startsWith("base64-"));
        const session = JSON.parse(Buffer.from(sessionValue.slice(7), "base64url").toString());
        assert.equal(session.access_token, token);
        assert.equal(session.refresh_token, refreshToken);
      }
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

test("global profiles without a tenant transfer the session to the actual QA App handler", async (t) => {
  const { buildGlobalAdminSessionHandoffUrl } = await import("../../../auth/lib/sessionHandoff");
  const { GET } = await import("../../src/app/api/auth/handoff/route");
  const { decodeSessionHandoffPayload } = await import("../../src/lib/auth/sessionHandoff");
  const app = "https://klasse-app-homologacao.fornet069.workers.dev";
  const auth = "https://klasse-auth-homologacao.fornet069.workers.dev";
  const project = "hjmcxqchhqrjxdwrootk";
  const before = { ...process.env };
  t.mock.method(console, "info", () => {});
  try {
    process.env.KLASSE_SESSION_HANDOFF_SECRET = "synthetic-global-admin-handoff-test";
    process.env.SUPABASE_URL = "https://" + project + ".supabase.co";
    process.env.KLASSE_COOKIE_DOMAIN = new URL(app).hostname;
    process.env.KLASSE_AUTH_COOKIE_DOMAIN = new URL(app).hostname;
    const accessToken = "header." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now()/1000) + 600 })).toString("base64url") + ".signature";
    const refreshToken = "synthetic-global-admin-refresh";
    const destination = app + "/super-admin/cobrancas?tab=fiscal";
    const params = { productBase: app, destination, accessToken, refreshToken };
    const url = buildGlobalAdminSessionHandoffUrl(params);
    assert.ok(url);
    const handoff = new URL(url);
    assert.equal(handoff.origin, app);
    assert.equal(handoff.pathname, "/api/auth/handoff");
    const payload = decodeSessionHandoffPayload(handoff.searchParams.get("payload")!);
    assert.equal(payload?.destination, destination);
    assert.equal(payload?.access_token, accessToken);
    assert.equal(payload?.refresh_token, refreshToken);
    const response = await GET(new Request(url));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), destination);
    const installed = response.headers.getSetCookie().find(c => c.startsWith("sb-" + project + "-auth-token=base64-"));
    assert.ok(installed);
    assert.match(installed, /;\s*Domain=klasse-app-homologacao\.fornet069\.workers\.dev/i);
    assert.doesNotMatch(installed, /klasse-auth-homologacao/);
    assert.ok(buildGlobalAdminSessionHandoffUrl({...params,destination:app+"/super-admin"}));
    for (const target of [auth+"/super-admin", "https://other.invalid/super-admin", app+"/escola/qa/aluno", app+"/super-administrator", "//other.invalid/super-admin", app.replace("https://","https://user:pw@")+"/super-admin"]) {
      assert.equal(buildGlobalAdminSessionHandoffUrl({...params,destination:target}),null);
    }
    assert.equal(buildGlobalAdminSessionHandoffUrl({...params,accessToken:undefined}),null);
    assert.equal(buildGlobalAdminSessionHandoffUrl({...params,refreshToken:undefined}),null);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env,before);
  }
});
test("global redirect does not skip App handoff when membership list is empty", () => {
  const page = readFileSync(new URL("../../../auth/app/redirect/page.tsx", import.meta.url), "utf8");
  const branch = page.slice(page.indexOf("if (tenants.length === 0 && globalRole)"),page.indexOf("if (tenants.length === 0) {",page.indexOf("if (tenants.length === 0 && globalRole)")));
  assert.match(branch,/buildGlobalAdminSessionHandoffUrl\(\{[\s\S]*?accessToken: session\?\.access_token,[\s\S]*?refreshToken: session\?\.refresh_token/);
  assert.match(branch,/if \(!globalHandoff\) redirect\(buildLogoutRecoveryUrl\(loginSuffix\)\)/);
  assert.match(branch,/redirect\(globalHandoff\)/);
  assert.doesNotMatch(branch,/redirect\(destination\)/);
});
