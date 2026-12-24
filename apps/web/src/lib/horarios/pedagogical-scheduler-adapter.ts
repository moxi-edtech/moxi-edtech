import type {SchedulerSlot} from "@/components/escola/horarios/SchedulerBoard";
import {isElsewhereSlot} from "./elsewhere-slots";

export type PedagogicalSlot={id:string;dia_semana:number;inicio:string;fim:string;ordem?:number;turno_id?:string;is_intervalo?:boolean|null;disciplina_excepcional_id?:string|null};
export type PedagogicalSubject={id:string;nome:string;professor_id:string|null;professor:string|null;carga:number|null;curso_matriz_id?:string|null;janela_horario?:string|null};
export type PedagogicalLesson={slot_id:string;disciplina_id:string;professor_id:string|null;sala_id:string|null;aula_conjunta_turma_id?:string|null};
const days=["Segunda","Terça","Quarta","Quinta","Sexta","Sábado","Domingo"];
const shiftLabels:Record<string,string>={matinal:"Manhã",tarde:"Tarde",noite:"Noite"};

/** The board addresses day/row; the writer addresses immutable slot UUIDs. */
export function pedagogicalSchedulerAdapter(slots:readonly PedagogicalSlot[],items:readonly PedagogicalLesson[],homeTurno?:string){
 const byTime=(a:PedagogicalSlot,b:PedagogicalSlot)=>a.inicio.localeCompare(b.inicio)||a.fim.localeCompare(b.fim)||a.id.localeCompare(b.id);
 const range=(slot:PedagogicalSlot)=>slot.inicio.slice(0,5)+"–"+slot.fim.slice(0,5);
 const bySlot=new Map(items.map(i=>[i.slot_id,i]));
 // As linhas da turma nunca mudam de sítio por causa de um tempo de outro turno
 // ou criado só para uma disciplina.
 const away=(slot:PedagogicalSlot)=>!!homeTurno&&!!slot.turno_id&&slot.turno_id!==homeTurno;
 const loose=(slot:PedagogicalSlot)=>!!slot.disciplina_excepcional_id||isElsewhereSlot(slot.id);
 const grouped=days.map((day,index)=>({day,index:index+1,cells:slots.filter(s=>s.dia_semana===index+1&&!away(s)&&!loose(s)).sort(byTime)})).filter(d=>slots.some(s=>s.dia_semana===d.index&&(!isElsewhereSlot(s.id)||!away(s))));
 type Row={id:string;section?:string;cells:(PedagogicalSlot|undefined)[]};
 const rows:Row[]=Array.from({length:Math.max(0,...grouped.map(d=>d.cells.length))},(_,i)=>({id:"tempo-"+(i+1),cells:grouped.map(d=>d.cells[i])}));
 // Na mesma hora fica quem tem aula; depois o tempo da escola, o criado e o que ainda não existe.
 const rank=(slot:PedagogicalSlot)=>bySlot.has(slot.id)?0:slot.disciplina_excepcional_id?2:isElsewhereSlot(slot.id)?3:1;
 const rest:PedagogicalSlot[]=[];
 for(const slot of slots.filter(s=>!away(s)&&loose(s)).sort((a,b)=>rank(a)-rank(b)||byTime(a,b))){
   const day=grouped.findIndex(d=>d.index===slot.dia_semana);
   const row=rows.find(r=>r.cells.some(c=>c&&!c.is_intervalo&&range(c)===range(slot))&&(!r.cells[day]||range(r.cells[day]!)===range(slot)));
   const current=row?.cells[day];
   if(row&&(!current||rank(slot)<rank(current)))row.cells[day]=slot;
   else if(!row||rank(slot)===0)rest.push(slot);
 }
 const sectionOf=(slot:PedagogicalSlot)=>away(slot)?shiftLabels[slot.turno_id!]??"Outro turno":"Fora do horário";
 const extra=[...rest,...slots.filter(s=>away(s)&&!s.is_intervalo)].sort(byTime);
 for(const section of new Set(extra.map(sectionOf))){
   const inSection=extra.filter(s=>sectionOf(s)===section);
   for(const time of new Set(inSection.map(range))){
     const perDay=grouped.map(d=>inSection.filter(s=>s.dia_semana===d.index&&range(s)===time).sort((a,b)=>rank(a)-rank(b)||byTime(a,b)));
     // Duas aulas à mesma hora vêem-se ambas; tempos repetidos e vazios não.
     const depth=Math.max(1,...perDay.map(list=>list.filter(s=>rank(s)===0).length));
     for(let i=0;i<depth;i++)rows.push({id:section.toLowerCase().replace(/ /g,"_")+"-"+time.replace("–","-")+(i?"-"+(i+1):""),section,cells:perDay.map(list=>i&&list[i]&&rank(list[i])>0?undefined:list[i])});
   }
 }
 const tempos:SchedulerSlot[]=[];
 const slotLookup:Record<string,string>={};
 const breakLookup:Record<string,string>={};
 const grid:Record<string,string|null>={};
 for(const [index,row] of rows.entries()){
   const horariosPorDia:Record<string,string>={};
   const intervalosPorDia:Record<string,boolean>={};
   row.cells.forEach((slot,i)=>{
     if(!slot)return;
     const key=grouped[i].day+"-"+row.id;
     horariosPorDia[grouped[i].day]=range(slot);
     if(slot.is_intervalo){intervalosPorDia[grouped[i].day]=true;breakLookup[key]=slot.id;return;}
     slotLookup[key]=slot.id;grid[key]=bySlot.get(slot.id)?.disciplina_id??null;
   });
   tempos.push({id:row.id,labelDefault:"Tempo "+(index+1),tipo:"aula",horariosPorDia,intervalosPorDia,...(row.section?{seccao:row.section}:{})});
 }
 return {diasSemana:grouped.map(d=>d.day),tempos,slotLookup,breakLookup,grid};
}

/** Preserve unchanged lessons and destination room; never accept identity from UI. */
export function applyPedagogicalGrid(grid:Record<string,string|null>,slotLookup:Record<string,string>,subjects:readonly PedagogicalSubject[],previous:readonly PedagogicalLesson[],defaultRoomId:string|null=null):PedagogicalLesson[]{
 const subjectMap=new Map(subjects.map(s=>[s.id,s]));
 const previousMap=new Map(previous.map(i=>[i.slot_id,i]));
 return Object.entries(slotLookup).flatMap(([key,slot_id])=>{
   const old=previousMap.get(slot_id);
   const id=grid[key];const subject=id?subjectMap.get(id):undefined;
   if(!Object.prototype.hasOwnProperty.call(grid,key)||id&&!subject)return old?[old]:[];
   if(!subject)return [];
   return old?.disciplina_id===subject.id?[old]:[{slot_id,disciplina_id:subject.id,professor_id:subject.professor_id,sala_id:old?.sala_id??defaultRoomId}];
 });
}

