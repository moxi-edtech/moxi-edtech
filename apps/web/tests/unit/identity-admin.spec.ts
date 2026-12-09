import test from "node:test";
import assert from "node:assert/strict";
import {parseIdentityDirectory,parseIdentityOverview,parseIdentityGrants,identityAdminHref} from "../../src/lib/institutional-access/identity-admin.ts";
const school="00000000-0000-4000-8000-000000000100",other="00000000-0000-4000-8000-000000000200",id="00000000-0000-4000-8000-000000000101";
const m={id,user_id:id,name:"Synthetic",state:"active",assignments:[{role:"Professor",scope:"teaching",status:"active",until:null,capabilities:["grades.read"],scope_labels:[]}],events:[]};
const reply={version:1,school_id:school,school_name:"Synthetic School",scope:"all",authoritative:false,members:[m]};
test("directory bound to actual school, portal and requested member; never authoritative",()=>{
 assert.equal(parseIdentityDirectory(reply,school,"operacoes",id)?.members[0].id,id);
 assert.equal(parseIdentityDirectory(reply,school,"admin"),null);
 assert.equal(parseIdentityDirectory(reply,other,"operacoes"),null);
 assert.equal(parseIdentityDirectory(reply,school,"operacoes",other),null);
 assert.equal(parseIdentityDirectory({...reply,authoritative:true},school,"operacoes"),null);
 assert.equal(parseIdentityDirectory({...reply,members:[m,m]},school,"operacoes"),null);
 assert.equal(parseIdentityDirectory({...reply,members:[{...m,assignments:[{...m.assignments[0],scope:"global"}]}]},school,"operacoes"),null);
 assert.equal(parseIdentityDirectory({...reply,scope:"academic"},school,"admin")?.scope,"academic");
});
test("malformed responses fail closed rather than displaying zero or invented rows",()=>{
 for(const v of [null,{}, {...reply,members:null},{...reply,members:[{...m,state:"unknown"}]},{...reply,members:[{...m,events:[{action:"assign",role:null,at:"bad"}]}]}]){
   assert.equal(parseIdentityDirectory(v,school,"superadmin"),null);
 }
 const overview={version:1,schools:1,active_identities:2,active_assignments:4,active_delegations:0,suspended_memberships:0,events:[]};
 assert.deepEqual(parseIdentityOverview(overview),overview);
 assert.equal(parseIdentityOverview({...overview,active_identities:-1}),null);
 const grant={id,user_id:id,school_id:school,school_name:"School",state:"active",assignments:m.assignments};
 assert.equal(parseIdentityGrants({version:1,memberships:[grant],managed_users:[id]},[id])?.memberships.length,1);
 assert.equal(parseIdentityGrants({version:1,memberships:[grant],managed_users:[id]},[other]),null);
});
test("navigation preserves school and exact portal without query injection",()=>{
 assert.equal(identityAdminHref("/escola/x/admin/gestao-acessos",{q:"a&school=bad",member:id}),"/escola/x/admin/gestao-acessos?q=a%26school%3Dbad&member="+id);
});
