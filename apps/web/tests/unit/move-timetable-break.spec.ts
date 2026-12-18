import assert from "node:assert/strict";
import {test} from "node:test";
import {moveTimetableBreak,type BreakSlot} from "../../src/lib/horarios/move-break";

const slot=(id:string,ordem:number,inicio:string,fim:string,extra:Partial<BreakSlot>={}):BreakSlot=>({
  id,ordem,inicio,fim,turno_id:"matinal",dia_semana:3,...extra
});
const day=[
 slot("a",1,"08:30","09:15"),slot("b",2,"09:15","10:00"),slot("c",3,"10:00","10:45"),
 slot("i",4,"10:45","11:05",{is_intervalo:true}),slot("d",5,"11:05","11:50"),
 slot("other",1,"07:00","07:45",{dia_semana:2})
];
const view=(slots:BreakSlot[])=>slots.filter(s=>s.dia_semana===3).sort((a,b)=>a.ordem-b.ordem).map(s=>[s.id,s.inicio,s.fim]);

test("moves the break before third lesson without changing lesson IDs, durations or other days",()=>{
 const result=moveTimetableBreak(day,"i","b")!;
 assert.deepEqual(view(result),[["a","08:30","09:15"],["b","09:15","10:00"],["i","10:00","10:20"],["c","10:20","11:05"],["d","11:05","11:50"]]);
 assert.equal(result.find(s=>s.id==="other"),day[5]);
 assert.equal(day[3].ordem,4);
});
test("can move later, before the first lesson, and leaves an unchanged selection untouched",()=>{
 assert.deepEqual(view(moveTimetableBreak(day,"i","d")!).map(s=>s[0]),["a","b","c","d","i"]);
 assert.deepEqual(view(moveTimetableBreak(day,"i",null)!).map(s=>s[0]),["i","a","b","c","d"]);
 const unchanged=moveTimetableBreak(day,"i","c")!;
 assert.ok(unchanged.every((slot,i)=>slot===day[i]));
});
test("keeps transition gaps and rejects invalid data, other days or moving a real lesson",()=>{
 const gap=[slot("a",1,"08:30","09:15"),slot("b",2,"09:20","10:05"),slot("i",3,"10:05","10:20",{is_intervalo:true})];
 assert.deepEqual(view(moveTimetableBreak(gap,"i","a")!),[["a","08:30","09:15"],["i","09:20","09:35"],["b","09:35","10:20"]]);
 assert.equal(moveTimetableBreak(day,"i","other"),null);
 assert.equal(moveTimetableBreak(day,"a","b"),null);
 assert.equal(moveTimetableBreak(day.map(s=>s.id==="c"?{...s,inicio:"09:59"}:s),"i","b"),null);
});
