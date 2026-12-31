import assert from "node:assert/strict";
import test from "node:test";
import {NextResponse} from "next/server";
import {courseApply,courseRead,courseRoleAllowed} from "../../src/lib/institutional-access/course-organization";

const ids=Array.from({length:9},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`);
const [school,student,year,matricula,source,target,courseA,courseB,classe]=ids;
const revision="a".repeat(32);
const base={ok:true,matricula_id:matricula,turma_atual_id:source,ano_letivo_id:year,ano_letivo:2026};
const plan={matricula_id:matricula,turma_origem_id:source,turma_destino_id:target,session_id:year,
 revision,blockers:[],equivalent_count:14,history_only_count:4,finance_count:11,conclusions_count:10,
 vagas_restantes:62,mudanca_turno:false,
 grades:[{discipline_name:"Português",component:"MAC",disposition:"equivalent",note_id:ids[0],private_value:15}],
 internal_fee:{private:true}};
const read={year,student,source:null,target:null};
const write={year,student,source,target,revision,reason:"Correcção da matrícula",confirm:true};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status});
const failure=(error:{code?:string})=>reply({ok:false,code:error.code},error.code==="42501"?403:409);
type Context=Parameters<typeof courseRead>[0];
function fixture(opts:{allowed?:boolean;source?:unknown;plan?:unknown;writeResult?:unknown;rpcError?:string}={}){
 const calls:{name:string;args:Record<string,unknown>}[]=[];
 const filters:unknown[][]=[];
 const row=(id:string,curso_id:string)=>({id,nome:"11.ª I",curso_id,classe_id:classe,classe_num:11,turno:"T",ano_letivo:2026});
 const ctx={
  courseAllowed:opts.allowed??true,
  db:{async rpc(name:string,args:Record<string,unknown>){
    calls.push({name,args});
    if(name==="klasse_class_organization_preview_v1")return {data:opts.source??base,error:null};
    if(name==="preview_course_transfer_v1")return {data:opts.plan??plan,error:null};
    if(name==="reconcile_course_transfer_v1")return opts.rpcError?{data:null,error:{code:opts.rpcError}}:{data:opts.writeResult??{ok:true,matricula_id:matricula,turma_destino_id:target},error:null};
    throw Error("Unexpected RPC");
  }},
  client:{from(table:string){
   filters.push(["from",table]);
   const query={
    select(...args:unknown[]){filters.push(["select",...args]);return this},
    eq(...args:unknown[]){filters.push(["eq",...args]);return this},
    neq(...args:unknown[]){filters.push(["neq",...args]);return this},
    not(...args:unknown[]){filters.push(["not",...args]);return this},
    order(...args:unknown[]){filters.push(["order",...args]);return this},
    limit(...args:unknown[]){filters.push(["limit",...args]);return Promise.resolve({data:[row(target,courseB)],error:null})},
    maybeSingle(){return Promise.resolve({data:row(source,courseA),error:null})},
    in(...args:unknown[]){filters.push(["in",...args]);return Promise.resolve({data:[{id:courseA,nome:"Ciências Económicas"},{id:courseB,nome:"Ciências Humanas"}],error:null})},
   };
   return query;
  }}
 } as unknown as Context;
 return {ctx,calls,filters};
}

test("DP authorised but plain finance, teacher, secretary and super admin cannot enter the reviewed course writer",()=>{
 assert.equal(courseRoleAllowed("diretor_pedagogico"),true);
 for(const role of ["financeiro","professor","secretaria","admin_secretaria","super_admin"])assert.equal(courseRoleAllowed(role),false);
});

test("scoped list uses canonical student, current year, active classes, same grade, distinct course and full names",async()=>{
 const {ctx,calls,filters}=fixture();
 const r=await courseRead(ctx,school,read,reply,failure);
 assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.matricula_id,matricula);assert.deepEqual(body.items.map((x:{id:string;curso_nome:string})=>[x.id,x.curso_nome]),[[source,"Ciências Económicas"],[target,"Ciências Humanas"]]);
 assert.deepEqual(calls,[{name:"klasse_class_organization_preview_v1",args:{p_school:school,p_year:year,p_student:student,p_source:null,p_target:null,p_kind:"individual"}}]);
 for(const expected of [["eq","escola_id",school],["eq","session_id",year],["eq","ano_letivo_id",year],["eq","status_validacao","ativo"],["eq","status_fecho","ABERTO"],["eq","classe_num",11],["neq","curso_id",courseA],["limit",201]])assert.ok(filters.some(x=>JSON.stringify(x)===JSON.stringify(expected)),JSON.stringify(expected));
});

test("preview exposes only essential counts, labels and revision; no private financial or note data",async()=>{
 const {ctx,calls}=fixture();const r=await courseRead(ctx,school,{...read,target},reply,failure);
 assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.allow,true);assert.equal(body.requer_confirmacao_historico,true);
 assert.equal(body.course_reconciliation.equivalent_count,14);assert.equal(body.course_reconciliation.history_only_count,4);
 assert.deepEqual(body.course_reconciliation.grades,[{discipline_name:"Português",component:"MAC",disposition:"equivalent"}]);
 assert.equal(body.internal_fee,undefined);
 assert.equal(calls[1].name,"preview_course_transfer_v1");
 assert.deepEqual(calls[1].args,{p_escola_id:school,p_matricula_id:matricula,p_turma_destino_id:target});
});

test("blocked or mismatched preview refuses authorisation",async()=>{
 let f=fixture({plan:{...plan,blockers:["periodo_fechado_ou_invalido"]}});
 let r=await courseRead(f.ctx,school,{...read,target},reply,failure);
 assert.equal((await r.json()).allow,false);
 f=fixture({plan:{...plan,turma_origem_id:target}});
 r=await courseRead(f.ctx,school,{...read,target},reply,failure);assert.equal(r.status,409);
});
test("no confirmation, insufficient role, stale source or missing student can never call writer",async()=>{
 for(const [opts,input,status] of [
  [{},{...write,confirm:false},409],
  [{allowed:false},write,403],
  [{},{...write,source:target},409],
  [{},{...write,student:null},400],
 ] as const){
  const {ctx,calls}=fixture(opts);const r=await courseApply(ctx,school,input,reply,failure);
  assert.equal(r.status,status);assert.ok(!calls.some(c=>c.name==="reconcile_course_transfer_v1"));
 }
});
test("confirmed revision invokes existing writer once; mismatch and stale revision fail closed",async()=>{
 let f=fixture();let r=await courseApply(f.ctx,school,write,reply,failure);
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,transferred:1,matricula_id:matricula,target_turma_id:target});
 assert.deepEqual(f.calls[1],{name:"reconcile_course_transfer_v1",args:{p_escola_id:school,p_matricula_id:matricula,p_turma_destino_id:target,p_revision:revision,p_motivo:write.reason}});
 f=fixture({rpcError:"40001"});r=await courseApply(f.ctx,school,write,reply,failure);assert.equal(r.status,409);
 f=fixture({writeResult:{ok:true,matricula_id:target,turma_destino_id:target}});r=await courseApply(f.ctx,school,write,reply,failure);assert.equal(r.status,502);
});
