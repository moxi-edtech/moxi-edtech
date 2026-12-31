import test from "node:test";
import assert from "node:assert/strict";
import {allowed,F,PLAN,normalItems,intentDiagnostic} from "./homologacao_publish_write.mjs";
import {APP} from "./homologacao_qa.mjs";
const a="f1000000-0000-4000-8000-000000000001",b="f1000000-0000-4000-8000-000000000002",other="f1000000-0000-4000-8000-000000000003",actor="f1000000-0000-4000-8000-000000000004";
const ids={anchor:a,target:b},scope={school:F.school_id,role:"secretaria",actor,ids,draftIds:new Map()};
const board=APP+"/api/escolas/"+F.school_id+"/horarios/quadro",joint=APP+"/api/escolas/"+F.school_id+"/horarios/aulas-partilhadas";
const normal={turma_id:a,ano_letivo_id:F.year,expected_revision:"a".repeat(32),expected_actor_id:actor,expected_school_id:F.school_id,items:normalItems("anchor"),mode:"publish"};
const check=(s,m,u,b,used=false)=>allowed(s,m,u,b,{method:m,url:u,body:b,used});
test("only the two empty synthetic publication fixtures and exact normal plan",()=>{
 assert.equal(check(scope,"POST",board,normal),true);
 for(const p of [{...normal,turma_id:other},{...normal,expected_actor_id:other},{...normal,expected_school_id:other},{...normal,items:[{...normal.items[0],slot_id:other}]},{...normal,sync_missing_teachers:true}])assert.equal(check(scope,"POST",board,p),false);
 assert.equal(check(scope,"POST",board.replace(APP,"https://app.klasse.ao"),normal),false);
 assert.equal(check(scope,"POST",board,normal,true),false);
 assert.equal(check({...scope,role:"professor"},"POST",board,normal),false);
});
test("joint publication requires an armed phase and exact two revisions",()=>{
 const p={acao:"rascunho_publicar",expected_actor_id:actor,expected_school_id:F.school_id,ano_letivo_id:F.year,turma_id:a,revisoes:{[a]:"a".repeat(32),[b]:"b".repeat(32)}};
 assert.equal(check({...scope,phase:"joint-publish"},"POST",joint,p),true);
 assert.equal(check(scope,"POST",joint,p),false);
 assert.equal(check({...scope,phase:"joint-publish"},"POST",joint,{...p,revisoes:{...p.revisoes,[other]:"c".repeat(32)}}),false);
});
test("published rollback uses canonical immediate separation only into the original times",()=>{
 const pairs=PLAN.anchor.map((z,i)=>({primary_slot_id:z,secondary_slot_id:PLAN.target[i]}));
 const group={...scope,phase:"restore-group",groupId:other,restorePairs:pairs};
 const p={acao:"separate",grupo_id:other,expected_actor_id:actor,expected_school_id:F.school_id,ano_letivo_id:F.year,turma_origem_id:a,turma_par_id:b,disciplina_id:F.subject,revisao_origem:"a".repeat(32),revisao_par:"b".repeat(32),revisoes:{[a]:"a".repeat(32),[b]:"b".repeat(32)},tempos:pairs};
 assert.equal(check(group,"POST",joint,p),true);
 assert.equal(check({...group,phase:"join"},"POST",joint,p),false);
 assert.equal(check(group,"POST",joint,{...p,data_efectiva:"2027-01-01T10:00:00Z"}),false);
 assert.equal(check(group,"POST",joint,{...p,tempos:[{...pairs[0],secondary_slot_id:PLAN.temporary}]}),false);
});

test("mismatch diagnostics name only fixed fields and safe synthetic indices",()=>{
 const expected={acao:"rascunho_juntar",turmas:[{turma_id:b,from_slot_id:PLAN.target[0]}],revisoes:{[a]:"a".repeat(32),[b]:"b".repeat(32)}};
 const actual={...expected,turmas:[{turma_id:b,from_slot_id:PLAN.target[1]}],revisoes:{[a]:"a".repeat(32),[b]:"c".repeat(32)},private_secret:"NEVER_PRINT"};
 const d=intentDiagnostic(scope,actual,expected);assert.deepEqual(d.mismatched,["turmas","revisoes"]);assert.equal(d.fromIndex,1);assert.equal(d.expectedFromIndex,0);assert.equal(d.targetRevisionMatches,false);assert.equal(d.unexpectedKeyCount,1);assert.doesNotMatch(JSON.stringify(d),/NEVER_PRINT|private_secret|f1000000|cccccccc/);
});
