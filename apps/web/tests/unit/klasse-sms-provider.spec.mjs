import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// The real provider, sealing and executor modules. The provider's HTTP answers and the queue are synthetic.
const dir = new URL("../../src/lib/klasse-connect/sms-providers/", import.meta.url);
const cache = new Map();
function compile(name) {
  if (cache.has(name)) return cache.get(name);
  const js = ts.transpileModule(readFileSync(new URL(name + ".ts", dir), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
    .outputText.replace(/from "\.\/([a-z]+)"/g, (_, dep) => `from ${JSON.stringify(compile(dep))}`);
  cache.set(name, "data:text/javascript," + encodeURIComponent(js));
  return cache.get(name);
}
const { createTwilioProvider } = await import(compile("twilio"));
const { sealSmsSecret, openSmsSecret, smsProviderKey } = await import(compile("secret"));
const { hasSmsProviderWork, runSmsProviderPass } = await import(compile("executor"));

const account = "AC" + "a".repeat(32), message = "SM" + "b".repeat(32), secret = "c".repeat(32);
const connection = { account, sender: "KLASSE", secret };
const sms = { destination: "+244923000001", body: "Mensagem fictícia" };
const answer = (status, body) => async (url, init) => { answer.last = { url: String(url), init }; if (status === 0) throw new TypeError("network"); return new Response(JSON.stringify(body), { status }); };

test("the existing cycle wakes the executor only when there is work, with no schedule of its own", async () => {
  const key = randomBytes(32), scope = { school: "a", provider: "twilio", account, sender: "KLASSE" };
  const ask = async ({ sealed = sealSmsSecret(key, scope, secret), claim = { job: null }, items = [] }) => {
    const actions = [];
    const work = await hasSmsProviderWork({ key, providers: [{ code: "twilio" }], call: async (args) => { actions.push(args.p_action);
      return args.p_action === "due" ? { gateways: [{ gateway: "g", connection: { ...scope, sealed } }] } : args.p_action === "claim" ? claim : { items }; } });
    return [work, ...actions];
  };
  assert.deepEqual(await ask({}), [false, "due", "claim", "deliveries"]);
  assert.deepEqual(await ask({ claim: { job: { id: "1" } } }), [true, "due", "claim"]);
  assert.deepEqual(await ask({ claim: { reconcile: { id: "1" } } }), [true, "due", "claim"]);
  assert.deepEqual(await ask({ items: [{}] }), [true, "due", "claim", "deliveries"]);
  assert.deepEqual(await ask({ sealed: "unreadable" }), [false, "due", "deliveries"], "nothing is reserved without a readable key");
  const source = (name) => readFileSync(new URL(`../../src/inngest/functions/${name}.ts`, import.meta.url), "utf8");
  assert.doesNotMatch(source("klasse-sms-provider"), /cron:/);
  assert.match(source("push-notifications"), /if \(!isTargetedEvent\) await wakeSmsProvider\(\);/);
});

test("a school credential only opens in its own school, account and sender", () => {
  const key = randomBytes(32), scope = { school: "a", provider: "twilio", account, sender: "KLASSE" };
  const sealed = sealSmsSecret(key, scope, secret);
  assert.equal(openSmsSecret(key, scope, sealed), secret);
  assert.doesNotMatch(sealed, new RegExp(secret));
  for (const change of [{ school: "b" }, { account: "x" }, { sender: "y" }, { provider: "z" }]) assert.throws(() => openSmsSecret(key, { ...scope, ...change }, sealed));
  assert.equal(smsProviderKey("short"), null);
  assert.equal(smsProviderKey(key.toString("base64url")).length, 32);
});

test("testing a connection reads the account and never creates a message", async () => {
  assert.equal(await createTwilioProvider(answer(200, { sid: account, status: "active" })).check(connection), "ok");
  assert.equal(answer.last.init.method, "GET");
  assert.equal(answer.last.init.redirect, "error");
  assert.doesNotMatch(answer.last.url, /Messages/);
  for (const [status, body, expected] of [[401, {}, "refused"], [200, { sid: account, status: "suspended" }, "refused"], [200, { sid: "other" }, "unavailable"], [500, {}, "unavailable"], [0, {}, "unavailable"]])
    assert.equal(await createTwilioProvider(answer(status, body)).check(connection), expected);
});

test("only a clear refusal is not sent; every lost answer is uncertain", async () => {
  const send = (status, body) => createTwilioProvider(answer(status, body)).send(connection, sms);
  assert.deepEqual(await send(201, { sid: message }), { kind: "accepted", message });
  assert.equal(new URLSearchParams(answer.last.init.body).get("From"), "KLASSE");
  assert.deepEqual(await send(400, {}), { kind: "not_sent", refused: false });
  assert.deepEqual(await send(401, {}), { kind: "not_sent", refused: true });
  for (const status of [0, 408, 500, 503]) assert.deepEqual(await send(status, {}), { kind: "uncertain" });
  assert.deepEqual(await send(201, { sid: "?" }), { kind: "uncertain" });
});

test("a lost answer is matched to exactly one message, or to none", async () => {
  const startedAt = "2027-01-01T10:00:00Z";
  const item = { sid: message, body: sms.body, to: sms.destination, direction: "outbound-api", date_created: "Fri, 01 Jan 2027 10:00:02 +0000" };
  const find = (messages, extra = {}) => createTwilioProvider(answer(200, { messages, next_page_uri: null, ...extra })).find(connection, { ...sms, startedAt });
  assert.equal(await find([item]), message);
  assert.equal(await find([]), null);
  assert.equal(await find([item, { ...item, sid: "SM" + "d".repeat(32) }]), null);
  assert.equal(await find([{ ...item, body: "outro" }]), null);
  assert.equal(await find([{ ...item, date_created: "Fri, 01 Jan 2027 09:00:00 +0000" }]), null);
  assert.equal(await find([item], { next_page_uri: "/more" }), null);
});

test("delivery and cost come from the provider and are never estimated", async () => {
  const delivery = (body) => createTwilioProvider(answer(200, { sid: message, ...body })).delivery(connection, message);
  assert.deepEqual(await delivery({ status: "delivered", price: "-0.07500", price_unit: "usd" }), { state: "delivered", cost: "0.07500", currency: "USD" });
  assert.deepEqual(await delivery({ status: "sent", price: null, price_unit: "USD" }), { state: "pending" });
  assert.deepEqual(await delivery({ status: "undelivered", price: null }), { state: "failed" });
});

function queue({ claims, key, deliveries = [] }) {
  const calls = [], scope = { school: "s", provider: "fake", account: "acc1", sender: "KLASSE" };
  const connectionRow = { ...scope, sealed: sealSmsSecret(key, scope, secret) };
  return { calls, call: async (args) => {
    calls.push(args);
    if (args.p_action === "due") return { ok: true, gateways: [{ gateway: "g", connection: connectionRow }] };
    if (args.p_action === "claim") return { ok: true, ...(claims.shift() ?? { job: null }) };
    if (args.p_action === "start") return { ok: true, job: sms, connection: connectionRow };
    if (args.p_action === "inspect") return { ok: true, job: { ...sms, started_at: "2027-01-01T10:00:00Z" }, connection: connectionRow };
    if (args.p_action === "deliveries") return { ok: true, items: deliveries.map((m) => ({ ...connectionRow, job: "j", message: m })) };
    return { ok: true };
  } };
}
const fake = (send, find = async () => null) => { const seen = []; return { seen, code: "fake", send: async (...a) => { seen.push(a); return send; }, find, delivery: async () => null }; };
const job = { job: { id: "j", lease: "l" } };

test("the executor submits once, reports, and leaves a lost answer for lookup", async () => {
  const key = randomBytes(32);
  const ok = queue({ key, claims: [job, job] }), provider = fake({ kind: "accepted", message });
  assert.equal((await runSmsProviderPass({ call: ok.call, key, providers: [provider] })).accepted, 2);
  assert.equal(provider.seen.length, 2);
  assert.equal(provider.seen[0][0].secret, secret);

  const lost = queue({ key, claims: [job, job] }), silent = fake({ kind: "uncertain" });
  assert.equal((await runSmsProviderPass({ call: lost.call, key, providers: [silent] })).uncertain, 1);
  assert.equal(silent.seen.length, 1, "the school waits; nothing is sent again");
  assert.equal(lost.calls.filter((c) => c.p_action === "ack").length, 0);

  const reconcile = { reconcile: { id: "j", lease: "l" } };
  for (const [found, result] of [[message, "accepted"], [null, "uncertain"]]) {
    const q = queue({ key, claims: [reconcile] }), p = fake(null, async () => found);
    await runSmsProviderPass({ call: q.call, key, providers: [p] });
    assert.equal(p.seen.length, 0, "reconciliation never sends");
    assert.equal(q.calls.find((c) => c.p_action === "ack").p_value.result, result);
  }
});

test("without a readable key or an installed provider nothing is reserved", async () => {
  const key = randomBytes(32);
  for (const options of [{ key: randomBytes(32), providers: [fake({ kind: "accepted", message })] }, { key, providers: [] }]) {
    const q = queue({ key, claims: [job] });
    assert.equal((await runSmsProviderPass({ call: q.call, ...options })).errors, 1);
    assert.ok(!q.calls.some((c) => c.p_action === "claim"));
  }
});

const routeStub = (source) => "data:text/javascript," + encodeURIComponent(source);
async function route() {
  const src = new URL("../../src/", import.meta.url);
  const map = {
    "next/server": routeStub("export const NextResponse={json:(v,i)=>Response.json(v,i)}"),
    "@moxi/tenant-sdk": routeStub("export const createServiceRoleClient=()=>({rpc:(...a)=>globalThis.__sms.rpc(...a)})"),
    "@/lib/auth/requireSuperAdminRoute": routeStub("export const requireSuperAdminRoute=async()=>globalThis.__sms.auth"),
    "@/lib/klasse-connect/read-sms-json": routeStub("export const readSmsJson=async r=>({status:200,value:await r.json()})"),
    "@/lib/klasse-connect/sms-providers/registry": compile("registry"), "@/lib/klasse-connect/sms-providers/secret": compile("secret"),
    zod: import.meta.resolve("zod"),
  };
  const js = ts.transpileModule(readFileSync(new URL("app/api/super-admin/klasse-connect/transport/route.ts", src), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
    .outputText.replace(/from "([^"]+)"/g, (_, spec) => `from ${JSON.stringify(map[spec])}`);
  return import(routeStub(js));
}

test("transport route: authorized first, verified before saving, secret never returned", async () => {
  const { GET, POST } = await route();
  const school = "10000000-0000-4000-8000-000000000001", key = randomBytes(32), realFetch = globalThis.fetch;
  Object.assign(process.env, { KLASSE_CONNECT_ENABLED: "true", KLASSE_CONNECT_QUEUE_ENABLED: "true", KLASSE_SMS_PROVIDER_ENABLED: "true", KLASSE_SMS_PROVIDER_KEY_V1: key.toString("base64url") });
  const calls = [], state = { school_id: school, transport: "connect", revision: 0 };
  const signedIn = { ok: true, user: { id: "actor" } };
  globalThis.__sms = { auth: signedIn, rpc: async (name, args) => { calls.push({ name, ...args }); return { data: args.p_action === "secret" ? { sealed: null, revision: 0 } : state, error: null }; } };
  const post = async (body, origin = "http://qa.test") => { const r = await POST(new Request("http://qa.test/x", { method: "POST", headers: { origin }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; };
  const body = { action: "configure", school, revision: 0, provider: "twilio", account, sender: "KLASSE", secret };
  try {
    let external = 0;
    globalThis.fetch = async () => { external += 1; return Response.json({}, { status: 401 }); };
    assert.equal((await post(body, "http://other.test")).status, 403);
    globalThis.__sms.auth = { ok: false, response: Response.json({}, { status: 403 }) };
    assert.equal((await post(body)).status, 403);
    assert.equal(external + calls.length, 0);
    globalThis.__sms.auth = signedIn;
    assert.equal((await post({ ...body, actor: "someone" })).status, 400);
    assert.equal((await post(body)).status, 422);
    assert.ok(!calls.some((c) => c.p_action === "configure"), "a refused key is never stored");
    globalThis.fetch = async () => Response.json({ sid: account, status: "active" });
    assert.deepEqual(await post({ ...body, action: "test" }), { status: 200, body: { ok: true } });
    assert.ok(!calls.some((c) => c.p_action === "configure"));
    const saved = await post(body);
    assert.equal(saved.status, 200);
    const stored = calls.find((c) => c.p_action === "configure");
    assert.equal(stored.p_actor, "actor");
    assert.equal(openSmsSecret(key, { school, provider: "twilio", account, sender: "KLASSE" }, stored.p_value.sealed), secret);
    assert.doesNotMatch(JSON.stringify([saved, stored]), new RegExp(secret));
    process.env.KLASSE_SMS_PROVIDER_ENABLED = "false";
    assert.equal((await post({ action: "select", school, revision: 1, transport: "external" })).status, 409);
    assert.equal((await post({ action: "select", school, revision: 1, transport: "connect" })).status, 200, "the way back is always open");
    globalThis.__sms.rpc = async (name) => name === "klasse_sms_transport" ? { data: null, error: { code: "PGRST202" } } : { data: { modem_bound: true }, error: null };
    const before = await (await GET(new Request(`http://qa.test/x?school=${school}`))).json();
    assert.deepEqual([before.data.transport, before.data.modem_bound, before.available], ["connect", true, false], "before installation the modem is shown as it is");
    assert.equal((await post({ action: "select", school, revision: 0, transport: "connect" })).status, 503);
  } finally { globalThis.fetch = realFetch; }
});

// Same executor against the real functions: run by supabase/ops/tests/klasse_sms_external_transport.sh
test("two executors on PostgreSQL send each message exactly once", { skip: !process.env.SMS_TEST_PG && "PostgreSQL fixture not configured" }, async () => {
  const { default: postgres } = await import("postgres");
  const url = new URL(process.env.SMS_TEST_PG);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname), "local fixture only");
  const admin = postgres(process.env.SMS_TEST_PG, { max: 1, onnotice() {} });
  const workers = [0, 1].map(() => postgres(process.env.SMS_TEST_PG, { max: 4, connection: { role: "service_role" }, onnotice() {} }));
  const key = randomBytes(32), actor = "20000000-0000-4000-8000-000000000001";
  const schools = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"];
  const rpc = (sql) => async (a) => (await sql`select public.klasse_sms_provider_worker(${a.p_action},${a.p_gateway ?? null},${a.p_job ?? null},${a.p_lease ?? null},${a.p_value ? sql.json(a.p_value) : null}) as r`)[0].r;
  try {
    for (const school of schools) {
      const scope = { school, provider: "fake", account: "acc_" + school.slice(-1), sender: "KLASSE" };
      const current = (await admin`select public.klasse_sms_transport(${actor},${school}) as r`)[0].r;
      const value = { provider: scope.provider, account: scope.account, sender: scope.sender, sealed: sealSmsSecret(key, scope, "secret-" + school) };
      const next = (await admin`select public.klasse_sms_transport(${actor},${school},'configure',${current.revision},${admin.json(value)}) as r`)[0].r;
      await admin`select public.klasse_sms_transport(${actor},${school},'select',${next.revision},${admin.json({ transport: "external" })})`;
      for (let i = 0; i < 12; i++) await admin`select public.klasse_sms_enqueue(${school},gen_random_uuid(),${"+24492300" + school.slice(-1) + String(i).padStart(3, "0")},'KLASSE: teste concorrente',now()+interval '1 hour')`;
    }
    const sent = [];
    const provider = { code: "fake", find: async () => null, delivery: async () => ({ state: "delivered", cost: "0.05", currency: "USD" }),
      send: async (c, m) => { const message = "msg_" + String(sent.push([c.secret, c.account, m.destination])).padStart(6, "0"); await new Promise((r) => setTimeout(r, 2)); return { kind: "accepted", message }; } };
    assert.equal(await hasSmsProviderWork({ call: rpc(workers[0]), key, providers: [provider] }), true);
    assert.equal(sent.length, 0, "asking for work submits nothing and loses nothing");
    await Promise.all(workers.map((sql) => runSmsProviderPass({ call: rpc(sql), key, providers: [provider] })));
    await runSmsProviderPass({ call: rpc(workers[0]), key, providers: [provider] });
    assert.equal(sent.length, 24);
    assert.equal(new Set(sent.map((s) => s[2])).size, 24, "no duplicates");
    for (const [token, acc, destination] of sent) {
      const school = schools.find((id) => id.slice(-1) === destination[9]);
      assert.deepEqual([token, acc], ["secret-" + school, "acc_" + school.slice(-1)], "never another school's account");
    }
    const [{ count }] = await admin`select count(*)::int from klasse_connect_private.sms_outbox where state='accepted' and provider_message_id is not null and reference is null`;
    assert.equal(count, 24);
    await admin`update klasse_connect_private.sms_provider_dispatches set next_check_at=now()`;
    await runSmsProviderPass({ call: rpc(workers[0]), key, providers: [provider] });
    const usage = (await admin`select public.klasse_sms_transport(${actor},${schools[0]}) as r`)[0].r.usage;
    assert.equal(await hasSmsProviderWork({ call: rpc(workers[0]), key, providers: [provider] }), false, "an empty queue wakes nobody");
    assert.deepEqual([usage.sent, usage.delivered, usage.without_cost, Number(usage.costs[0].total)], [12, 12, 0, 0.6]);
  } finally { await Promise.all([admin, ...workers].map((sql) => sql.end())); }
});
