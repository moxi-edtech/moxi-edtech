import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupInstitutionNif } from "../../src/lib/server/nifao.ts";

const nif = "9990000001";
const valid = { nif, name: "EXEMPLO COLECTIVO, LDA", taxpayerType: "collective", status: "active", vatRegime: "general", source: "agt", checkedAt: "2026-11-01T00:00:00Z", extra: "not returned" };
const options = (body: unknown, status = 200) => ({ enabled: true, apiKey: "test-only", request: async () => Response.json(body, { status }) });

test("invalid or disabled does not call provider", async () => {
  const request: typeof fetch = async () => { throw new Error("unexpected call"); };
  assert.deepEqual(await lookupInstitutionNif("123/evil", { enabled: true, apiKey: "test", request }), { status: "invalid" });
  assert.deepEqual(await lookupInstitutionNif(nif, { enabled: false, apiKey: "test", request }), { status: "disabled" });
  assert.deepEqual(await lookupInstitutionNif(nif, { enabled: true, request }), { status: "disabled" });
});
test("only returns allowlisted collective fields and no-store request", async () => {
  const request: typeof fetch = async (url, init) => {
    assert.equal(url, "https://api.nif.ao/v1/taxpayers/" + nif);
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-only");
    return Response.json(valid);
  };
  const result = await lookupInstitutionNif(nif, { enabled: true, apiKey: "test-only", request });
  assert.deepEqual(result, { status: "found", data: { nif, name: valid.name, status: "active", vatRegime: "general", source: "agt", checkedAt: valid.checkedAt } });
});
test("rejects singular, mismatched, missing and malformed responses", async () => {
  assert.deepEqual(await lookupInstitutionNif(nif, options({...valid, taxpayerType: "singular"})), {status:"not_collective"});
  for (const body of [null, [], {}, {...valid, nif:"9990000002"}, {...valid, name:""}, {...valid, source:"unknown"}, {...valid, checkedAt:"bad"}]) {
    assert.deepEqual(await lookupInstitutionNif(nif, options(body)), {status:"unavailable"});
  }
});
test("cached data explicitly marked and unknown enums remain non-authoritative", async () => {
  const result = await lookupInstitutionNif(nif, options({...valid, source:"stored", status:"future", vatRegime:null}));
  assert.equal(result.status, "found");
  if (result.status === "found") {
    assert.equal(result.data.source, "stored");
    assert.equal(result.data.status, "other");
    assert.equal(result.data.vatRegime, null);
  }
});
test("differentiate quota, upstream failures and not found", async () => {
  assert.deepEqual(await lookupInstitutionNif(nif, options({}, 429)), {status:"rate_limited"});
  assert.deepEqual(await lookupInstitutionNif(nif, options({}, 503)), {status:"unavailable"});
  assert.deepEqual(await lookupInstitutionNif(nif, options({}, 404)), {status:"unavailable"});
  assert.deepEqual(await lookupInstitutionNif(nif, options({type:"https://nif.ao/problems/taxpayer-not-found"}, 404)), {status:"not_found"});
});
test("timeout cleanly aborts with manual fallback status", async () => {
  const request: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("abort")), {once:true});
  });
  assert.deepEqual(await lookupInstitutionNif(nif, {enabled:true, apiKey:"test", request, timeoutMs:5}), {status:"unavailable"});
});
