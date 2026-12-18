import assert from 'node:assert/strict';
import {test} from 'node:test';
import {IdentityAssignmentCommandSchema,assignIdentityRoles,IdentityAssignmentError} from '../../src/lib/institutional-access/identity-assignment.ts';
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const grant={role:'teacher',operationId:id(3),validUntil:'2027-01-01T00:00:00Z'};
const raw={mode:'institutional_assign',userId:id(2),reason:'reviewed grant',grants:[grant,{...grant,role:'secretary',operationId:id(4)}]};
const command=IdentityAssignmentCommandSchema.parse(raw);
const reply={school_id:id(1),user_id:id(2),authoritative:false,grants:command.grants.map((g,i)=>({role:g.role,operation_id:g.operationId,assignment_id:id(10+i)}))};
test('strict command rejects duplicate roles or operation ids and authority fields',()=>{
 for(const bad of [{...raw,actorId:id(5)},{...raw,grants:[]},{...raw,grants:[grant,{...grant,operationId:id(4)}]},{...raw,grants:[grant,{...grant,role:'secretary'}]},{...raw,grants:[{...grant,role:'admin'}]},{...raw,grants:[{...grant,validUntil:'infinity'}]}])
  assert.equal(IdentityAssignmentCommandSchema.safeParse(bad).success,false);
});
test('one canonical RPC with immutable retry ids and no effective authority',async()=>{
 const calls:unknown[]=[];
 const client={rpc:async(name:string,args:Record<string,unknown>)=>{calls.push({name,args});return {data:reply,error:null}}};
 const result=await assignIdentityRoles(client,id(1),command);
 await assignIdentityRoles(client,id(1),command);
 assert.equal(result.authoritative,false);
 assert.equal(result.grants.length,2);
 assert.deepEqual(calls[0],calls[1]);
 assert.deepEqual(calls[0],{name:'klasse_identity_assign_batch',args:{p_school:id(1),p_target:id(2),p_reason:command.reason,p_grants:command.grants.map(g=>({role:g.role,operation_id:g.operationId,valid_until:g.validUntil}))}});
});
test('denials, duplicate ids, unexpected response and unavailable RPC fail closed',async()=>{
 for(const value of [null,{...reply,school_id:id(9)},{...reply,authoritative:true},{...reply,grants:[reply.grants[0]]},{...reply,grants:[reply.grants[0],{...reply.grants[1],assignment_id:reply.grants[0].assignment_id}]}])
  await assert.rejects(assignIdentityRoles({rpc:async()=>({data:value,error:null})},id(1),command));
 for(const [code,status] of [['42501',403],['22023',409],['PGRST202',503]] as const)
  await assert.rejects(assignIdentityRoles({rpc:async()=>({data:null,error:{code}})},id(1),command),e=>e instanceof IdentityAssignmentError&&e.status===status);
});

test('classified batch keeps same role at distinct polos and rejects ambiguous scope',async()=>{
 const scopedRaw={...raw,mode:'institutional_assign_scoped',grants:[
  {...grant,geographicScope:'polo',poloId:id(21)},
  {...grant,operationId:id(4),geographicScope:'polo',poloId:id(22)},
 ]};
 const scoped=IdentityAssignmentCommandSchema.parse(scopedRaw);
 const response={school_id:id(1),user_id:id(2),authoritative:false,grants:scopedRaw.grants.map((g,i)=>({role:g.role,operation_id:g.operationId,assignment_id:id(30+i),geographic_scope:g.geographicScope,polo_id:g.poloId}))};
 const calls:unknown[]=[];
 const client={rpc:async(name:string,args:Record<string,unknown>)=>{calls.push({name,args});return {data:response,error:null}}};
 const result=await assignIdentityRoles(client,id(1),scoped);
 assert.equal(result.authoritative,false);
 assert.deepEqual(calls,[{name:'klasse_identity_assign_scoped_batch',args:{p_school:id(1),p_target:id(2),p_reason:raw.reason,p_grants:scopedRaw.grants.map(g=>({role:g.role,operation_id:g.operationId,valid_until:g.validUntil,geographic_scope:g.geographicScope,polo_id:g.poloId}))}}]);
 for(const grants of [[scopedRaw.grants[0],{...scopedRaw.grants[1],poloId:id(21)}],
  [{...scopedRaw.grants[0],poloId:null}],[{...scopedRaw.grants[0],geographicScope:'unclassified'}],
  [{...scopedRaw.grants[0],geographicScope:'organization',poloId:null}],
  [{...scopedRaw.grants[0],role:'director_general'}]])
  assert.equal(IdentityAssignmentCommandSchema.safeParse({...scopedRaw,grants}).success,false);
 await assert.rejects(assignIdentityRoles({rpc:async()=>({data:{...response,grants:[response.grants[0],{...response.grants[1],polo_id:id(21)}]},error:null})},id(1),scoped),e=>e instanceof IdentityAssignmentError&&e.status===503);
});
