import type {SchedulerSlot} from "@/components/escola/horarios/SchedulerBoard";

export type PedagogicalSlot={id:string;dia_semana:number;inicio:string;fim:string;ordem?:number;turno_id?:string;is_intervalo?:boolean|null;disciplina_excepcional_id?:string|null};
export type PedagogicalSubject={id:string;nome:string;professor_id:string|null;professor:string|null;carga:number|null;curso_matriz_id?:string|null;janela_horario?:string|null};
export type PedagogicalLesson={slot_id:string;disciplina_id:string;professor_id:string|null;sala_id:string|null;aula_conjunta_turma_id?:string|null};
const days=["Segunda","Terça","Quarta","Quinta","Sexta","Sábado","Domingo"];
const shiftLabels:Record<string,string>={matinal:"Manhã",tarde:"Tarde",noite:"Noite"};

/** The board addresses day/row; the writer addresses immutable slot UUIDs. */
export function pedagogicalSchedulerAdapter(slots:readonly PedagogicalSlot[],items:readonly PedagogicalLesson[],homeTurno?:string){
 const grouped=days.map((day,index)=>({day,slots:slots.filter(s=>s.dia_semana===index+1).sort((a,b)=>a.inicio.localeCompare(b.inicio)||a.fim.localeCompare(b.fim)||a.id.localeCompare(b.id))})).filter(d=>d.slots.length);
 const tempos:SchedulerSlot[]=[];
 const slotLookup:Record<string,string>={};
 const breakLookup:Record<string,string>={};
 const grid:Record<string,string|null>={};
 const bySlot=new Map(items.map(i=>[i.slot_id,i]));
 for(let i=0;i<Math.max(0,...grouped.map(d=>d.slots.length));i++){
   const id="tempo-"+(i+1);
   const horariosPorDia:Record<string,string>={};
   const intervalosPorDia:Record<string,boolean>={};
   for(const day of grouped){
     const slot=day.slots[i];if(!slot)continue;
     const key=day.day+"-"+id;
     horariosPorDia[day.day]=slot.inicio.slice(0,5)+"–"+slot.fim.slice(0,5)+(homeTurno&&slot.turno_id&&slot.turno_id!==homeTurno&&shiftLabels[slot.turno_id]?" · "+shiftLabels[slot.turno_id]:"");
     if(slot.is_intervalo){intervalosPorDia[day.day]=true;breakLookup[key]=slot.id;continue;}
     slotLookup[key]=slot.id;grid[key]=bySlot.get(slot.id)?.disciplina_id??null;
   }
   tempos.push({id,labelDefault:"Tempo "+(i+1),tipo:"aula",horariosPorDia,intervalosPorDia});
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

