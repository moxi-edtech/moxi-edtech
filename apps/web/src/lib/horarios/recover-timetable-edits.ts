import type {PedagogicalLesson,PedagogicalSubject} from "./pedagogical-scheduler-adapter";
import type {TimetableEditorSnapshot} from "./timetable-editor-contract";

const same=(a:PedagogicalLesson|undefined,b:PedagogicalLesson|undefined)=>
 (!a&&!b)||!!a&&!!b&&a.slot_id===b.slot_id&&a.disciplina_id===b.disciplina_id&&a.professor_id===b.professor_id&&a.sala_id===b.sala_id&&(a.aula_conjunta_turma_id??null)===(b.aula_conjunta_turma_id??null);
function index(rows:readonly PedagogicalLesson[]){
 const map=new Map<string,PedagogicalLesson>();
 for(const row of rows){if(map.has(row.slot_id))throw new Error("O quadro contém tempos repetidos.");map.set(row.slot_id,row);}
 return map;
}
/** Merge local deltas onto the newly read revision. Never write or retry publication. */
export function recoverTimetableEdits(base:readonly PedagogicalLesson[],local:readonly PedagogicalLesson[],latest:TimetableEditorSnapshot){
 const before=index(base),mine=index(local),current=index(latest.items);
 const keys=new Set([...before.keys(),...mine.keys(),...current.keys()]);
 const conflicts:string[]=[],removed:PedagogicalLesson[]=[],items:PedagogicalLesson[]=[];
 const slots=new Set(latest.slots.map(s=>s.id)),subjects=new Set(latest.subjects.map(s=>s.id)),rooms=new Set(latest.rooms.map(r=>r.id));
 for(const key of keys){
  const b=before.get(key),m=mine.get(key),r=current.get(key);
  const changed=!same(b,m),remoteChanged=!same(b,r);
  if(changed&&remoteChanged&&!same(m,r))conflicts.push(key);
  const chosen=changed?m:r;
  if(!chosen)continue;
  if(!slots.has(chosen.slot_id)||!subjects.has(chosen.disciplina_id)){removed.push(chosen);continue;}
  // A removed room also needs review. Do not silently replace its identity.
  if(chosen.sala_id&&!rooms.has(chosen.sala_id)){removed.push(chosen);continue;}
  items.push(chosen);
 }
 return {items,conflicts,removed,dirty:items.length!==latest.items.length||items.some(row=>!same(row,current.get(row.slot_id)))};
}

export function projectRecoveredGrid(items:readonly PedagogicalLesson[],slotLookup:Record<string,string>){
 const reverse=new Map(Object.entries(slotLookup).map(([key,id])=>[id,key]));
 const grid:Record<string,string|null>={};
 for(const item of items){const key=reverse.get(item.slot_id);if(!key||grid[key])throw new Error("Os tempos foram alterados. Actualize a configuração antes de recuperar o quadro.");grid[key]=item.disciplina_id;}
 return grid;
}


// Only teacher identity follows the canonical assignment. Distribution and
// room choices remain user-owned, and the CAS writer still validates conflicts.
export function rebindConfirmedTeachers(items:readonly PedagogicalLesson[],subjects:readonly PedagogicalSubject[]){
 const owners=new Map(subjects.map(s=>[s.id,s.professor_id]));
 let changed=false;
 const rebound=items.map(item=>{
  if(!owners.has(item.disciplina_id))return item;
  const professor_id=owners.get(item.disciplina_id)??null;
  if(professor_id===item.professor_id)return item;
  changed=true;return {...item,professor_id};
 });
 return {items:rebound,changed};
}
