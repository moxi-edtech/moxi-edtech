import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { curricularSelectionSchema, selectedOfferIds, selectedSubjectIds, documentSubjectEligible } from "../../src/lib/academico/matricula-curricular";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
test("official selection retains mandatory offers and excludes unselected options", () => {
 const items = [{offering_id:id(1),disciplina_id:id(11),nome:"Matemática",obrigatoria:true,selected:true},
 {offering_id:id(2),disciplina_id:id(12),nome:"Inglês",obrigatoria:false,selected:true},
 {offering_id:id(3),disciplina_id:id(13),nome:"Francês",obrigatoria:false,selected:false}];
 const selection=curricularSelectionSchema.parse({enabled:true,revision:id(4),items});
 assert.deepEqual([...selectedOfferIds(selection)],[id(1),id(2)]);
 assert.deepEqual([...selectedSubjectIds(selection)],[id(11),id(12)]);
 assert.equal(curricularSelectionSchema.safeParse({enabled:true,revision:id(4),items:[{...items[0],selected:false}]}).success,false);
});
test("academic candidates use the shared offering predicate and activation remains closed", () => {
 const read = (name:string) => readFileSync("../../supabase/migration_candidates/"+name+".sql","utf8");
 const selection=read("matricula_curricular_selection_v1");
 const readers=read("raa_assessment_model_default_readers_v1");
 const progression=read("raa_technical_regime_v1");
 assert.match(selection,/SELECT false \$\$/);
 assert.equal((readers.match(/internal\.matricula_curricular_eligible_v1\(/g)||[]).length,6);
 assert.equal((progression.match(/internal\.matricula_curricular_eligible_v1\(/g)||[]).length,2);
 assert.match(read("matricula_curricular_academic_boundary_v1"),/BEFORE INSERT OR UPDATE ON public\.frequencias/);
});

test("document cells exclude only explicitly unselected catalog subjects", () => {
 const enrollment=id(10);const subject=id(11);const other=id(12);
 const selection=curricularSelectionSchema.parse({enabled:true,revision:id(4),boletim_ready:true,items:[
 {offering_id:id(1),disciplina_id:subject,nome:"Inglês",obrigatoria:false,selected:true},
 {offering_id:id(2),disciplina_id:other,nome:"Francês",obrigatoria:false,selected:false}]});
 const map=new Map([[enrollment,selection]]);
 assert.equal(documentSubjectEligible(map,enrollment,subject),true);
 assert.equal(documentSubjectEligible(map,enrollment,other),false);
 assert.equal(documentSubjectEligible(map,id(99),other),true);
});
test("Secretaria and document builders reuse protected selection",()=>{
 const read=(path:string)=>readFileSync("src/"+path,"utf8");
 assert.match(read("app/api/secretaria/alunos/[id]/curriculo/route.ts"),/matricula_curricular_set_v1/);
 assert.match(read("app/api/secretaria/alunos/[id]/curriculo/route.ts"),/\.eq\("aluno_id",id\)/);
 assert.match(read("components/aluno/DossierSeccoes.tsx"),/canEditCurricular/);
 assert.match(read("lib/pedagogico/pauta-anual.ts"),/loadDocumentCurricularSelections\(supabase, escolaId, matriculaIds, true\)/);
 assert.match(read("lib/pedagogico/pauta-geral.ts"),/mac:"NF"/);
 assert.match(read("lib/pedagogico/pauta-anual.ts"),/mfd:"NF"/);
});

test("professor grade sheet applies the same offering filter before loading grades",()=>{
 const route=readFileSync("src/app/api/professor/pauta/route.ts","utf8");
 assert.match(route,/filterCurricularRoster\(supabase, escolaId, turmaDisciplina\.id, candidates\.map\(row => row\.id\)\)/);
 assert.match(route,/const matriculaRows = candidates\.filter\(row => eligible\.has\(row\.id\)\)/);
 assert.ok(route.indexOf("const eligible = await filterCurricularRoster") < route.indexOf("const matriculaIds = matriculaRows.map"));
});
