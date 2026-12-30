import assert from "node:assert/strict";
import {test} from "node:test";
import {loadContinuousGradeRoster,orderGradeRoster} from "../../src/lib/academico/grade-roster-view";
import {savePedagogicalGrades,type GradeBaseline,type GradeRetry} from "../../src/lib/academico/pedagogical-grade-save";

const entries=Array.from({length:56},(_,i)=>({aluno_id:`a${i}`,matricula_id:`m${i}`,nome:`Aluno ${String(i+1).padStart(2,"0")}`,numero:56-i,callNumber:56-i,id:`a${i}`}));
test("all 56 students render in one roster with sequential positions; call numbers stay intact",async()=>{
 const offsets:number[]=[];
 const result=await loadContinuousGradeRoster(async offset=>{offsets.push(offset);return {items:entries.slice(offset,offset+50),meta:{read_only:false},has_more:offset===0}},false);
 assert.deepEqual(offsets,[0,50]);
 const alphabetical=orderGradeRoster(result.items,"name");
 assert.equal(alphabetical.length,56);
 assert.deepEqual(alphabetical.map(x=>x.numero),Array.from({length:56},(_,i)=>i+1));
 assert.deepEqual(alphabetical.map(x=>x.callNumber),entries.map(x=>x.callNumber));
 assert.equal(orderGradeRoster(result.items,"roll")[0].id,"a55");
 assert.equal(entries[0].numero,56);
});
test("does not show a wrong partial roster if a later page fails or contains duplicates",async()=>{
 await assert.rejects(loadContinuousGradeRoster(async offset=>({items:offset?[entries[0]]:entries.slice(0,50),meta:{},has_more:offset===0}),false),/mudou/);
 await assert.rejects(loadContinuousGradeRoster(async offset=>{if(offset)throw new Error("rede");return {items:entries.slice(0,50),meta:{},has_more:true}},false),/rede/);
});
test("56 edited rows still respect the canonical write limit; a failed second request retains its idempotency key",async()=>{
 const scope={escola_id:"s",ano_letivo_id:"y",turma_id:"t",disciplina_id:"d",turma_disciplina_id:"o",trimestre:1};
 const rows=entries.map(x=>({...x,mac1:12,npp1:null,npt1:null,mt1:null,is_isento:false}));
 const base=new Map<string,GradeBaseline>(rows.map((row,i)=>[row.id,{row:{...row,mac1:null},matriculaId:entries[i].matricula_id,versions:{MAC:null}}]));
 const retries=new Map<"MAC",GradeRetry>();const sent:Array<[string|null,number]>=[];
 const fetcher:typeof fetch=async (_input,init)=>{
  const notes=JSON.parse(String(init?.body)).notas;
  sent.push([new Headers(init?.headers).get("idempotency-key"),notes.length]);
  if(sent.length===2)throw new Error("rede");
  return Response.json({ok:true,data:{ok:true,versions:Object.fromEntries(notes.map((n:{matricula_id:string;valor:number})=>[n.matricula_id,{id:n.matricula_id,updated_at:null,valor:n.valor,is_isento:false}]))}});
 };
 let next=1;
 const save=()=>savePedagogicalGrades(fetcher,scope,rows,{MAC:"MAC"},base,retries,()=>true,()=>"batch-"+next++);
 await assert.rejects(save(),/rede/);await save();
 assert.deepEqual(sent,[["batch-1",50],["batch-2",6],["batch-2",6]]);
 assert.equal(retries.size,0);
});
