import test from "node:test";
import assert from "node:assert/strict";
import {pedagogicalSchedulerAdapter} from "../../src/lib/horarios/pedagogical-scheduler-adapter";
import {withoutSameShift} from "../../src/lib/horarios/shared-lesson-peers";
import {elsewhereSlots,planElsewhere} from "../../src/lib/horarios/elsewhere-slots";
const week=(turno_id:string,hours:string[][])=>[1,2,3,4,5].flatMap(dia_semana=>hours.map(([inicio,fim],i)=>({id:turno_id+dia_semana+i,dia_semana,inicio,fim,turno_id})));
const manha=week("matinal",[["07:00","07:45"],["08:00","08:45"]]),tarde=week("tarde",[["13:00","13:45"],["14:00","14:45"]]);

test("tempos da manhã só à segunda não empurram a coluna de uma turma da tarde",()=>{
 const board=pedagogicalSchedulerAdapter([...tarde,...manha.filter(s=>s.dia_semana===1)],[],"tarde");
 for(const dia of board.diasSemana)assert.equal(board.tempos[0].horariosPorDia?.[dia],"13:00–13:45");
 assert.deepEqual(board.tempos.map(t=>t.seccao),[undefined,undefined,"Manhã","Manhã"]);
 assert.equal(board.slotLookup["Segunda-manhã-07:00-07:45"],"matinal10");
});
test("duas aulas à mesma hora continuam ambas visíveis",()=>{
 const extra=["x","y"].map(id=>({id,dia_semana:2,inicio:"13:00:00",fim:"13:45:00",turno_id:"tarde",disciplina_excepcional_id:id}));
 const board=pedagogicalSchedulerAdapter([...manha,...extra],extra.map(s=>({slot_id:s.id,disciplina_id:s.id,professor_id:null,sala_id:null})),"matinal");
 assert.deepEqual(Object.values(board.grid).filter(Boolean).sort(),["x","y"]);
});
test("nenhuma aula desaparece quando o seu tempo coincide com um tempo da turma",()=>{
 const extra={id:"x",dia_semana:2,inicio:"07:00",fim:"07:45",turno_id:"matinal",disciplina_excepcional_id:"x"};
 const lesson=(slot_id:string,disciplina_id:string)=>({slot_id,disciplina_id,professor_id:null,sala_id:null});
 const only=pedagogicalSchedulerAdapter([...manha,extra],[lesson("x","x")],"matinal");
 assert.equal(only.slotLookup["Terça-tempo-1"],"x");
 const both=pedagogicalSchedulerAdapter([...manha,extra],[lesson("x","x"),lesson("matinal20","m")],"matinal");
 assert.deepEqual(Object.values(both.grid).filter(Boolean).sort(),["m","x"]);
});
test("oferece o turno oposto e o sábado, sem repetir o que a turma já tem",()=>{
 const free=elsewhereSlots([...manha,...tarde],manha,"matinal");
 assert.equal(free.filter(s=>s.turno_id==="tarde").length,10);
 assert.deepEqual(free.filter(s=>s.dia_semana===6).map(s=>[s.turno_id,s.inicio]),[["matinal","07:00"],["matinal","08:00"]]);
 assert.equal(elsewhereSlots([...manha,...tarde],[...manha,...tarde],"matinal").filter(s=>s.turno_id==="tarde").length,0);
 assert.ok(!elsewhereSlots(week("noite",[["19:00","19:45"]]),[],"noite").some(s=>s.turno_id!=="noite"),"a noite não tem turno oposto");
});
test("mover para um tempo por criar retira da origem e pede só esse tempo",()=>{
 assert.deepEqual(planElsewhere({before:{a:"m",b:null},after:{a:null,b:"m"},slotLookup:{a:"s1",b:"livre:x"},allowed:id=>!id.startsWith("livre:")}),
  {removed:["s1"],placed:[],created:[{slotId:"livre:x",subjectId:"m"}]});
});
test("o turno da outra turma só aparece quando é diferente",()=>{
 assert.equal(withoutSameShift("10.ª B · Ciências Humanas · Manhã","matinal"),"10.ª B · Ciências Humanas");
 assert.equal(withoutSameShift("10.ª B · Ciências Humanas · Tarde","matinal"),"10.ª B · Ciências Humanas · Tarde");
 assert.equal(withoutSameShift("10.ª B · Ciências Humanas · Manhã",null),"10.ª B · Ciências Humanas · Manhã");
});
