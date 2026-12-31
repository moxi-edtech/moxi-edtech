import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  QA_APP_ORIGIN, QA_AUTH_ORIGIN, QA_SUPABASE_URL, canUseQaResolver,
  hasQaResolverContext, resolveQaIdentifier, type QaResolverEnvironment,
} from "../../lib/qaIdentifierTransport";
const qa: QaResolverEnvironment = {
  authOrigin: QA_AUTH_ORIGIN, appOrigin: QA_APP_ORIGIN,
  publicSupabaseUrl: QA_SUPABASE_URL, serverSupabaseUrl: QA_SUPABASE_URL,
  token: "a".repeat(64),
};
const syntheticProcess = "QAABC00001";

test("real protocol: use only private QA service binding with a fixed destination and one view action", async (t) => {
  t.mock.method(globalThis, "fetch", () => { throw Error("must not use public fetch"); });
  let calls = 0;
  const email = await resolveQaIdentifier(syntheticProcess, qa, {
    async fetch(req) {
      calls++;
      assert.equal(req.url, QA_APP_ORIGIN + "/api/jobs/auth-admin");
      assert.equal(req.method, "POST");
      assert.equal(req.redirect, "manual");
      assert.equal(req.headers.get("x-klasse-qa-resolver-token"), qa.token);
      assert.equal(req.headers.get("authorization"), null);
      assert.equal(req.headers.get("x-job-token"), null);
      assert.equal(req.headers.get("cookie"), null);
      assert.equal(req.headers.get("CF-Access-Client-Secret"), null);
      assert.deepEqual(await req.json(), {action:"resolveIdentifierToEmail", payload:{identifier:syntheticProcess}});
      return Response.json({ok:true,data:{email:"QA.Pupil@classe.invalid"}});
    },
  });
  assert.equal(email, "qa.pupil@classe.invalid");
  assert.equal(calls,1);
});

test("no QA request if token, worker binding, exact origins or exact QA project is missing; no public fallback", async (t) => {
  t.mock.method(globalThis,"fetch",()=> { throw Error("public fetch forbidden"); });
  const forbidden = {async fetch() { assert.fail("unexpected service-binding request"); }};
  for (const bad of [
    {...qa,token:undefined},{...qa,token:"a".repeat(63)},
    {...qa,authOrigin:"https://auth.klasse.ao"},
    {...qa,appOrigin:"https://app.klasse.ao"},
    {...qa,authAdminOrigin:"https://app.klasse.ao"},
    {...qa,publicSupabaseUrl:"https://production.supabase.co"},
    {...qa,serverSupabaseUrl:undefined},
    {...qa,serverSupabaseUrl:"https://production.supabase.co"},
  ]) {
    assert.equal(hasQaResolverContext(bad),true);
    assert.equal(canUseQaResolver(bad),false);
    assert.equal(await resolveQaIdentifier(syntheticProcess,bad,forbidden),null);
  }
  assert.equal(await resolveQaIdentifier(syntheticProcess,qa,undefined),null);
  for (const identifier of ["student@example.test","https://external.test/","../../admin","a".repeat(100)]) {
    assert.equal(await resolveQaIdentifier(identifier,qa,forbidden),null);
  }
  assert.equal(hasQaResolverContext({authOrigin:"https://auth.klasse.ao",appOrigin:"https://app.klasse.ao"}),false);
});

test("reject redirect, HTTP error, invalid response or unavailable binding without a retry", async () => {
  const results = [
    () => new Response(null,{status:307,headers:{location:"https://external.test/leak"}}),
    () => Response.json({ok:false,data:{email:"pupil@classe.invalid"}},{status:401}),
    () => Response.json({ok:true,data:{email:"bad email"}}),
    () => new Response("not-json"),
    () => {throw Error("timeout");},
  ];
  for (const result of results) {
    let count=0;
    assert.equal(await resolveQaIdentifier(syntheticProcess,qa,{async fetch(){count++;return result();}}),null);
    assert.equal(count,1);
  }
});

test("central login branches to the bound path before legacy credential; QA cannot send telemetry", () => {
  const source=readFileSync(new URL("../../app/login/actions.ts",import.meta.url),"utf8");
  const identifier=source.slice(source.indexOf("async function resolveIdentifierToEmails"),source.indexOf("async function recordUserAccess"));
  assert.ok(identifier.indexOf("hasQaResolverContext(qa)") < identifier.indexOf("AUTH_ADMIN_JOB_TOKEN"));
  assert.match(identifier,/await import\(\/\* webpackIgnore: true \*\/ "cloudflare:workers"\)/);
  assert.match(identifier,/resolveQaIdentifier\(identifier, qa, env\[QA_IDENTIFIER_BINDING\]\)/);
  const access=source.slice(source.indexOf("async function recordUserAccess"),source.indexOf("export async function loginAction"));
  assert.ok(access.indexOf("hasQaResolverContext(qaResolverEnvironment())") < access.indexOf("AUTH_ADMIN_JOB_TOKEN"));
});
