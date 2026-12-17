import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {buildDossierGradeMatrix,type DossierGrade} from "../../src/lib/aluno/dossier-grade-matrix";
const grade=(p:Partial<DossierGrade>):DossierGrade=>({id:"n",disciplina_id:"disc",disciplina:"Física",avaliacao:"Prova",tipo:"NPT",trimestre:1,valor:0,nota_max:10,is_isento:false,...p});
test("groups only by canonical subject id and term, retaining real zero and scale",()=>{
 const a=grade({id:"a"}),b=grade({id:"b",disciplina_id:"another",trimestre:2,valor:11,nota_max:20}),exempt=grade({id:"c",trimestre:null,is_isento:true,valor:null});
 const rows=buildDossierGradeMatrix([a,b,exempt,a],[{disciplina_id:"disc",disciplina_nome:"Física",trimestres:[{trimestre:3,nota:null,status:"pendente"}]}]);
 assert.equal(rows.length,2);
 const first=rows.find(r=>r.id==="disc")!;
 assert.deepEqual(first.notas.get(1),[a]);
 assert.deepEqual(first.notas.get(null),[exempt]);
 assert.equal(first.classificacoes.get(3)?.status,"pendente");
 assert.equal(first.classificacoes.has(1),false);
 assert.deepEqual(rows.find(r=>r.id==="another")?.notas.get(2),[b]);
});
test("keeps multiple instruments even when there is no calculated MT",()=>{
 const a=grade({id:"a"}),b=grade({id:"b",tipo:"MAC",valor:8});
 const [row]=buildDossierGradeMatrix([a,b],[]);
 assert.deepEqual(row.notas.get(1),[a,b]);
 assert.equal(row.classificacoes.size,0);
});

test("academic dossier renders the same scoped grade editing grid inline, without a launch modal",()=>{
 const source=readFileSync(new URL("../../src/components/aluno/DossierAcademicResults.tsx",import.meta.url),"utf8");
 assert.match(source,/<GradeEntryWorkspace[^\n]+individual=\{individual\} embedded onSaved=/);
 assert.match(source,/individual\?\.matriculaId===id/);
 assert.match(source,/<DossierGradeMatrix /);
 assert.doesNotMatch(source,/PedagogicalGradeEntryModal|>Lançar nota<\/button>/);
});
