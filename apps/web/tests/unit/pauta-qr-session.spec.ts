import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

test("exact public QR ignores blocked session; the private /notas request still requires password rotation", async t=>{
  const previousUrl=process.env.NEXT_PUBLIC_SUPABASE_URL, previousKey=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const previousServer=process.env.SUPABASE_URL, previousAnon=process.env.SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL="https://session-fixture.example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY="synthetic-key";
  process.env.SUPABASE_URL="https://session-fixture.example.test";
  process.env.SUPABASE_ANON_KEY="synthetic-key";
  let rotationReads=0;
  t.mock.method(globalThis,"fetch",async (input:RequestInfo|URL)=>{
    const target=new URL(input instanceof Request?input.url:String(input));
    assert.equal(target.origin,"https://session-fixture.example.test");
    assert.equal(target.pathname,"/rest/v1/rpc/klasse_password_rotation_status");
    rotationReads++;
    return Response.json({required:true,session_stale:false,can_recover:true,aal2:false,generation:"synthetic"});
  });
  try {
    const {middleware}=await import("../../src/middleware");
    const reference="/documentos/pauta/o-11111111-1111-4111-8111-111111111111";
    const token="e30."+Buffer.from(JSON.stringify({sub:"10000000-0000-4000-8000-000000000001",email:"fixture@example.test"})).toString("base64url")+".synthetic";
    const headers={authorization:"Bearer "+token,"x-klasse-verified-identity":"never-trust-inbound","x-forwarded-for":"198.51.100.42"};
    const publicReply=await middleware(new NextRequest("https://app.klasse.ao"+reference,{headers}));
    assert.equal(publicReply.status,200);
    assert.equal(publicReply.headers.get("location"),null);
    assert.equal(publicReply.headers.get("x-middleware-request-x-klasse-verified-identity"),null);
    assert.equal(rotationReads,0,"public validation must not use the blocked session");
    const privateReply=await middleware(new NextRequest("https://app.klasse.ao"+reference+"/notas",{headers}));
    assert.equal(privateReply.status,303);
    assert.match(privateReply.headers.get("location")??"",/\/reset-password$/);
    assert.equal(rotationReads,1,"private consultation still enforces rotation");
  }finally{
    for(const [name,value] of [["NEXT_PUBLIC_SUPABASE_URL",previousUrl],["NEXT_PUBLIC_SUPABASE_ANON_KEY",previousKey],["SUPABASE_URL",previousServer],["SUPABASE_ANON_KEY",previousAnon]] as const) {
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
  }
});
