import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { schoolMetaKey,sealSchoolMetaToken,openSchoolMetaToken,checkSchoolMetaConnection } from "../../src/lib/server/school-whatsapp-meta";

const school="4089c237-b2f8-4317-b2d5-8a9db07284af";
const scope={school,accountId:"123456789",phoneId:"987654321"};
const token="synthetic_credential_not_real_12345";

test("school Meta credentials are encrypted and bound to identity",()=>{
  const key=randomBytes(32);
  assert.equal(schoolMetaKey(key.toString("base64url"))?.equals(key),true);
  assert.equal(schoolMetaKey("invalid"),null);
  const sealed=sealSchoolMetaToken(key,scope,token);
  assert.ok(!sealed.includes(token));
  assert.equal(openSchoolMetaToken(key,scope,sealed),token);
  assert.throws(()=>openSchoolMetaToken(key,{...scope,school:"another"},sealed));
  assert.throws(()=>openSchoolMetaToken(key,{...scope,phoneId:"12345"},sealed));
  assert.throws(()=>openSchoolMetaToken(key,{...scope,accountId:"12345"},sealed));
  assert.throws(()=>openSchoolMetaToken(randomBytes(32),scope,sealed));
});

test("Meta test checks membership with read-only fixed origin and no token in URL",async()=>{
  let calls=0;
  const mock:typeof fetch=async(input,init)=>{
    calls++;
    const url=new URL(String(input));
    assert.equal(url.origin,"https://graph.facebook.com");
    assert.equal(url.pathname,"/v25.0/"+scope.accountId+"/phone_numbers");
    assert.equal(url.searchParams.has("access_token"),false);
    assert.equal(init?.method,undefined);
    assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer "+token);
    if(calls===1)return Response.json({data:[{id:"55555"}],paging:{next:"https://untrusted.invalid",cursors:{after:"cursor1"}}});
    assert.equal(url.searchParams.get("after"),"cursor1");
    return Response.json({data:[{id:scope.phoneId}]});
  };
  assert.equal(await checkSchoolMetaConnection(scope,token,mock),true);
  assert.equal(calls,2);
});

test("Meta test refuses an unrelated number, invalid input or failed request",async()=>{
  let calls=0;
  const mock:typeof fetch=async()=>{calls++;return Response.json({data:[{id:"55555"}]});};
  assert.equal(await checkSchoolMetaConnection(scope,token,mock),false);
  assert.equal(await checkSchoolMetaConnection({...scope,accountId:"../bad"},token,mock),false);
  assert.equal(calls,1);
  assert.equal(await checkSchoolMetaConnection(scope,token,async()=>{throw new Error("network");}),false);
});
