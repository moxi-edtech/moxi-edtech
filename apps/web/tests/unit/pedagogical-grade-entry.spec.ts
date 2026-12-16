import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {canAccessDirectorArea,directorRouteAlias,pedagogicalNavigation} from "../../src/lib/institutional-access/director-routes";
import type {InstitutionalAuthority} from "../../src/lib/institutional-access/authority-contract";
import {savePedagogicalGrades,type GradeBaseline,type GradeRetry} from "../../src/lib/academico/pedagogical-grade-save";
import type {StudentGradeRow} from "../../src/components/professor/GradeEntryGrid";
const authority:InstitutionalAuthority={userId:"actor",schoolId:"school",membershipRole:"diretor_pedagogico",portal:"admin",approvedRouteTemplates:[],capabilities:["dashboard.read","grades.read","grades.write"]};
test("only explicit grade write capability exposes the shared entry workspace",()=>{
 assert.equal(directorRouteAlias("/operacoes/notas/lancamento","diretor_pedagogico"),"lancamento-notas");
 assert.equal(canAccessDirectorArea(authority,"lancamento-notas"),true);
 assert.equal(canAccessDirectorArea({...authority,capabilities:["dashboard.read","grades.read"]},"lancamento-notas"),false);
 assert.equal(canAccessDirectorArea({...authority,membershipRole:"financeiro"},"lancamento-notas"),false);
 assert.ok(pedagogicalNavigation(authority,"school","actor",false).flatMap(i=>[i,...i.children??[]]).some(i=>i.href.endsWith("/notas/lancamento")));
});
const scope={escola_id:"school",ano_letivo_id:"year",turma_id:"class",disciplina_id:"subject",turma_disciplina_id:"offering",trimestre:1};
const row:StudentGradeRow={id:"student",nome:"Aluno",numero:1,mac1:10,npp1:12,npt1:null,mt1:null,_status:"synced"};
const revision={id:"mark",updated_at:"2026-12-14T10:00:00Z",valor:10,is_isento:false};
test("guarded grade save submits only changed components and preserves revision and idempotency on ambiguous failure",async()=>{
 const base=new Map<string,GradeBaseline>([[row.id,{row:{...row},matriculaId:"enrollment",versions:{MAC:revision,NPP:null}}]]);
 const retry=new Map<"MAC"|"NPP"|"NPT",GradeRetry>();
 const draft={...row,mac1:11};
 const seen:Array<{key:string;body:any}>=[];
 let failed=false;
 const fetcher=(async(_url:string,init:RequestInit)=>{
  seen.push({key:(init.headers as Record<string,string>)["idempotency-key"],body:JSON.parse(init.body as string)});
  if(!failed){failed=true;throw new Error("network")}
  return Response.json({ok:true,data:{ok:true,versions:{enrollment:{...revision,valor:11}}}});
 }) as typeof fetch;
 await assert.rejects(savePedagogicalGrades(fetcher,scope,[draft],{MAC:"MAC",NPP:"NPP"},base,retry,()=>true,()=>"request"));
 await savePedagogicalGrades(fetcher,scope,[draft],{MAC:"MAC",NPP:"NPP"},base,retry,()=>true,()=>"different");
 assert.equal(seen.length,2);assert.deepEqual(seen[0],seen[1]);
 assert.equal(seen[0].body.tipo_avaliacao,"MAC");
 assert.deepEqual(seen[0].body.notas,[{aluno_id:"student",matricula_id:"enrollment",valor:11,expected:revision}]);
 assert.equal(base.get(row.id)?.row.mac1,11);assert.equal(retry.size,0);
 await assert.rejects(savePedagogicalGrades(fetcher,scope,[{...draft,mac1:null}],{MAC:"MAC"},base,retry,()=>true),/valor/);
 assert.equal(seen.length,2);
});
test("SQL gate and both entry API paths retain canonical writer",()=>{
 const s=readFileSync("src/app/api/secretaria/notas/route.ts","utf8");
 assert.match(s,/hasPedagogicalCapability\([^)]*'grades.write'/);
 assert.match(s,/klasse_professor_grade_save_v1/);
 assert.match(s,/lancar_notas_batch/);
 assert.match(readFileSync("src/app/escola/[id]/direccao/page.tsx","utf8"),/<GradeEntryWorkspace.*schoolId=\{escolaId\}/);
});
