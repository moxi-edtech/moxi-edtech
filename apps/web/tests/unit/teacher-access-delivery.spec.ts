import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("teacher create separates committed registration from delivery and logs resolved mail failure",()=>{
 const route=read("app/api/escolas/[id]/professores/create/route.ts");
 assert.match(route,/if \(!sent.ok\) emitObs\('error', 200, \{ error_code: 'CREDENTIALS_DELIVERY_FAILED'/);
 assert.match(route,/registrationStatus: 'completed'/);
 assert.match(route,/deliveryStatus: emailStatus.ok \? 'accepted' : 'unconfirmed'/);
});
test("reset returns manual credential only after confirmed generation and never waits on email",()=>{
 const route=read("app/api/escolas/[id]/professores/[profileId]/reset-password/route.ts");
 assert.match(route,/deliveryStatus: 'manual'/);
 assert.ok(route.indexOf("p_generation: generation")<route.indexOf("senha_temp: tempPassword"));
 assert.doesNotMatch(route,/sendMail|buildCredentialsEmail/);
 assert.match(route,/memberships.data\?\.length !== 1/);
});
test("edit conflict is coded and correlated without PII in diagnostic log",()=>{
 const route=read("app/api/escolas/[id]/professores/[profileId]/update/route.ts");
 for(const code of ["BI_ALREADY_REGISTERED","INVALID_SKILLS","EMAIL_STALE","EMAIL_IN_USE","EMAIL_SHARED_IDENTITY","EMAIL_BASELINE_MISSING","EMAIL_UPDATE_UNCONFIRMED","TEACHER_UPDATE_CONFLICT"]) assert.ok(route.includes("conflict('"+code+"'"),code);
 assert.match(route,/console.warn\(\{ event: 'academico.professor_update', request_id: requestId, error_code: code, http_status: status \}\)/);
 assert.match(route,/authorizeTeacherManage/);
 assert.match(route,/\.neq\('profile_id', profileId\)/);
});
