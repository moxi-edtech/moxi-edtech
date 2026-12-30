import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseClassCapacity,SUGGESTED_CLASS_CAPACITY} from "../../src/lib/academico/class-capacity";
import {reviewDocumentSelection,timetableProposalMessage,readCurriculumVersionScope} from "../../src/lib/academico/operational-preflight";
const read=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
test("capacity is explicitly chosen, suggested only, and bounded",()=>{
 assert.equal(SUGGESTED_CLASS_CAPACITY,70);
 for(const v of [""," ","0","81","1.5","NaN","1e1"])assert.equal(parseClassCapacity(v),null);
 for(const n of [1,35,70,80])assert.equal(parseClassCapacity(String(n)),n);
 const ui=read("components/escola/settings/CurriculumConfigurationWorkspace.tsx");
 assert.match(ui,/setGenerationCapacity\(""/);
 assert.match(ui,/capacity=parseClassCapacity\(generationCapacity\)/);
 assert.match(ui,/capacidadeMaxima:capacity/);
});
test("document preflight prevents stale, unavailable and pending selections without blocking historical certificates",()=>{
 const rows=[{id:"a",nome:"A",pendencias:0},{id:"b",nome:"B",pendencias:2}];
 assert.deepEqual(reviewDocumentSelection(new Set(["a"]),rows,{historicalCertificate:false,unavailable:false}),{ok:true,ids:["a"]});
 assert.equal(reviewDocumentSelection(new Set(["b"]),rows,{historicalCertificate:false,unavailable:false}).ok,false);
 assert.equal(reviewDocumentSelection(new Set(["c"]),rows,{historicalCertificate:false,unavailable:false}).ok,false);
 assert.equal(reviewDocumentSelection(new Set(["a"]),rows,{historicalCertificate:false,unavailable:true}).ok,false);
 assert.equal(reviewDocumentSelection(new Set(["b"]),rows,{historicalCertificate:true,unavailable:false}).ok,true);
});
test("timetable proposal states before/after and leaves official version untouched",()=>{
 assert.match(timetableProposalMessage(5,8,[{missing:2}],"Matemática por rever"),/5 → 8.*2 tempo.*Matemática.*oficial não é alterado/);
 const ui=read("components/institutional-access/DirectorTimetableEditor.tsx");
 const generate=ui.slice(ui.indexOf("async function generate()"),ui.indexOf("async function save("));
 const confirmation=generate.indexOf("await confirm(regenerateConfirmation)");
 assert.ok(confirmation>=0&&confirmation<generate.indexOf("await generateTimetableDraft(")&&confirmation<generate.indexOf("editItems("));
 assert.doesNotMatch(generate,/saveTimetableRevision|save\(true/);
});
test("curriculum preflight uses the authorized route and returns before the canonical writer",()=>{
 const route=read("app/api/escola/[id]/admin/curriculo/publish/route.ts");
 const start=route.indexOf("if (parsed.data.previewOnly)");
 assert.ok(start>route.indexOf("await authorizeCurriculumOperation"));
 assert.ok(start>route.indexOf("await resolveAcademicYearContext"));
 assert.ok(start<route.indexOf("rpc('curriculo_publish_reviewed_v1'"));
 assert.match(route,/exactAssessmentCount:impact\.assessments_created/);
 assert.match(route,/p_expected_digest:parsed\.data\.expectedImpactDigest/);
 assert.match(route,/CURRICULUM_IMPACT_CONFIRM_REQUIRED/);
 assert.match(read("lib/academico/curriculum-publication-client.ts"),/expectedImpactDigest:digest/);
 assert.match(read("components/secretaria/TurmaCurriculoModal.tsx"),/confirmCurriculumImpact/);
 for(const p of ["components/escola/settings/CurriculumConfigurationWorkspace.tsx","components/escola/settings/PendingCurriculumResolution.tsx"])assert.match(read(p),/await reviewCurriculumPublication/);
});

test("bounded curriculum scope reader rejects incomplete scope; preview uses a single SQL projection",async()=>{
 const rows=Array.from({length:200},(_,i)=>({id:String(i+1).padStart(3,"0")}));
 for(const size of [0,1,50,51,100,200]){
  const calls:{after:string|null;limit:number}[]=[];
  const result=await readCurriculumVersionScope(async(after,limit)=>{
   calls.push({after,limit});
   const remaining=rows.slice(0,size).filter(row=>after===null||row.id>after);
   return {data:remaining.slice(0,limit),count:remaining.length,error:null};
  });
  assert.deepEqual(result,rows.slice(0,size));
  assert.equal(calls.length,Math.max(1,Math.ceil(size/50)));
  assert.ok(calls.every(c=>c.limit===50));
  assert.deepEqual(calls.map(c=>c.after),Array.from({length:calls.length},(_,i)=>i===0?null:rows[i*50-1].id));
 }
 assert.equal(await readCurriculumVersionScope(async()=>({data:rows.slice(0,50),count:201,error:null})),null);
 assert.equal(await readCurriculumVersionScope(async()=>({data:rows.slice(0,49),count:51,error:null})),null);
 assert.equal(await readCurriculumVersionScope(async(after)=>after===null?{data:rows.slice(0,50),count:51,error:null}:{data:[],count:0,error:null}),null);
 assert.equal(await readCurriculumVersionScope(async(after)=>after===null?{data:rows.slice(0,50),count:51,error:null}:{data:[rows[49]],count:1,error:null}),null);
 const route=read("app/api/escola/[id]/admin/curriculo/publish/route.ts");
 assert.match(route,/rpc\(\x27curriculo_publication_impact_v1\x27/);
 assert.doesNotMatch(route,/versionQuery\.limit\(200\)/);
});
