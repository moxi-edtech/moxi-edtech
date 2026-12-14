import test from "node:test";
import assert from "node:assert/strict";
import {planSchool,type PlanningSnapshot} from "../../src/lib/horarios/school-planning";
import {slotsOverlap} from "../../src/lib/horarios/temporal-conflicts";
import {generateTimetable,buildDisponibilidadeMap,type Slot} from "../../src/lib/horarios/auto-schedule";
const slot=(id:string,day:number,ordem:number,start:string,end:string,turno="matinal"):Slot=>({id,day,ordem,start,end,turno,is_intervalo:false});
function snapshot():PlanningSnapshot{
 const slots=[slot("s1",1,1,"08:00","09:00"),slot("s2",1,2,"09:00","10:00"),slot("s3",2,1,"08:00","09:00"),slot("s4",2,2,"09:00","10:00"),slot("t1",1,1,"08:30","09:30","tarde"),slot("t2",2,1,"08:30","09:30","tarde")];
 const cls=(id:string,turno="M",protectedClass=false)=>({id,nome:id,turno,sala:"Sala A",regime_docencia:"pluridocencia",professor_titular_id:null,eligible:true,protected:protectedClass});
 return {ok:true,yearId:"year",classes:[cls("a"),cls("b","T"),cls("c","M",true),cls("d")],needs:[{turma_id:"a",disciplina_id:"math",curso_matriz_id:"m1",nome:"Matemática",carga:2,professor_id:"p",unassigned:false},{turma_id:"b",disciplina_id:"math",curso_matriz_id:"m2",nome:"Matemática",carga:1,professor_id:"p",unassigned:false},{turma_id:"d",disciplina_id:"math",curso_matriz_id:"m3",nome:"Matemática",carga:1,professor_id:null,unassigned:true}],faculty:[{id:"p",nome:"P",turnos_disponiveis:["Manhã","Tarde"],skills:["math"],tempos:3,minutos:180,carga_horaria_maxima:8,carga_lectiva_limite_minutos:null},{id:"q",nome:"Q",turnos_disponiveis:["Manhã"],skills:["math"],tempos:0,minutos:0,carga_horaria_maxima:8,carga_lectiva_limite_minutos:null}],slots,rooms:[{id:"r",name:"Sala A"}],availability:[{professor_id:"p",dia_semana:1,periodo_inicio:"09:00",periodo_fim:"10:00",tipo:"indisponivel"}],occupied:[{turma_id:"c",slot_id:"s1",disciplina_id:"math",professor_id:"q",sala_id:"r"}]};
}
test("global planning preserves existing versions and reserves real time for teachers and rooms",()=>{
 const s=snapshot(),before=JSON.stringify(s),result=planSchool(s);
 assert.equal(JSON.stringify(s),before);assert.equal(result.protectedCount,1);assert.equal(result.classes.some(c=>c.turmaId==="c"),false);
 const rows=result.classes.flatMap(c=>c.assignments.map(a=>({...a,turma_id:c.turmaId})));
 assert.ok(rows.length>0);assert.ok(rows.every(a=>a.professor_id==="p"&&a.sala_id==="r"));
 const lookup=new Map(s.slots.map(x=>[x.id,{id:x.id,dia_semana:x.day,inicio:x.start,fim:x.end}]));
 const all=[...s.occupied,...rows];
 for(let i=s.occupied.length;i<all.length;i++)for(let j=0;j<i;j++){const a=all[i],b=all[j];if(a.professor_id===b.professor_id||a.sala_id===b.sala_id)assert.equal(slotsOverlap(lookup.get(a.slot_id)!,lookup.get(b.slot_id)!),false);}
 assert.ok(rows.every(a=>!["s2","t1"].includes(a.slot_id)));
 assert.equal(result.classes.find(c=>c.turmaId==="d")?.assignments.length,0);
 assert.equal(result.staffing[0]?.professorId,"q");
});
test("double blocks cannot bypass hard availability or cross-turn reservations",()=>{
 const slots=[slot("a",1,1,"08:00","09:00"),slot("b",1,2,"09:00","10:00"),slot("c",1,1,"08:30","09:30","tarde")];
 const result=generateTimetable({turmaId:"a",slots:slots.slice(0,2),allSlots:slots,disciplinaNeeds:[{disciplina_id:"d",nome:"Física",entra_no_horario:true,carga_semanal:3,professor_id:"p",sala_id:"r",requires_double:true}],quadroRows:[{turma_id:"b",slot_id:"c",disciplina_id:"d",professor_id:"p",sala_id:"r"}],overwriteUnlocked:false,professorDisponibilidadeMap:buildDisponibilidadeMap([])});
 assert.equal(result.assignments.length,0);
 const unavailable=generateTimetable({turmaId:"a",slots:slots.slice(0,2),allSlots:slots,disciplinaNeeds:[{disciplina_id:"d",nome:"Física",entra_no_horario:true,carga_semanal:3,professor_id:"p",requires_double:true}],quadroRows:[],overwriteUnlocked:false,professorDisponibilidadeMap:buildDisponibilidadeMap([{professor_id:"p",dia_semana:1,periodo_inicio:"08:00",periodo_fim:"10:00",tipo:"indisponivel"}])});
 assert.equal(unavailable.assignments.length,0);
});
test("monodocência and unknown availability fail closed",()=>{
 const s=snapshot();s.classes.find(c=>c.id==="d")!.regime_docencia="monodocencia";s.classes.find(c=>c.id==="d")!.professor_titular_id="missing";
 assert.equal(planSchool(s).staffing.length,0);
 s.availability[0].periodo_fim="07:00";assert.throws(()=>planSchool(s),/Disponibilidade/);
});

