import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createAuthRefreshFetch } from "../../../../packages/auth-middleware/src/refresh-singleflight";
import { checkPasswordRotationRequest, isTransientAuthError } from "../../../../packages/auth-middleware/src/index";

const origin = "https://synthetic.supabase.co";
const url = origin + "/auth/v1/token?grant_type=refresh_token";
const request = (token: string, apiKey = "synthetic-key"): RequestInit => ({
  method: "POST", body: JSON.stringify({ refresh_token: token }), headers: { apikey: apiKey }
});

test("concurrent identical refreshes share one fetch, separate bodies; settled results are not cached", async () => {
  let calls = 0;
  const wrapped = createAuthRefreshFetch(origin, async () => {
    calls++;
    await delay(80);
    return Response.json({ result: "synthetic" });
  });
  const [a,b] = await Promise.all([wrapped(url, request("a")), wrapped(url, request("a"))]);
  assert.deepEqual(await a.json(), { result: "synthetic" });
  assert.deepEqual(await b.json(), { result: "synthetic" });
  assert.equal(calls, 1);
  await wrapped(url, request("a"));
  assert.equal(calls, 2);
});

test("different token, project credential, password grant and foreign host are never coalesced", async () => {
  let calls = 0;
  const wrapped = createAuthRefreshFetch(origin, async () => { calls++; await delay(60); return Response.json({ ok: true }); });
  await Promise.all([
    wrapped(url, request("b")),
    wrapped(url, request("c")),
    wrapped(url, request("b","different")),
    wrapped(origin + "/auth/v1/token?grant_type=password", request("b")),
    wrapped("https://other.supabase.co/auth/v1/token?grant_type=refresh_token", request("b")),
  ]);
  assert.equal(calls, 5);
});
test("failed refresh flight is discarded; caller-abort requests bypass coalescing", async () => {
  let calls = 0;
  const wrapped = createAuthRefreshFetch(origin, async () => {
    calls++;
    if (calls === 1) throw new Error("temporary upstream failure");
    return Response.json({ ok: true });
  });
  await assert.rejects(wrapped(url, request("d")));
  assert.equal((await wrapped(url, request("d"))).ok, true);
  const signal = new AbortController().signal;
  await Promise.all([wrapped(url, { ...request("d"), signal }), wrapped(url, { ...request("d"), signal })]);
  assert.equal(calls, 4);
});
test("transient refresh failures remain unavailable, not revoked; missing sessions still fail closed", async () => {
  for (const status of [409,429,504]) {
    assert.equal(isTransientAuthError({ status }), true);
    let rpcCalls = 0;
    const cookieClient = { auth: { getSession: async () => ({ data: { session: null }, error: { status } }) }, rpc: async () => { rpcCalls++; } } as any;
    await assert.rejects(checkPasswordRotationRequest({ cookieClient, hasAuthCookie: true, authorization: null }), /PASSWORD_ROTATION_STATUS_UNAVAILABLE/);
    assert.equal(rpcCalls, 0);
  }
  const cookieClient = { auth: { getSession: async () => ({ data: { session: null }, error: null }) } } as any;
  await assert.rejects(checkPasswordRotationRequest({ cookieClient, hasAuthCookie: true, authorization: null }), /PASSWORD_ROTATION_SESSION_UNAVAILABLE/);
});
test("middleware still checks the database; pollers have active-scope, visibility, abort and backoff guards", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const middleware = read("middleware.ts");
  assert.match(middleware, /await checkPasswordRotationRequest/);
  assert.match(middleware, /passwordRotationBlocked\(state\)/);
  assert.match(middleware, /AUTHORIZATION_UNAVAILABLE/);
  const section = read("components/layout/escola-admin/OperationalFeedSection.tsx");
  assert.match(section, /useAdminActivityFeed\(escolaId, 20, portalBase === "admin"\)/);
  assert.match(section, /useOperationalActivityFeed\(escolaId, 20, portalBase === "operacoes"\)/);
  for (const path of ["hooks/useNotificacoes.ts", "components/layout/escola-admin/useAdminActivityFeed.ts", "components/layout/escola-admin/useOperationalActivityFeed.ts", "components/layout/operacoes/useOperacoesPendencias.ts"]) {
    const source = read(path);
    assert.match(source, /inFlight\.current/);
    assert.match(source, /visibilityState/);
    assert.match(source, /retryAfter\.current/);
    assert.match(source, /AbortController/);
    assert.match(source, /300_000/);
  }
});


