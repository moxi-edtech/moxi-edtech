import assert from "node:assert/strict";
import {test} from "node:test";
import {buildSharedLessonJoinPairs} from "../../src/lib/horarios/shared-lesson-preview";
import {sharedLessonCellJoinPairs,sharedLessonGroupSlots} from "../../src/lib/horarios/shared-lesson-cell";
import {sharedLessonReadMatchesOrigin,type SharedLessonGroup} from "../../src/lib/horarios/shared-lesson-write";

const pair=(id:string,secondary:string)=>({primarySlotId:id,secondarySlotId:secondary,day:1,start:"08:00",end:"08:45"});
const group={
  primary_turma_id:"a",secondary_turma_id:"b",subject_id:"mat",
  members:[{turma_id:"a"},{turma_id:"b"},{turma_id:"c"}],
  slots:[
    {turma_id:"a",slot_id:"p1",occurrence_no:1},
    {turma_id:"b",slot_id:"b1",occurrence_no:1},
    {turma_id:"a",slot_id:"p2",occurrence_no:2},
    {turma_id:"b",slot_id:"b2",occurrence_no:2},
    {turma_id:"c",slot_id:"c2",occurrence_no:2},
  ],
} as SharedLessonGroup;

test("new joint lesson uses only the clicked occurrence",()=>{
  assert.deepEqual(sharedLessonCellJoinPairs([pair("p1","b1"),pair("p2","b2")],"p2"),[pair("p2","b2")]);
});
test("proposal does not consume a peer placement for a different cell",()=>{
  const windows=["p1","p2"].map((id,i)=>({day:1,start:i?"09:00":"08:00",end:i?"09:45":"08:45",blocked:false,
    classes:[{state:"same-subject" as const,slotId:id},{state:"open" as const,slotId:"b"+id}]}));
  const pairs=buildSharedLessonJoinPairs(windows,[{turmaId:"b",slotId:"from",day:2,start:"08:00",end:"08:45"}],"b",new Set(["p2"]));
  assert.equal(pairs.length,1);
  assert.equal(pairs[0].primarySlotId,"p2");
  assert.equal(pairs[0].secondaryFromSlotId,"from");
});
test("adding to an existing group uses all and only its occurrences, including the clicked cell",()=>{
  const slots=sharedLessonGroupSlots(group,"a");
  const pairs=[pair("p1","b1"),pair("p2","b2"),pair("p3","b3")];
  assert.deepEqual(sharedLessonCellJoinPairs(pairs,"p2",slots),pairs.slice(0,2));
  assert.deepEqual(sharedLessonCellJoinPairs(pairs,"p3",slots),[]);
  assert.deepEqual(sharedLessonCellJoinPairs([pair("p2","b2")],"p2",slots),[]);
});
test("a group receipt may have a third-class target, but must belong to the origin and subject",()=>{
  const args={ano_letivo_id:"year",turma_origem_id:"c",turma_par_id:"new",disciplina_id:"mat"};
  assert.equal(sharedLessonReadMatchesOrigin(group,args),true);
  assert.equal(sharedLessonReadMatchesOrigin(group,{...args,turma_origem_id:"outside",turma_par_id:"a"}),false);
  assert.equal(sharedLessonReadMatchesOrigin(group,{...args,disciplina_id:"bio"}),false);
  assert.equal(sharedLessonReadMatchesOrigin({...group,members:[]},args),false);
});
