import assert from "node:assert/strict"
import { test } from "node:test"
import { loadMarkedDocumentRows, raaDocumentKey } from "../../src/lib/pedagogico/raa-document-contract"
const a="00000000-0000-4000-8000-000000000001", b="00000000-0000-4000-8000-000000000002", c="00000000-0000-4000-8000-000000000003", d="00000000-0000-4000-8000-000000000004"
const rows = [1,2,3].map(trimestre=>({matricula_id:a,turma_disciplina_id:b,trimestre,mac:trimestre===1?0:12,npt:trimestre===3?null:14,mt:trimestre===3?null:7,mfd_percurso:null}))
test("document projection preserves zero and incomplete exam MT3", async()=>{
 const client={rpc:async(name:string,args:any)=>{assert.equal(name,"raa_document_period_rows_v1");assert.equal(args.p_escola_id,c);assert.equal(args.p_turma_id,d);assert.deepEqual(args.p_offerings,[b]);assert.deepEqual(args.p_matriculas,[a]);return {data:rows,error:null}}}
 const result=await loadMarkedDocumentRows(client,c,d,[b],[a])
 assert.equal(result.get(raaDocumentKey(a,b,1))?.mac,0)
 assert.equal(result.get(raaDocumentKey(a,b,3))?.mt,null)
})
test("document projection rejects truncated, foreign or duplicated response",async()=>{
 for(const data of [rows.slice(0,2),[rows[0],rows[0],rows[2]],[rows[0],rows[1],{...rows[2],matricula_id:c}]]){
  await assert.rejects(loadMarkedDocumentRows({rpc:async()=>({data,error:null})},c,d,[b],[a]),/RAA_DOCUMENT_SCOPE/)
 }
 await assert.rejects(loadMarkedDocumentRows({rpc:async()=>({data:null,error:{message:"denied"}})},c,d,[b],[a]),/RAA_DOCUMENT_FRESH_READ_FAILED/)
})


test("marked batch without actor fails closed; unmarked batch remains unchanged",async()=>{
 assert.equal((await loadMarkedDocumentRows(null,c,d,[],[a])).size,0)
 await assert.rejects(loadMarkedDocumentRows(null,c,d,[b],[a]),/RAA_DOCUMENT_ACTOR_REQUIRED/)
 await assert.rejects(loadMarkedDocumentRows(null,c,d,[b],[]),/RAA_DOCUMENT_ACTOR_REQUIRED/)
})

test("pedagogical batch uses the exact reservation-bound reader, never falls back", async()=>{
 const scope={jobId:a,periodId:b,actorId:c,token:d}
 const client={rpc:async(name:string,args:any)=>{
  assert.equal(name,"pauta_lote_raa_rows_v1")
  assert.deepEqual(args,{p_job:a,p_school:c,p_turma:d,p_period:b,p_actor:c,p_token:d,p_offerings:[b],p_matriculas:[a]})
  return {data:rows,error:null}
 }}
 assert.equal((await loadMarkedDocumentRows(client,c,d,[b],[a],scope)).size,3)
 let calls=0
 await assert.rejects(loadMarkedDocumentRows({rpc:async(name:string)=>{
  calls++; assert.equal(name,"pauta_lote_raa_rows_v1")
  return {data:null,error:{message:"DOCUMENT_BATCH_ACTOR_FORBIDDEN"}}
 }},c,d,[b],[a],scope),/RAA_DOCUMENT_FRESH_READ_FAILED/)
 assert.equal(calls,1)
})
