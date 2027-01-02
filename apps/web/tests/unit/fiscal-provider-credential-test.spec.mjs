import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Real route, encryption, host rule and entitlement guard. Session, database and provider are synthetic.
const src = new URL("../../src/", import.meta.url);
const data = (code) => "data:text/javascript," + encodeURIComponent(code);
const compile = (path, map = {}) => data(ts.transpileModule(readFileSync(new URL(path, src), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  .outputText.replace(/from "([^"]+)"/g, (_, spec) => { assert.ok(map[spec], spec); return `from ${JSON.stringify(map[spec])}`; }));
const crypto = compile("lib/fiscal/providers/api-configuration-crypto.ts", { "node:crypto": "node:crypto" });
const check = compile("lib/fiscal/providers/credential-check.ts");
const { GET, POST } = await import(compile("app/api/super-admin/fiscal/configuracao/route.ts", {
  "next/server": data("export const NextResponse={json:(v,i)=>Response.json(v,i)}"), zod: import.meta.resolve("zod"),
  "@/lib/auth/requireSuperAdminRoute": data("export const requireSuperAdminRoute=async()=>globalThis.__fiscal.auth"),
  "@moxi/tenant-sdk": data("export const createServiceRoleClient=()=>globalThis.__fiscal.service"),
  "@/lib/fiscal/providers/plugs": data("export const createInstalledFiscalPlugs=()=>globalThis.__fiscal.plugs"),
  "@/lib/fiscal/providers/api-configuration-crypto": crypto, "@/lib/fiscal/providers/credential-check": check,
}));
const { openFiscalApiKey, sealFiscalApiKey } = await import(crypto);
const { checkFiscalCredentials } = await import(check);
const { requireFiscalEntitlement } = await import(compile("lib/plan/requireFiscalPlan.ts"));

const school = "10000000-0000-4000-8000-000000000001", key = randomBytes(32), secret = "chave-ficticia-de-teste";
process.env.FISCAL_API_CONFIGURATION_KEY_V1 = key.toString("base64url");
const scope = { school, provider: "parceiro", baseUrl: "https://api.example.com/v1", companyReference: "empresa-1" };
function setup({ answer = "ok", baseUrl = scope.baseUrl, credentials = true } = {}) {
  const service = [], seen = [];
  const verify = async (input) => { seen.push(input); if (answer instanceof Error) throw answer; return answer; };
  globalThis.__fiscal = {
    auth: { ok: true, user: { id: "actor" }, supabase: { rpc: async (name, args) => { service.push({ name, ...args }); return { data: { provider: args.p_provider, baseUrl: args.p_base_url, companyReference: args.p_company_reference, revision: 1, updatedAt: "x", sealed_key: "never" }, error: null }; } } },
    plugs: [{ code: "parceiro", issue: () => assert.fail("a test must never issue"), ...(credentials ? { credentials: { hosts: ["api.example.com"], verify } } : {}) }],
    service: { rpc: async (name, args) => { service.push({ name, ...args });
      return { error: null, data: args.p_result ? { ...scope, revision: 3, updatedAt: "x", verifiedAt: args.p_result === "verified" ? "now" : null }
        : { baseUrl, companyReference: scope.companyReference, sealedKey: sealFiscalApiKey(key, { ...scope, baseUrl }, secret) } }; } },
  };
  return { service, seen };
}
const post = async (body, origin = "https://qa.test") => { const r = await POST(new Request("https://qa.test/x", { method: "POST", headers: { origin }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; };
const test1 = { action: "test", escolaId: school, provider: "parceiro", revision: 3 };

test("a key is proven with its own provider, recorded for that revision and never returned", async () => {
  const { service, seen } = setup();
  const result = await post(test1);
  assert.equal(result.status, 200);
  assert.equal(result.body.data.verifiedAt, "now");
  assert.deepEqual(seen, [{ baseUrl: scope.baseUrl, companyReference: "empresa-1", apiKey: secret }]);
  assert.deepEqual(service.map((c) => [c.p_actor, c.p_revision, c.p_result]), [["actor", 3, undefined], ["actor", 3, "verified"]]);
  assert.doesNotMatch(JSON.stringify(result.body), /chave-ficticia|sealed/i);
});
test("a refusal is recorded; silence changes nothing", async () => {
  let run = setup({ answer: "refused" });
  assert.equal((await post(test1)).status, 422);
  assert.equal(run.service[1].p_result, "refused");
  for (const answer of ["unavailable", new Error("network")]) {
    run = setup({ answer });
    assert.equal((await post(test1)).status, 503);
    assert.equal(run.service.length, 1);
  }
});
test("a key never leaves for an address the adapter does not declare", async () => {
  for (const options of [{ baseUrl: "https://api.example.com.evil.example/v1" }, { credentials: false }]) {
    const { seen } = setup(options);
    assert.equal((await post(test1)).status, 409);
    assert.equal(seen.length, 0);
  }
  const silent = { code: "x", credentials: { hosts: ["api.example.com"], verify: () => new Promise(() => {}) } };
  const alive = setTimeout(() => {}, 1000);
  assert.equal(await checkFiscalCredentials(silent, { ...scope, apiKey: secret }, 20), "unavailable");
  clearTimeout(alive);
});
test("saving needs the same origin and Super Admin, and stores only the sealed key", async () => {
  const body = { escolaId: school, provider: "parceiro", baseUrl: "https://api.example.com/v1/", companyReference: "empresa-1", apiKey: secret, revision: 0, reason: "Configuração fictícia" };
  let run = setup();
  assert.equal((await post(body, "https://other.test")).status, 403);
  assert.equal(run.service.length, 0);
  const saved = await post(body);
  assert.equal(saved.status, 200);
  assert.doesNotMatch(JSON.stringify([run.service, saved.body]), /chave-ficticia|never/);
  assert.equal(openFiscalApiKey(key, scope, run.service[0].p_sealed_key), secret);
  run = setup();
  globalThis.__fiscal.auth = { ok: false, response: Response.json({}, { status: 403 }) };
  assert.equal((await post(body)).status, 403);
  assert.equal((await GET(new Request(`https://qa.test/x?escolaId=${school}`))).status, 403);
  assert.equal(run.service.length, 0);
});
test("the fiscal add-on is asked from the school; plan and failures are not permission", async () => {
  const client = (answer) => ({ rpc: async (name, args) => { assert.deepEqual([name, args], ["fiscal_school_entitlement_v1", { p_escola: school }]); return answer; } });
  const ask = async (answer) => { const r = await requireFiscalEntitlement(client(answer), school); return r.ok ? 200 : r.status; };
  assert.equal(await ask({ data: true, error: null }), 200);
  assert.equal(await ask({ data: false, error: null }), 403);
  assert.equal(await ask({ data: null, error: { code: "42501" } }), 403);
  assert.equal(await ask({ data: null, error: { code: "PGRST202" } }), 503);
  assert.equal((await requireFiscalEntitlement({}, null)).status, 403);
  const route = readFileSync(new URL("app/api/fiscal/documentos/route.ts", src), "utf8");
  assert.ok(route.indexOf("await requireFiscalEntitlement(") > route.indexOf("export async function POST") && route.indexOf("await requireFiscalEntitlement(") < route.indexOf('"fiscal_emitir_documento",'));
});
test("the executor has no database address and no schedule", () => {
  const worker = readFileSync(new URL("inngest/functions/fiscal-provider-sandbox.ts", src), "utf8");
  assert.doesNotMatch(worker, /DB_URL|DATABASE_URL|from "postgres"|cron:/);
  assert.ok(!readdirSync(new URL("lib/fiscal/providers/", src)).some((f) => /postgres/.test(f)));
});
