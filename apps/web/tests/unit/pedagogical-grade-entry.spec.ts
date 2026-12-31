import {formatTurmaDisplayName} from "../../src/utils/formatters";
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

test("grade entry applies the canonical class gate before offering subjects, without changing writers",()=>{
 const sql=readFileSync(new URL("../../../../supabase/ops/candidates/pedagogical_grade_grid_availability_v1.sql",import.meta.url),"utf8");
 assert.match(sql,/PEDAGOGICAL_GRADE_GRID_CONTRACT_DRIFT/);
 assert.match(sql,/block_reason_v1\(v_regime\) IS NOT NULL[\s\S]*?PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED/);
 assert.match(sql,/block_reason_v1\(public\.resolve_regime_academico\(v_turma\)\)/);
 assert.match(sql,/entry_unavailable',v_block_reason/);
 assert.match(sql,/LEFT JOIN public\.cursos c ON c\.id=t\.curso_id AND c\.escola_id=t\.escola_id/);
 assert.match(sql,/REVOKE ALL ON FUNCTION klasse_private\.pedagogical_grade_grid_block_reason_v1/);
 const workspace=readFileSync(new URL("../../src/components/academico/GradeEntryWorkspace.tsx",import.meta.url),"utf8");
 assert.match(workspace,/if\(block\)\{setDisciplinaId\(""\);setTurmaDisciplinaId\(null\)/);
 assert.match(workspace,/entryUnavailable \? \(/);
});
test("grade picker prefers the full canonical course name and shows the shift once",()=>{
 const label=formatTurmaDisplayName({nome:"ACL-10ª Classe-M-A",turno:"M",curso_nome:"Análises Clínicas"});
 assert.equal(label,"Análises Clínicas — 10ª Classe — Turma A (Manhã)");
 assert.equal(formatTurmaDisplayName({nome:"ESG-7-M-A",turno:"M",curso_nome:"Ensino Geral"}),"7ª Classe — Turma A (Manhã)");
});

test("document launch reuses the guarded contextual grade workspace with explicit scope",()=>{
 const batch=readFileSync(new URL("../../src/components/secretaria/DocumentosOficiaisBatchClient.tsx",import.meta.url),"utf8");
 const modal=readFileSync(new URL("../../src/components/academico/PedagogicalGradeEntryModal.tsx",import.meta.url),"utf8");
 const grid=readFileSync(new URL("../../src/components/academico/GradeEntryWorkspace.tsx",import.meta.url),"utf8");
 const page=readFileSync(new URL("../../src/app/escola/[id]/direccao/page.tsx",import.meta.url),"utf8");
 assert.match(page,/pedagogicalGradeEntry=\{exactPedagogical\}/);
 assert.match(batch,/!academicOnly\|\|!pedagogicalGradeEntry\|\|!canWriteGrades\|\|isHistoricalYear/);
 assert.match(batch,/scope:\{yearId:academicYearId,turmaId:turma.id/);
 assert.match(batch,/turmaDisciplinaId:pendencia\?\.turma_disciplina_id/);
 assert.match(grid,/disc\.id===classScope\.turmaDisciplinaId/);
 assert.match(batch,/void loadTurmas\(\{ background: true \}\);[\s\S]*launch.returnToPendencias.*handleOpenPendencias\(launch.turma\)/);
 assert.match(modal,/classScope=\{classScope\} embedded beforeCloseRef=\{flush\}/);
 assert.match(modal,/await flush.current\?\.\(\);onClose\(\);/);
 assert.match(grid,/individual\?\.yearId \?\? classScope\?\.yearId \?\? searchParams/);
 assert.match(grid,/individual\?\.turmaId \?\? classScope\?\.turmaId \?\? searchParams/);
 assert.match(grid,/classScope \? classScope\.disciplinaId \?\? ""/);
 assert.match(grid,/classScope \? classScope\.trimestre \?\? 0/);
 assert.match(grid,/await savePedagogicalGrades\(/);
});
