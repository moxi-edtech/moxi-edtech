import test from "node:test";
import assert from "node:assert/strict";
import { confirmBoardDaySave,planBoardTimeEdit,sameBoardDay } from "../../src/lib/horarios/board-time-plan";
import type { BreakSlot } from "../../src/lib/horarios/move-break";

const day:BreakSlot[]=[
 {id:"a",turno_id:"matinal",dia_semana:1,ordem:1,inicio:"08:00:00",fim:"08:45:00"},
 {id:"p",turno_id:"matinal",dia_semana:1,ordem:2,inicio:"08:45",fim:"09:00",is_intervalo:true},
 {id:"b",turno_id:"matinal",dia_semana:1,ordem:3,inicio:"09:05",fim:"09:50"},
];
const times=(list:BreakSlot[]|null)=>list?.map(x=>[x.id,x.inicio,x.fim]);
test("moving the start shifts all times without changing IDs, duration, gaps or other days",()=>{
 assert.deepEqual(times(planBoardTimeEdit(day,{kind:"start",id:"a",start:"08:10"})),[
  ["a","08:10","08:55"],["p","08:55","09:10"],["b","09:15","10:00"]]);
 assert.equal(day[0].inicio,"08:00:00");
 assert.equal(planBoardTimeEdit([...day,{...day[0],id:"x",dia_semana:2}],{kind:"start",id:"a",start:"08:10"}),null);
 assert.equal(planBoardTimeEdit(day,{kind:"start",id:"b",start:"08:10"}),null);
});
test("resizing one time cascades only to the remaining slots with their duration intact",()=>{
 assert.deepEqual(times(planBoardTimeEdit(day,{kind:"duration",id:"p",end:"09:10"})),[
  ["a","08:00","08:45"],["p","08:45","09:10"],["b","09:15","10:00"]]);
 assert.equal(planBoardTimeEdit(day,{kind:"duration",id:"p",end:"08:40"}),null);
 assert.equal(planBoardTimeEdit(day,{kind:"start",id:"a",start:"23:00"}),null);
});
test("moving a break never takes it across days and cannot be undone against different shapes",()=>{
 const after=planBoardTimeEdit(day,{kind:"break",id:"p",afterId:"b"})!;
 const restored=planBoardTimeEdit(after,{kind:"restore"},day);
 assert.equal(sameBoardDay(restored!,day),true);
 assert.equal(planBoardTimeEdit(day,{kind:"break",id:"p",afterId:"other"}),null);
 assert.equal(planBoardTimeEdit(after,{kind:"restore"},day.slice(0,2)),null);
});
test("stale snapshot comparison includes day, shift, time, order and break kind",()=>{
 assert.equal(sameBoardDay(day,[day[2],day[0],day[1]]),true);
 assert.equal(sameBoardDay(day,[{...day[0],fim:"08:50"},day[1],day[2]]),false);
 assert.equal(sameBoardDay(day,[day[0],{...day[1],is_intervalo:false},day[2]]),false);
});

test("a temporal revision confirms replacement IDs and restores times with the active lineage",()=>{
 const proposal=planBoardTimeEdit(day,{kind:"start",id:"a",start:"08:10"})!;
 const map={a:"a2",p:"p2",b:"b2"};
 const saved=proposal.map(slot=>({...slot,id:map[slot.id as keyof typeof map]})).reverse();
 const result=confirmBoardDaySave(day,proposal,saved,map)!;
 assert.deepEqual(result.after.map(x=>x.id),["a2","p2","b2"]);
 assert.deepEqual(times(planBoardTimeEdit(result.after,{kind:"restore"},result.before)),[
  ["a2","08:00:00","08:45:00"],["p2","08:45","09:00"],["b2","09:05","09:50"]]);
});

test("confirmation fails safely on unproven replacements, collisions, deletion or mismatched times",()=>{
 const proposal=planBoardTimeEdit(day,{kind:"start",id:"a",start:"08:10"})!;
 const saved=[{...proposal[0],id:"a2"},...proposal.slice(1)];
 assert.equal(confirmBoardDaySave(day,proposal,saved,{}),null);
 assert.equal(confirmBoardDaySave(day,proposal,saved,{a:null}),null);
 assert.equal(confirmBoardDaySave(day,proposal,saved,{a:"a2",p:"a2"}),null);
 assert.equal(confirmBoardDaySave(day,proposal,saved,{a:"p",p:"a"}),null);
 assert.equal(confirmBoardDaySave(day,proposal,[{...saved[0],fim:"09:00"},...saved.slice(1)],{a:"a2"}),null);
 assert.ok(confirmBoardDaySave(day,proposal,saved,{a:"a2"}));
});
