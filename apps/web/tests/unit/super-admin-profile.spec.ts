import test from "node:test";
import assert from "node:assert/strict";
import {PersonalProfileCommandSchema,parseGlobalProfileContext,parseProfileHistory} from "../../src/lib/institutional-access/super-admin-profile.ts";
const userId="00000000-0000-4000-8000-000000000001";
const other="00000000-0000-4000-8000-000000000002";
const valid={userId,mode:"profile",updates:{nome:" Nome ",telefone:"923000001"},expected:{nome:"Original",telefone:null}};
test("personal profile command refuses all authority, account and context mutations",()=>{
 assert.equal(PersonalProfileCommandSchema.parse(valid).updates.nome,"Nome");
 for(const key of ["role","global_role","papel_escola","escola_id","email","email_auth","deleted_at","user_id","password","app_metadata"]){
  assert.equal(PersonalProfileCommandSchema.safeParse({...valid,updates:{...valid.updates,[key]:"forged"}}).success,false,key);
 }
 assert.equal(PersonalProfileCommandSchema.safeParse({...valid,actorId:other}).success,false);
 assert.equal(PersonalProfileCommandSchema.safeParse({...valid,updates:{nome:"",telefone:null}}).success,false);
 assert.equal(PersonalProfileCommandSchema.safeParse({...valid,updates:{nome:"Valid",telefone:"abc"}}).success,false);
 assert.equal(PersonalProfileCommandSchema.safeParse({...valid,updates:{nome:"Valid",telefone:null}}).success,true);
 assert.equal(PersonalProfileCommandSchema.safeParse({...valid,updates:{nome:"Valid",telefone:"old-format"},expected:{nome:"Original",telefone:"old-format"}}).success,true);
});
test("global profile context is bound to subject and does not expose hidden fields",()=>{
 const ctx={version:1,user_id:userId,name:"Synthetic",email:"a@example.invalid",phone:null,formation_link:false,managed:true,
  memberships:[{id:other,school_id:userId,school_name:"Synthetic",state:"active",legacy_role:"professor",authority_read:false}],
  security:{auth_present:true,blocked_until:null,sessions:2,access_token:"secret"}};
 const parsed=parseGlobalProfileContext(ctx,userId);
 assert.equal(parsed?.memberships.length,1);
 assert.equal("access_token" in parsed!.security,false);
 assert.equal(parseGlobalProfileContext(ctx,other),null);
 assert.equal(parseGlobalProfileContext({...ctx,memberships:[ctx.memberships[0],ctx.memberships[0]]},userId),null);
 assert.equal(parseGlobalProfileContext({...ctx,security:{...ctx.security,sessions:-1}},userId),null);
});
test("administrative history exposes only bounded operation metadata",()=>{
 const history={version:1,user_id:userId,events:[{action:"UPDATE",at:"2026-12-08T10:00:00+00:00",before:{password:"secret"}}]};
 assert.deepEqual(parseProfileHistory(history,userId)?.events,[{action:"UPDATE",at:"2026-12-08T10:00:00+00:00"}]);
 assert.equal(parseProfileHistory(history,other),null);
 assert.equal(parseProfileHistory({...history,events:[{action:"FORGED",at:"2026-12-08T10:00:00+00:00"}]},userId),null);
});
