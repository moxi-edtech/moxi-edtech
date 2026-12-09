import {generateTimetable,buildDisponibilidadeMap,mapTurnoId,mapTurnoLabel,isPracticalDiscipline,isScienceDiscipline,type Slot,type DisciplinaNeed,type DisponibilidadeRow,type OccupiedAssignment,type AutoScheduleResult} from "./auto-schedule";
import {slotsOverlap} from "./temporal-conflicts";

export type PlanningClass={id:string;nome:string;turno:string|null;sala:string|null;regime_docencia:string;professor_titular_id:string|null;eligible:boolean;protected:boolean};
export type PlanningNeed={turma_id:string;disciplina_id:string;curso_matriz_id:string;nome:string;carga:number;professor_id:string|null;unassigned:boolean;ambiguous?:boolean};
type Faculty={id:string;nome:string;turnos_disponiveis:string[]|null;skills:string[];tempos:number;minutos:number|null;carga_horaria_maxima:number|null;carga_lectiva_limite_minutos:number|null};
export type PlanningSnapshot={ok:true;yearId:string;unknownTeacherLessons?:number;unknownRoomLessons?:number;classes:PlanningClass[];needs:PlanningNeed[];faculty:Faculty[];slots:Slot[];rooms:{id:string;name:string}[];availability:DisponibilidadeRow[];occupied:OccupiedAssignment[]};
export type ClassProposal={turmaId:string;name:string;room:string|null;required:number;subjects:Record<string,string>;assignments:AutoScheduleResult["assignments"];unmet:AutoScheduleResult["unmet"];issue?:string};
export type TeacherProposal={turmaId:string;turma:string;matrixId:string;subject:string;professorId:string;professor:string;projectedPeriods:number;projectedMinutes:number|null;aboveReference:boolean;slotIds:string[]};
const normalize=(v:string)=>v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
const shiftOK=(f:Faculty,t:PlanningClass)=>{
 const label=mapTurnoLabel(t.turno);
 return !!label&&(f.turnos_disponiveis??[]).some(x=>[normalize(label),normalize(t.turno??""),normalize(mapTurnoId(t.turno)??"")].includes(normalize(x)));
};
function seconds(t:string){const parts=t.split(":").map(Number);return parts[0]*3600+parts[1]*60+(parts[2]??0);}
const needFor=(n:PlanningNeed,teacher:string|null,room:string|null):DisciplinaNeed=>{
 const practical=isPracticalDiscipline(n.nome),double=n.carga>=3;
 return {disciplina_id:n.disciplina_id,nome:n.nome,entra_no_horario:true,carga_semanal:n.carga,professor_id:teacher,sala_id:room,requires_double:double,is_practical:practical,is_science:isScienceDiscipline(n.nome),constraints:{max_por_dia:double||practical?2:1}};
};
const temporal=(s:Slot)=>({id:s.id,dia_semana:s.day,inicio:s.start,fim:s.end});
export function planSchool(snapshot:PlanningSnapshot){
 if(!snapshot.ok||snapshot.classes.length>150||snapshot.faculty.length>500||snapshot.slots.length>500||snapshot.needs.length>4000||snapshot.occupied.length>40000||snapshot.availability.length>10000)throw new Error("Dimensão do planeamento acima do limite.");
 const slotsById=new Map(snapshot.slots.map(s=>[s.id,s]));
 if(slotsById.size!==snapshot.slots.length||snapshot.slots.some(s=>!Number.isInteger(s.day)||s.day<1||s.day>7||!Number.isInteger(s.ordem)||!Number.isFinite(seconds(s.start))||!Number.isFinite(seconds(s.end))||seconds(s.start)>=seconds(s.end))
 ||snapshot.occupied.some(a=>!slotsById.has(a.slot_id)))throw new Error("Tempos existentes por reconciliar.");
 // Invalid restrictions fail closed rather than silently creating available time.
 if(snapshot.availability.some(a=>!a.professor_id||!a.dia_semana||a.dia_semana<1||a.dia_semana>7||
   (a.periodo_inicio&&!Number.isFinite(seconds(a.periodo_inicio)))||(a.periodo_fim&&!Number.isFinite(seconds(a.periodo_fim)))||
   (a.periodo_inicio&&a.periodo_fim&&seconds(a.periodo_inicio)>=seconds(a.periodo_fim))))throw new Error("Disponibilidade docente por reconciliar.");
 const ranges=buildDisponibilidadeMap(snapshot.availability);
 const faculty=new Map(snapshot.faculty.map(f=>[f.id,f]));
 if(faculty.size!==snapshot.faculty.length)throw new Error("Identidade docente por reconciliar.");
 const byClass=new Map<string,PlanningNeed[]>();
 for(const n of snapshot.needs){const rows=byClass.get(n.turma_id)??[];rows.push(n);byClass.set(n.turma_id,rows);}
 const targets=snapshot.classes.filter(c=>c.eligible&&!c.protected).sort((a,b)=>a.id.localeCompare(b.id));
 const roomFor=(c:PlanningClass)=>{const matches=snapshot.rooms.filter(r=>r.name===c.sala);return matches.length===1?matches[0].id:null;};
 const validSlots=(c:PlanningClass)=>snapshot.slots.filter(s=>s.turno===mapTurnoId(c.turno));
 const teacherFor=(n:PlanningNeed,c:PlanningClass)=>{const f=n.professor_id?faculty.get(n.professor_id):null;return f&&shiftOK(f,c)?f.id:null;};
 function relevant(rows:OccupiedAssignment[],c:PlanningClass,teachers:Set<string>,room:string|null){
  return rows.filter(r=>r.turma_id===c.id||(r.professor_id&&teachers.has(r.professor_id))||(room&&r.sala_id===room));
 }
 function run(order:PlanningClass[]){
  const occupied=[...snapshot.occupied];const proposals:ClassProposal[]=[];
  for(const c of order){
   const needs=byClass.get(c.id)??[],room=roomFor(c),slots=validSlots(c);
   const validNeeds=needs.map(n=>needFor(n,teacherFor(n,c),room));
   const teachers=new Set(validNeeds.flatMap(n=>n.professor_id?[n.professor_id]:[]));
   const required=needs.reduce((sum,n)=>sum+Math.max(0,n.carga),0);
   if(!needs.length||!slots.length||(c.sala&&!room)||needs.some(n=>n.ambiguous)||new Set(needs.map(n=>n.disciplina_id)).size!==needs.length){
    proposals.push({turmaId:c.id,name:c.nome,room:c.sala,required,subjects:Object.fromEntries(needs.map(n=>[n.disciplina_id,n.nome])),assignments:[],unmet:[],issue:!needs.length||needs.some(n=>n.ambiguous)||new Set(needs.map(n=>n.disciplina_id)).size!==needs.length?"Disciplinas por reconciliar":!slots.length?"Tempos por configurar":"Sala por reconciliar"});continue;
   }
   const result=generateTimetable({turmaId:c.id,slots,allSlots:snapshot.slots,disciplinaNeeds:validNeeds,quadroRows:relevant(occupied,c,teachers,room),overwriteUnlocked:false,professorDisponibilidadeMap:ranges,disciplinaSemTurno:new Set(needs.filter(n=>n.professor_id&&!teacherFor(n,c)).map(n=>n.disciplina_id))});
   occupied.push(...result.assignments.map(a=>({...a,turma_id:c.id})));
   proposals.push({turmaId:c.id,name:c.nome,room:c.sala,required,subjects:Object.fromEntries(needs.map(n=>[n.disciplina_id,n.nome])),assignments:result.assignments,unmet:result.unmet});
  }
  return {proposals,occupied,score:proposals.reduce((sum,p)=>sum+p.assignments.length,0)};
 }
 // Compare bounded deterministic orders; a scarce teacher's classes run first.
 const scarcity=(c:PlanningClass)=>(byClass.get(c.id)??[]).reduce((n,d)=>n+(d.professor_id? (ranges.get(d.professor_id)?.length??0)*2:0)+Math.max(0,d.carga),0);
 const orders=[[...targets].sort((a,b)=>scarcity(b)-scarcity(a)||a.id.localeCompare(b.id)),[...targets].sort((a,b)=>scarcity(a)-scarcity(b)||a.id.localeCompare(b.id))];
 let best=run(orders[0]);const alternative=run(orders[1]);if(alternative.score>best.score)best=alternative;
 // Separate hypothetical staffing plan, built AFTER reserving confirmed classes.
 // It never injects a proposed teacher into the confirmed timetable preview.
 const planned=[...best.occupied],staffing:TeacherProposal[]=[];
 const loads=new Map(snapshot.faculty.map(f=>[f.id,{periods:f.tempos,minutes:f.minutos}]));
 const candidates=(n:PlanningNeed,c:PlanningClass)=>snapshot.faculty.filter(f=>f.skills.includes(n.disciplina_id)&&shiftOK(f,c)&&(c.regime_docencia!=="monodocencia"||f.id===c.professor_titular_id));
 const blockedClasses=new Set(best.proposals.filter(p=>p.issue).map(p=>p.turmaId));
 const vacancies=targets.filter(c=>!blockedClasses.has(c.id)).flatMap(c=>(byClass.get(c.id)??[]).filter(n=>n.unassigned&&n.carga>0).map(n=>({n,c,options:candidates(n,c)}))).sort((a,b)=>a.options.length-b.options.length||b.n.carga-a.n.carga||a.c.id.localeCompare(b.c.id)||a.n.disciplina_id.localeCompare(b.n.disciplina_id));
 let attempts=0;const maxAttempts=300;let unreviewed=0;
 for(const {n,c,options} of vacancies){
  if(attempts>=maxAttempts){unreviewed++;continue;}
  const room=roomFor(c),slots=validSlots(c);
  if(!slots.length||(c.sala&&!room))continue;
  const ratio=(f:Faculty)=>{const l=loads.get(f.id)!;return f.carga_lectiva_limite_minutos&&l.minutes!=null?l.minutes/f.carga_lectiva_limite_minutos:f.carga_horaria_maxima?l.periods/f.carga_horaria_maxima:l.periods;};
  options.sort((a,b)=>Number(b.id===c.professor_titular_id)-Number(a.id===c.professor_titular_id)||ratio(a)-ratio(b)||a.id.localeCompare(b.id));
  for(const f of options){
   if(attempts++>=maxAttempts)break;
   const existing=planned.filter(a=>a.turma_id===c.id);
   const result=generateTimetable({turmaId:c.id,slots,allSlots:snapshot.slots,disciplinaNeeds:[needFor(n,f.id,room)],quadroRows:relevant(planned,c,new Set([f.id]),room),overwriteUnlocked:false,professorDisponibilidadeMap:ranges});
   const added=result.assignments.filter(a=>!existing.some(x=>x.slot_id===a.slot_id));
   if(added.length!==n.carga)continue;
   planned.push(...added.map(a=>({...a,turma_id:c.id})));
   const load=loads.get(f.id)!;
   load.periods+=added.length;
   if(load.minutes!=null)load.minutes+=added.reduce((sum,a)=>{const s=slotsById.get(a.slot_id)!;return sum+(seconds(s.end)-seconds(s.start))/60;},0);
   const aboveReference=f.carga_lectiva_limite_minutos!=null?load.minutes!=null&&load.minutes>f.carga_lectiva_limite_minutos:f.carga_horaria_maxima!=null&&load.periods>f.carga_horaria_maxima;
   staffing.push({turmaId:c.id,turma:c.nome,matrixId:n.curso_matriz_id,subject:n.nome,professorId:f.id,professor:f.nome,projectedPeriods:load.periods,projectedMinutes:load.minutes,aboveReference,slotIds:added.map(a=>a.slot_id)});
   break;
  }
 }
 // Independent assertion of resource conflicts in newly proposed rows.
 const added=planned.slice(snapshot.occupied.length);
 const resources=new Map<string,Slot[]>();
 const resourceKeys=(a:OccupiedAssignment)=>[`turma:${a.turma_id}`,...(a.professor_id?[`professor:${a.professor_id}`]:[]),...(a.sala_id?[`sala:${a.sala_id}`]:[])];
 function reserveForCheck(a:OccupiedAssignment,check:boolean){
  const slot=slotsById.get(a.slot_id)!;
  for(const key of resourceKeys(a)){
   const dayKey=key+":"+slot.day,prior=resources.get(dayKey)??[];
   if(check&&prior.some(other=>slotsOverlap(temporal(slot),temporal(other))))throw new Error("Conflito na proposta global.");
   prior.push(slot);resources.set(dayKey,prior);
  }
 }
 for(const a of snapshot.occupied)reserveForCheck(a,false);
 for(const a of added)reserveForCheck(a,true);

 return {ok:true,yearId:snapshot.yearId,unknownTeacherLessons:snapshot.unknownTeacherLessons??snapshot.occupied.filter(a=>!a.professor_id).length,unknownRoomLessons:snapshot.unknownRoomLessons??snapshot.occupied.filter(a=>!a.sala_id).length,protectedCount:snapshot.classes.filter(c=>c.protected).length,classes:best.proposals.sort((a,b)=>a.name.localeCompare(b.name,"pt",{numeric:true})),staffing,unassigned:vacancies.length-staffing.length,unreviewed,scheduled:best.score,required:best.proposals.reduce((n,p)=>n+p.required,0),slots:snapshot.slots,faculty:snapshot.faculty.map(f=>({id:f.id,name:f.nome})),rooms:snapshot.rooms};
}
export type SchoolPlanningResult=ReturnType<typeof planSchool>;
