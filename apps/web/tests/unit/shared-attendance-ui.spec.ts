import assert from "node:assert/strict";
import {test} from "node:test";
import {groupedAttendanceMarks,groupedAttendancePayload,parseGroupedAttendance} from "../../src/lib/professor/shared-attendance-ui";
const id=(i:number)=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
const ref={groupId:id(91),occurrenceNo:1,day:"2026-12-18"};
const roster=()=>({ok:true,occurrenceId:id(90),subjectId:id(89),day:ref.day,members:[1,2,3].map(i=>({
 turmaId:id(i),turmaDisciplinaId:id(i+30),turmaNome:"Turma "+i,closed:false,baseVersion:"r-"+i,marks:{},
 students:[{alunoId:id(i+10),matriculaId:id(i+20),nome:"Aluno "+i}],
}))});
test("one request spans three origin classes with immutable enrollment-keyed UI state",()=>{
 const data=parseGroupedAttendance(roster(),ref);
 assert.ok(data);
 const marks=groupedAttendanceMarks(data);
 assert.deepEqual(marks,{});
 for(const member of data.members) marks[member.students[0].matriculaId]="presente";
 const body=groupedAttendancePayload(data,marks,id(100));
 assert.ok(body);
 assert.equal(body.occurrenceId,id(90));
 assert.deepEqual(Object.keys(body.members),[id(1),id(2),id(3)]);
 assert.deepEqual(body.members[id(3)],{baseVersion:"r-3",presencas:[{alunoId:id(13),status:"presente"}]});
});
test("fails closed for mismatched day, missing members, or duplicated registrations or students",()=>{
 assert.equal(parseGroupedAttendance(roster(),{...ref,day:"2026-12-19"}),null);
 const data=roster();
 data.members[1].students[0].matriculaId=id(21);
 assert.equal(parseGroupedAttendance(data,ref),null);
 const duplicated=roster();
 duplicated.members[1].students[0].alunoId=id(11);
 assert.equal(parseGroupedAttendance(duplicated,ref),null);
 assert.equal(parseGroupedAttendance({...roster(),members:[]},ref),null);
});
test("a closed class cannot leave the group in a partially written state",()=>{
 const data=roster();data.members[1].closed=true;
 const parsed=parseGroupedAttendance(data,ref);assert.ok(parsed);
 assert.equal(groupedAttendancePayload(parsed,{[id(21)]:"falta"},id(101)),null);
});

test("submits only after every student is marked and preserves empty members",()=>{
 const input=roster();input.members[2].students=[];
 const parsed=parseGroupedAttendance(input,ref);assert.ok(parsed);
 assert.equal(groupedAttendancePayload(parsed,{[id(21)]:"falta"},id(101)),null);
 const full=groupedAttendancePayload(parsed,{[id(21)]:"falta",[id(22)]:"presente"},id(101));
 assert.deepEqual(full?.members[id(3)],{baseVersion:"r-3",presencas:[]});
});
