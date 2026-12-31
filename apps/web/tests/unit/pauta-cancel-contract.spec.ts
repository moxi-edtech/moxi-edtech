import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import { randomUUID } from "node:crypto";

const appRoot=existsSync("apps/web/src")?"apps/web/":"";
const root = appRoot+"src/app/api/secretaria/documentos-oficiais/lote/";
const id = "00000000-0000-4000-8000-000000000001";
const actor = "00000000-0000-4000-8000-000000000002";
const school = "00000000-0000-4000-8000-000000000003";
const clazz = "00000000-0000-4000-8000-000000000004";
const year = "00000000-0000-4000-8000-000000000005";
const period = "00000000-0000-4000-8000-000000000006";
const stamp = "2026-12-30T12:00:00+00:00";
class PedagogicalDocumentError extends Error {
 constructor(readonly status:number,message:string){super(message);}
}
const response={json:(data:any,opts:any={})=>({data,status:opts.status??200})};
const req=(body:any)=>({url:"https://example.invalid/route",headers:{get:()=>null},json:async()=>body});
function route(path:string,mocks:Record<string,any>){
 const source=readFileSync(root+path+"/route.ts","utf8");
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports:Record<string,any>={};
 new Function("require","exports",js)((name:string)=>{
  assert.ok(name in mocks,"Unhandled import: "+name);
  return mocks[name];
 },exports);
 return exports.POST;
}
function authState({pedagogical=true,allowed=true,unauth=false}={}){
 return {
  "next/server":{NextResponse:response},
  "zod":{z},
  "@/lib/tenant/resolveEscolaIdForUser":{resolveEscolaIdForUser:async()=>school},
  "@/lib/escola/disciplinas":{authorizePedagogicalOperation:async()=>({pedagogical,allowed}),authorizeTurmasManage:async()=>({allowed})},
  actor:unauth?null:{id:actor},
 };
}
async function cancelRun(opts:{dp?:boolean;allowed?:boolean;actorResult?:any;serviceResult?:any;unauth?:boolean}){
 const calls:Array<{role:string;name:string;args:any}>=[];
 const auth=authState({pedagogical:opts.dp,allowed:opts.allowed,unauth:opts.unauth});
 const actorDb={auth:{getUser:async()=>({data:{user:auth.actor}})},rpc:async(name:string,args:any)=>{
  calls.push({role:"actor",name,args});return opts.actorResult;
 }};
 const admin={rpc:async(name:string,args:any)=>{calls.push({role:"service",name,args});return opts.serviceResult;}};
 const post=route("cancel",{...auth,
  "@/lib/supabaseServer":{supabaseServerTyped:async()=>actorDb},
  "@/lib/supabaseServerRole":{supabaseServerRole:()=>admin},
  "@/lib/institutional-access/documents.server":{PedagogicalDocumentError,documentRpcError:(e:any)=>{
   throw new PedagogicalDocumentError(e.code==="42501"?403:409,"denied");
  }},
 });
 return {result:await post(req({job_id:id})),calls};
}
test("DP cancellation finalizes only its exact authenticated request, preserving staff path",async()=>{
 const action={data:{job_id:id,dispatch:false}};
 let r=await cancelRun({actorResult:action,serviceResult:{data:{status:"CANCELLED"}}});
 assert.equal(r.result.status,200);assert.equal(r.result.data.status,"CANCELLED");
 assert.deepEqual(r.calls,[{role:"actor",name:"klasse_pedagogical_document_job_action_v1",args:{p_school:school,p_job:id,p_action:"cancel"}},
  {role:"service",name:"pautas_lote_cancel_v1",args:{p_job_id:id,p_escola_id:school,p_request:false}}]);
 r=await cancelRun({actorResult:action,serviceResult:{data:{status:"CANCEL_REQUESTED"}}});
 assert.equal(r.result.status,202);assert.equal(r.result.data.status,"CANCEL_REQUESTED");
 r=await cancelRun({actorResult:{error:{code:"42501"}}});
 assert.equal(r.result.status,403);assert.equal(r.calls.length,1);
 r=await cancelRun({actorResult:{data:{job_id:actor,dispatch:false}}});
 assert.equal(r.result.status,409);assert.equal(r.calls.length,1);
 r=await cancelRun({actorResult:{error:{code:"23514",message:"DOCUMENT_JOB_STATE_INVALID"}}});
 assert.equal(r.result.status,409);assert.match(r.result.data.error,/já terminou/);assert.equal(r.calls.length,1);
 r=await cancelRun({dp:false,actorResult:{data:{status:"CANCELLED"}}});
 assert.equal(r.result.status,200);assert.deepEqual(r.calls,[{role:"actor",name:"pautas_lote_cancel_v1",args:{p_job_id:id,p_escola_id:school,p_request:true}}]);
 r=await cancelRun({allowed:false});assert.equal(r.result.status,403);assert.equal(r.calls.length,0);
});
const normalJob={id,tipo:"trimestral",created_by:actor,escola_id:school,status:"PROCESSING",cancel_requested_at:null,ano_letivo_id:year,periodo_letivo_id:period,idempotency_key:"pedagogical-doc-v1:fixture"};
async function processRun(opts:{
 initial:any;current?:any;latest?:any;finalStatus?:string;claim?:any;verify?:boolean;metadata?:boolean;
}){
 const calls:string[]=[];
 const auth=authState();
 let reads=0;
 const actorDb={
  auth:{getUser:async()=>({data:{user:auth.actor}}),getSession:async()=>({data:{session:{access_token:"signed",user:auth.actor}}})},
  rpc:async(name:string)=>{calls.push("actor:"+name);return name==="klasse_pedagogical_job_metadata_v1"
   ?{data:{job:{id:opts.metadata===false?actor:id}}}
   :{data:opts.verify!==false};},
 };
 const admin={
  from:(table:string)=>{
   let selection="";
   const query:any={
    select:(s:string)=>{selection=s;return query;},eq:()=>query,
    maybeSingle:async()=>{if(reads++===0)return {data:opts.initial};if(selection==="status,cancel_requested_at")return {data:opts.current};return {data:opts.latest};},
    then:(resolve:Function)=>resolve({data:[{turma_id:clazz,status:"QUEUED"}]}),
   };return query;
  },
  rpc:async(name:string,args:any)=>{
   calls.push("service:"+name);
   if(name==="pautas_lote_cancel_v1"){assert.equal(args.p_request,false);return {data:{status:opts.finalStatus}};}
   if(name==="pautas_lote_http_claim_v1")return {data:opts.claim};
   if(name==="pautas_lote_http_release_v1")return {data:true};
   throw new Error("Unexpected RPC "+name);
  },
 };
 const post=route("processar",{...auth,
  "node:crypto":{randomUUID},
  "@/lib/supabaseServer":{supabaseServerTyped:async()=>actorDb},
  "@/lib/supabaseServerRole":{supabaseServerRole:()=>admin},
  "@/lib/academico/matricula-curricular":{curricularSelectionEnabled:()=>true},
  "@/inngest/functions/pautas-lote":{executePautasLote:async()=>{calls.push("worker");return {};}},
 });
 return {result:await post(req({job_id:id,escola_id:school})),calls};
}
test("direct processor distinguishes cancelled terminal state from genuine failure and success",async()=>{
 for(const [status,cancel_requested_at,expected] of [
  ["FAILED",stamp,"CANCELLED"],["FAILED",null,"FAILED"],["SUCCESS",null,"SUCCESS"],["SUCCESS",stamp,"SUCCESS"],
 ]){
  const r=await processRun({initial:{...normalJob,status,cancel_requested_at}});
  assert.deepEqual(r.result.data,{ok:true,terminal:true,status:expected});
  assert.deepEqual(r.calls,[]);
 }
});
test("direct processor confirms previously requested cancellation without taking a claim",async()=>{
 const initial={...normalJob,cancel_requested_at:stamp};
 const pending=await processRun({initial,finalStatus:"CANCEL_REQUESTED"});
 assert.equal(pending.result.status,202);assert.deepEqual(pending.result.data,{ok:true,terminal:false,status:"CANCEL_REQUESTED"});
 assert.deepEqual(pending.calls,["actor:klasse_pedagogical_job_metadata_v1","service:pautas_lote_cancel_v1"]);
 const denied=await processRun({initial,metadata:false,finalStatus:"CANCELLED"});
 assert.equal(denied.result.status,403);assert.deepEqual(denied.calls,["actor:klasse_pedagogical_job_metadata_v1"]);
});
test("direct processor rechecks the claim race and confirms only the authenticated request",async()=>{
 const r=await processRun({initial:normalJob,claim:{terminal:true,status:"PROCESSING"},
  current:{status:"PROCESSING",cancel_requested_at:stamp},finalStatus:"CANCELLED"});
 assert.deepEqual(r.result.data,{ok:true,terminal:true,status:"CANCELLED"});
 assert.deepEqual(r.calls,["actor:klasse_pedagogical_document_verify_v1","service:pautas_lote_http_claim_v1","service:pautas_lote_cancel_v1"]);
 const completed=await processRun({initial:normalJob,claim:{terminal:true,status:"FAILED"},current:{status:"FAILED",cancel_requested_at:null}});
 assert.deepEqual(completed.result.data,{ok:true,terminal:true,status:"FAILED"});
 assert.ok(!completed.calls.includes("service:pautas_lote_cancel_v1"));
});
test("direct worker result preserves the distinction even when cancellation arrives during execution",async()=>{
 const claim={status:"CLAIMED",job_id:id,tipo:"trimestral",periodo_letivo_id:period,ano_letivo_id:year,turma_ids:[clazz],created_at:stamp};
 const r=await processRun({initial:normalJob,claim,latest:{status:"FAILED",cancel_requested_at:stamp,processed:1,total_turmas:1}});
 assert.equal(r.result.status,200);assert.equal(r.result.data.status,"CANCELLED");
 assert.ok(r.calls.includes("worker"));assert.ok(r.calls.includes("service:pautas_lote_http_release_v1"));
});
test("UI cancellation does not abort active request; late transport errors cannot overwrite accepted cancellation",()=>{
 const ui=readFileSync(appRoot+"src/components/secretaria/DocumentosOficiaisBatchClient.tsx","utf8");
 const handler=ui.slice(ui.indexOf("const handleCancel ="),ui.indexOf("const handleOpenPendencias ="));
 assert.match(handler,/cancelPendingRef.current=jobId/);assert.doesNotMatch(handler,/\.abort\(/);
 assert.match(handler,/!confirmed\|\|!directRef.current/);
 assert.match(ui,/cancelPendingRef.current===jobId\)return/);
 assert.match(ui,/cancelPendingRef.current!==jobId\)setToast/);
 assert.match(ui,/json.status==="CANCELLED"\)setToast\(\{message:"Lote cancelado.",type:"success"/);
});