test("scarcity-first retry fills feasible schedule without moving existing lessons",()=>{
 const slots=[slot("first",1,1,"08:00","09:00"),slot("second",1,2,"09:00","10:00"),slot("third",1,3,"10:00","11:00"),slot("fixed",1,4,"11:00","12:00")];
 const needs=[{disciplina_id:"flex",nome:"Flex",entra_no_horario:true,carga_semanal:2,professor_id:"p"},{disciplina_id:"scarce",nome:"Scarce",entra_no_horario:true,carga_semanal:1,professor_id:"q"},{disciplina_id:"fixed",nome:"Fixed",entra_no_horario:true,carga_semanal:1,professor_id:"r"}];
 const result=generateTimetable({turmaId:"a",slots,allSlots:slots,disciplinaNeeds:needs,quadroRows:[{turma_id:"a",slot_id:"fixed",disciplina_id:"fixed",professor_id:"r"}],overwriteUnlocked:false,professorDisponibilidadeMap:buildDisponibilidadeMap([{professor_id:"q",dia_semana:1,periodo_inicio:"09:00",periodo_fim:"12:00",tipo:"indisponivel"}])});
 assert.equal(result.assignments.length,4);assert.equal(result.unmet.length,0);
 assert.equal(result.assignments.find(a=>a.disciplina_id==="scarce")?.slot_id,"first");
 assert.equal(result.assignments.find(a=>a.disciplina_id==="fixed")?.slot_id,"fixed");
});

test("individual generation fills unassigned lessons only after confirmed teachers, preserving room reservations",()=>{
 const slots=[slot("a",1,1,"08:00","09:00"),slot("b",1,2,"09:00","10:00"),slot("c",1,3,"10:00","11:00")];
 const result=generateTimetable({turmaId:"a",slots,allSlots:slots,disciplinaNeeds:[{disciplina_id:"vacant",nome:"Vacant",entra_no_horario:true,carga_semanal:1,professor_id:null,sala_id:"r"},{disciplina_id:"confirmed",nome:"Confirmed",entra_no_horario:true,carga_semanal:1,professor_id:"p",sala_id:"r"}],quadroRows:[{turma_id:"b",slot_id:"c",disciplina_id:"other",sala_id:"r"}],overwriteUnlocked:false,allowUnassigned:true,professorDisponibilidadeMap:buildDisponibilidadeMap([{professor_id:"p",dia_semana:1,periodo_inicio:"09:00",periodo_fim:"11:00",tipo:"indisponivel"}])});
 assert.equal(result.assignments.length,2);
 assert.equal(result.assignments.find(a=>a.disciplina_id==="confirmed")?.slot_id,"a");
 assert.equal(result.assignments.find(a=>a.disciplina_id==="vacant")?.slot_id,"b");
 assert.equal(result.assignments.find(a=>a.disciplina_id==="vacant")?.professor_id,null);
 assert.ok(result.assignments.every(a=>a.sala_id==="r"&&a.slot_id!=="c"));
 assert.deepEqual(result.unmet.map(a=>[a.reason,a.missing]),[["SEM_PROF",0]]);
});
test("daily diversity preference does not leave an eighth feasible lesson empty",()=>{
 const slots=Array.from({length:8},(_,i)=>slot("s"+i,1,i+1,String(i+8).padStart(2,"0")+":00",String(i+9).padStart(2,"0")+":00"));
 const needs=slots.map((_,i)=>({disciplina_id:"d"+i,nome:"D"+i,entra_no_horario:true,carga_semanal:1,professor_id:"p"+i}));
 const result=generateTimetable({turmaId:"a",slots,allSlots:slots,disciplinaNeeds:needs,quadroRows:[],overwriteUnlocked:false,professorDisponibilidadeMap:buildDisponibilidadeMap([])});
 assert.equal(result.assignments.length,8);assert.equal(result.unmet.length,0);
});
