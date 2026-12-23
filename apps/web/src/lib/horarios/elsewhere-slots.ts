import {TURNO_OPOSTO,type TurnoId} from "./janela-disciplina";
import type {PedagogicalSlot} from "./pedagogical-scheduler-adapter";

const PREFIX="livre:";
type ConfiguredTime={id:string;turno_id:string;dia_semana:number;inicio:string;fim:string;is_intervalo?:boolean|null};
export const isElsewhereSlot=(id:string)=>id.startsWith(PREFIX);

/**
 * Tempos que esta turma ainda não usa mas pode usar: o turno oposto, de segunda
 * a sexta, e o sábado com as horas da própria turma. Só existem no ecrã; ao
 * colocar uma aula, o servidor cria o tempo real para essa turma e disciplina.
 */
export function elsewhereSlots(times:readonly ConfiguredTime[],known:readonly PedagogicalSlot[],home:TurnoId):PedagogicalSlot[]{
 const lessons=times.filter(t=>!t.is_intervalo);
 const taken=new Set(known.map(s=>[s.turno_id,s.dia_semana,s.inicio.slice(0,5)].join()));
 const build=(turno:TurnoId,day:number,t:ConfiguredTime):PedagogicalSlot=>({id:`${PREFIX}${turno}:${day}:${t.inicio.slice(0,5)}-${t.fim.slice(0,5)}`,turno_id:turno,dia_semana:day,inicio:t.inicio,fim:t.fim});
 const opposite=TURNO_OPOSTO[home];
 const result=opposite?lessons.filter(t=>t.turno_id===opposite&&t.dia_semana>=1&&t.dia_semana<=5).map(t=>build(opposite,t.dia_semana,t)):[];
 // O dia mais completo da turma serve de modelo ao sábado, se este ainda não tiver tempos.
 const own=lessons.filter(t=>t.turno_id===home);
 if(!own.some(t=>t.dia_semana===6)){
  const model=[1,2,3,4,5].map(day=>own.filter(t=>t.dia_semana===day)).reduce((best,day)=>day.length>best.length?day:best,[] as ConfiguredTime[]);
  result.push(...model.map(t=>build(home,6,t)));
 }
 return result.filter(s=>!taken.has([s.turno_id,s.dia_semana,s.inicio.slice(0,5)].join()));
}

/** As mudanças entre dois quadros, separando as que já cabem das que pedem um tempo novo. */
export function planElsewhere(args:{before:Readonly<Record<string,string|null>>;after:Readonly<Record<string,string|null>>;slotLookup:Readonly<Record<string,string>>;allowed:(slotId:string,subjectId:string)=>boolean}){
 const removed:string[]=[],placed:{slotId:string;subjectId:string}[]=[],created:{slotId:string;subjectId:string}[]=[];
 for(const [key,slotId] of Object.entries(args.slotLookup)){
  const was=args.before[key]??null,now=args.after[key]??null;
  if(was===now)continue;
  if(was)removed.push(slotId);
  if(now)(args.allowed(slotId,now)?placed:created).push({slotId,subjectId:now});
 }
 return {removed,placed,created};
}
