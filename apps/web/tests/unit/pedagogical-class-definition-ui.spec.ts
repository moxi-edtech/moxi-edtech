import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {classDefinitionDraft,prepareClassDefinitionBatch,classDefinitionBatchSchema,saveClassDefinitionBatch,ClassDefinitionSaveError} from "../../src/lib/academico/class-definition-batch";
const school="00000000-0000-4000-8000-000000000001",course="30000000-0000-4000-8000-000000000001",id="40000000-0000-4000-8000-000000000001";
const source=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");
test("class modal preserves nullable original shift and sends only changed drafts with CAS",()=>{
 const original=classDefinitionDraft({id,nome:"10ª Classe",turno:null},true);
 assert.equal(original.turno,null);
 const draft={...original,turno:"T",isDirty:true};
 const added={id:"new",nome:"11ª Classe",turno:"M",isNew:true};
 const result=prepareClassDefinitionBatch(course,[draft,added,{...original,id:"unchanged"}]);
 assert.equal(result.success,true);
 if(!result.success)return;
 assert.deepEqual(result.data,{curso_id:course,rows:[
  {id,nome:"10ª Classe",turno:"T",expected_nome:"10ª Classe",expected_turno:null},
  {id:null,nome:"11ª Classe",turno:"M",expected_nome:null,expected_turno:null}
 ]});
 assert.equal(prepareClassDefinitionBatch(course,[{...original,isDirty:true}]).success,false);
});
test("reject malformed, duplicate and oversized class batches",()=>{
 const row={id,nome:"10ª Classe",turno:"M",expected_nome:"10ª Classe",expected_turno:null};
 for(const rows of [[],[row,row],[{...row,nome:"14ª Classe"}],[{...row,expected_nome:null}],[{...row,escola_id:school}],Array.from({length:51},()=>({...row,id:null,expected_nome:null}))])
  assert.equal(classDefinitionBatchSchema.safeParse({curso_id:course,rows}).success,false);
});
const payload=classDefinitionBatchSchema.parse({curso_id:course,rows:[{id:null,nome:"13ª Classe",turno:"M",expected_nome:null,expected_turno:null}]});
test("one request sends the whole batch to the canonical endpoint",async()=>{
 let calls=0;
 const request=(async(input:RequestInfo|URL,init?:RequestInit)=>{
  calls++;assert.equal(String(input),"/api/escolas/"+school+"/classes");
  assert.equal(init?.method,"PATCH");assert.deepEqual(JSON.parse(String(init?.body)),payload);
  return Response.json({ok:true,data:[{id,nome:"13ª Classe",turno:"M"}]});
 }) as typeof fetch;
 await saveClassDefinitionBatch(school,payload,request);assert.equal(calls,1);
});
test("conflict, network ambiguity, missing writer and malformed success require refresh; no retries",async()=>{
 for(const status of [409,503,403,401,200,400]){
  let calls=0;
  const request=(async()=>{calls++;return Response.json({ok:false,error:"Falha"},{status});}) as typeof fetch;
  await assert.rejects(saveClassDefinitionBatch(school,payload,request),e=>e instanceof ClassDefinitionSaveError&&e.refreshRequired===(status!==400));
  assert.equal(calls,1);
 }
 await assert.rejects(saveClassDefinitionBatch(school,payload,(async()=>{throw new Error("network");}) as typeof fetch),{refreshRequired:true});
});
test("PATCH checks exact actor and school before the approved writer; rollout defaults closed",()=>{
 const route=source("app/api/escolas/[id]/classes/route.ts").split("export async function PATCH")[1];
 assert.ok(route.indexOf("schoolId!==school")<route.indexOf("db.rpc("));
 assert.ok(route.indexOf("canUsePedagogicalClassDefinitions(authority)")<route.indexOf("db.rpc("));
 assert.match(route,/klasse_pedagogical_class_definitions_save_v1/);
 assert.doesNotMatch(route,/\.from\(|supabaseAdmin/);
 const release=source("lib/institutional-access/class-definition-release.server.ts");
 assert.match(release,/KLASSE_PEDAGOGICAL_CLASS_DEFINITIONS_ENABLED==="true"/);
 assert.match(release,/membershipRole==="diretor_pedagogico"/);
 const ui=source("components/escola/settings/CurriculumConfigurationWorkspace.tsx");
 assert.match(ui,/saveClassDefinitionBatch\(escolaId,batch.data\)/);
 assert.match(ui,/classDefinitionEditable&&\(!academicOnly\|\|row.isNew\)/);
 assert.match(ui,/classDefinitionRefreshRequired\s*\|\|\s*classDefinitionLock\.current/);
 assert.match(source("app/escola/[id]/direccao/page.tsx"),/canEditClassDefinitions=\{canUsePedagogicalClassDefinitions\(authority\)\}/);
});
