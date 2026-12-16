import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseClassCapacity,SUGGESTED_CLASS_CAPACITY} from "../../src/lib/academico/class-capacity";
import {reviewDocumentSelection,timetableProposalMessage} from "../../src/lib/academico/operational-preflight";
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
 const ui=read("components/escola/horarios/HorarioEditor.tsx");
 const proposal=ui.slice(ui.indexOf("const proposal=await generateTimetableDraft("));
 const confirmation=proposal.indexOf('await confirm({title:"Rever proposta de horário"');
 assert.ok(confirmation>=0&&confirmation<proposal.indexOf("editGrid(proposal.grid"));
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
 for(const p of ["components/escola/settings/CurriculumConfigurationWorkspace.tsx","components/escola/settings/PendingCurriculumResolution.tsx","components/escola/horarios/HorarioEditor.tsx"])assert.match(read(p),/await reviewCurriculumPublication/);
});
