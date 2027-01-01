import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { apiConfigurationKey, normalizeFiscalApiUrl, sealFiscalApiKey, openFiscalApiKey } from "../../src/lib/fiscal/providers/api-configuration-crypto.ts";

test("credentials use a fresh authenticated envelope bound to a school and provider", () => {
  const key = randomBytes(32);
  const scope = {school:"school-a",provider:"partner-a",baseUrl:"https://api.example.com",companyReference:"company-a"};
  const value = "disposable-test-credential";
  const first = sealFiscalApiKey(key,scope,value);
  const second = sealFiscalApiKey(key,scope,value);
  assert.notEqual(first,second);
  assert.ok(!first.includes(value));
  assert.equal(openFiscalApiKey(key,scope,first),value);
  assert.throws(()=>openFiscalApiKey(key,{...scope,school:"school-b"},first));
  assert.throws(()=>openFiscalApiKey(key,{...scope,provider:"partner-b"},first));
  assert.throws(()=>openFiscalApiKey(key,{...scope,baseUrl:"https://other.example.com"},first));
  assert.throws(()=>openFiscalApiKey(key,{...scope,companyReference:"company-b"},first));
  assert.throws(()=>openFiscalApiKey(randomBytes(32),scope,first));
  const [version,iv,payload]=first.split(".");
  const tampered=Buffer.from(payload,"base64url");tampered[0]^=1;
  assert.throws(()=>openFiscalApiKey(key,scope,[version,iv,tampered.toString("base64url")].join(".")));
});
test("only explicit canonical 256-bit setup keys are accepted",()=>{
  const key=randomBytes(32);
  assert.deepEqual(apiConfigurationKey(key.toString("base64url")),key);
  for(const keyValue of [undefined,"", "not-a-key",randomBytes(31).toString("base64url")])assert.equal(apiConfigurationKey(keyValue),null);
});
test("URL configuration is inert; ambiguous addresses and embedded credentials are rejected",()=>{
  assert.equal(normalizeFiscalApiUrl("https://api.example.com/v1/"),"https://api.example.com/v1");
  for(const u of ["http://api.example.com","https://user:pass@api.example.com","https://api.example.com?a=key","https://api.example.com/#key","https://127.0.0.1","https://localhost","https://api.local","https://api.example.com:4444"])
    assert.equal(normalizeFiscalApiUrl(u),null,u);
});
