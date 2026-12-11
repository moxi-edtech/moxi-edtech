import assert from "node:assert/strict";
import {test} from "node:test";
import {authAdminJobUrl,sendAuthAdminJob} from "../../src/lib/auth-admin-transport.ts";

test("only server configuration selects the privileged destination",()=>{
 assert.equal(authAdminJobUrl({NODE_ENV:"production",AUTH_ADMIN_JOB_ORIGIN:"https://trusted.example"}),"https://trusted.example/api/jobs/auth-admin");
 assert.equal(authAdminJobUrl({NODE_ENV:"production",VERCEL_URL:"deployment-team.vercel.app"}),"https://deployment-team.vercel.app/api/jobs/auth-admin");
 assert.equal(authAdminJobUrl({NODE_ENV:"development",PORT:"3021"}),"http://127.0.0.1:3021/api/jobs/auth-admin");
 for (const origin of ["https://user:password@trusted.example","https://trusted.example/path","https://trusted.example?dest=evil","http://evil.example","https://trusted.example#fragment"]) {
   assert.throws(()=>authAdminJobUrl({NODE_ENV:"production",AUTH_ADMIN_JOB_ORIGIN:origin}));
 }
 assert.throws(()=>authAdminJobUrl({NODE_ENV:"production"}));
 assert.throws(()=>authAdminJobUrl({NODE_ENV:"production",VERCEL_URL:"trusted.vercel.app.evil.example"}));
});
test("no secret is sent without trusted configuration, and redirects are forbidden",async()=>{
 let calls=0;
 const transport: typeof fetch = async(input,init)=>{
   calls++;assert.equal(String(input),"https://trusted.example/api/jobs/auth-admin");
   assert.equal(init?.redirect,"error");assert.equal(init?.cache,"no-store");
   assert.ok(init?.signal);assert.equal(new Headers(init?.headers).get("x-job-token"),"synthetic-token");
   return new Response(JSON.stringify({ok:true,data:{userId:"synthetic"}}));
 };
 await assert.rejects(sendAuthAdminJob({NODE_ENV:"production"},"synthetic-token",{},transport));
 assert.equal(calls,0);
 assert.deepEqual(await sendAuthAdminJob({NODE_ENV:"production",AUTH_ADMIN_JOB_ORIGIN:"https://trusted.example"},"synthetic-token",{action:"synthetic"},transport),{userId:"synthetic"});
 assert.equal(calls,1);
});