test("P0 middleware and operational panel fail closed with bounded response and isolated counters", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const middleware = read("middleware.ts");
  assert.match(middleware, /MIDDLEWARE_RESPONSE_BUDGET_MS = 10_000/);
  assert.match(middleware, /Promise\.race\(/);
  assert.match(middleware, /status: 503/);
  assert.match(middleware, /await checkPasswordRotationRequest/);
  const hook = read("components/layout/operacoes/useOperacoesPendencias.ts");
  assert.match(hook, /Promise\.allSettled/);
  assert.match(hook, /manualAfter\.current/);
  assert.match(hook, /AUTH_REQUIRED/);
  assert.doesNotMatch(hook, /setError\(cause instanceof Error/);
  const panel = read("components/layout/operacoes/OperacoesPainelHub.tsx");
  assert.match(panel, /available\.includes\(id\)/);
  assert.match(panel, /key=\{\`\$\{props\.escolaId\}/);
});


test("P0 secondary financial reads and dossier distinguish unavailability without weakening authorization", () => {
  const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const actions = read("features/financeiro/actions.ts");
  const count = actions.slice(actions.indexOf("export async function getManualReceivingCount"), actions.indexOf("export async function gerarMensalidadesLoteAction"));
  assert.match(count, /requireFinanceiroAccess\(supabase, escolaId\)/);
  assert.match(count, /error \|\| count === null/);
  assert.match(count, /count: null/);
  const badge = read("hooks/useManualReceivingBadge.ts");
  assert.match(badge, /result.count===null/);
  assert.match(badge, /Date.now\(\)<retryAfter/);
  const dossier = read("lib/aluno/load-dossier-data.ts");
  assert.match(dossier, /if \(error\) throw new DossierReadError/);
  const route = read("app/api/secretaria/alunos/[id]/dossier/route.ts");
  assert.match(route, /requireRoleInSchool/);
  assert.match(route, /Aluno não encontrado nesta escola/);
  assert.match(route, /status: 503/);
  assert.match(read("hooks/useGlobalSearch.ts"), /error\?\.code === "57014"/);
});

test("request deadline cancels direct upstream fetch and last shared refresh waiter", async () => {
  const controller = new AbortController();
  let seen: AbortSignal | null = null;
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const base: typeof fetch = async (_input, init) => {
    const signal = init?.signal;
    assert.ok(signal);
    seen = signal;
    started();
    return new Promise<Response>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  };
  const wrapped = createAuthRefreshFetch(origin, base, controller.signal);
  const result = wrapped(url, request("cancel-last"));
  const rejection = assert.rejects(result);
  await ready;
  controller.abort();
  await rejection;
  assert.equal((seen as AbortSignal | null)?.aborted, true);
});

test("cancelling one shared refresh waiter does not cancel the remaining waiter", async () => {
  const first = new AbortController();
  const second = new AbortController();
  let calls = 0;
  let upstream: AbortSignal | null = null;
  const base: typeof fetch = async (_input, init) => {
    calls++;
    upstream = init?.signal ?? null;
    await delay(100);
    return Response.json({ ok: true });
  };
  const a = createAuthRefreshFetch(origin, base, first.signal)(url, request("cancel-one"));
  const b = createAuthRefreshFetch(origin, base, second.signal)(url, request("cancel-one"));
  const rejected = assert.rejects(a);
  await delay(40);
  first.abort();
  await rejected;
  assert.equal((await b).ok, true);
  assert.equal(calls, 1);
  assert.equal((upstream as AbortSignal | null)?.aborted, false);
});

test("request deadline is applied to direct non-refresh fetch", async () => {
  const controller = new AbortController();
  const wrapped = createAuthRefreshFetch(origin, async (_input, init) => {
    assert.equal(init?.signal, controller.signal);
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }));
  }, controller.signal);
  const p = wrapped(origin + "/rest/v1/profiles");
  const rejected = assert.rejects(p);
  controller.abort();
  await rejected;
});

test("middleware recovery is a no-store 503 and does not replay POST", () => {
  const middleware = readFileSync(new URL("../../src/middleware.ts", import.meta.url), "utf8");
  assert.match(middleware, /scope\.controller\.abort\(\)/);
  assert.match(middleware, /requestFetch: scope\.fetch/);
  assert.match(middleware, /middleware_request_timing/);
  assert.match(middleware, /request\.method === 'GET'/);
  assert.match(middleware, /text\/html; charset=utf-8/);
  assert.match(middleware, /private, no-store/);
  assert.match(middleware, /AUTHORIZATION_UNAVAILABLE/);
});

test("operational feed invalidates stale auth scope and discards unauthorized data", () => {
  const source = readFileSync(new URL("../../src/components/layout/escola-admin/useOperationalActivityFeed.ts", import.meta.url), "utf8");
  assert.match(source, /supabase\.auth\.onAuthStateChange/);
  assert.match(source, /liveSessionScope\.current = next;[\s\S]*?current\?\.abort\(\);[\s\S]*?setItems\(\[\]\)/);
  assert.match(source, /!sessionScope \|\| liveSessionScope\.current !== sessionScope/);
  assert.match(source, /res\.status === 401 \|\| res\.status === 403[\s\S]*?setItems\(\[\]\)[\s\S]*?retryAfter\.current = Date\.now\(\) \+ 300_000/);
  assert.match(source, /subscription\.unsubscribe\(\)/);
  assert.match(source, /items: enabled && sessionScope \? items : \[\]/);
});
