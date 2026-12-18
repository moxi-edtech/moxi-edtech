import type {PedagogicalSlot,PedagogicalSubject,PedagogicalLesson} from "./pedagogical-scheduler-adapter";

export type TimetableRevision={revision:string;official_id:string|null;draft_id:string|null;source_id?:string|null;joint_pending?:number|null;items:PedagogicalLesson[]};
export type TimetableHistoryEntry={id:string;status:string;created_at?:string|null;publicado_em?:string|null};
export type JointLessonCandidate={slot_id:string;disciplina_id:string;professor_id:string;sala_id:string|null;turma_id:string;turma_nome:string;joint_with_current?:boolean};
export type TimetableEditorSnapshot=TimetableRevision&{joint_candidates?:JointLessonCandidate[];slots:PedagogicalSlot[];turno_turma?:"matinal"|"tarde"|"noite";subjects:PedagogicalSubject[];rooms:{id:string;nome:string}[];versions?:TimetableHistoryEntry[];actor_id?:string;school_id?:string};
export type TimetableScope={schoolId:string;turmaId:string;yearId:string};
const endpoint=(scope:TimetableScope)=>`/api/escolas/${encodeURIComponent(scope.schoolId)}/horarios/quadro`;
const revisionValid=(data:unknown):data is TimetableRevision=>{
 if(!data||typeof data!=="object")return false;
 const d=data as TimetableRevision;
 return typeof d.revision==="string"&&/^[a-f0-9]{32}$/.test(d.revision)&&Array.isArray(d.items)
 &&(d.official_id===null||typeof d.official_id==="string")&&(d.draft_id===null||typeof d.draft_id==="string")
 &&(d.source_id===undefined||d.source_id===null||typeof d.source_id==="string");
};
export class TimetableEditorError extends Error{
 constructor(message:string,readonly code?:string,readonly status?:number){super(message);this.name="TimetableEditorError";}
}
export async function readTimetableEditor(scope:TimetableScope,signal?:AbortSignal):Promise<TimetableEditorSnapshot>{
 const params=new URLSearchParams({editor:"1",turma_id:scope.turmaId,ano_letivo_id:scope.yearId});
 const response=await fetch(endpoint(scope)+"?"+params,{cache:"no-store",signal});
 const body=await response.json().catch(()=>null);
 const data=body?.data as TimetableEditorSnapshot|undefined;
 if(!response.ok||body?.ok!==true||!data||!revisionValid(data)||!Array.isArray(data.slots)||!Array.isArray(data.subjects)||!Array.isArray(data.rooms))
  throw new TimetableEditorError(body?.error||"Quadro indisponível.",body?.code,response.status);
 return data;
}
export function timetableRevisionPayload(scope:TimetableScope,revision:string,items:readonly PedagogicalLesson[],mode:"draft"|"publish",actorId?:string){
 return {turma_id:scope.turmaId,ano_letivo_id:scope.yearId,expected_revision:revision,items,mode,...(actorId?{expected_actor_id:actorId,expected_school_id:scope.schoolId}:{})};
}
export async function saveTimetableRevision(scope:TimetableScope,revision:string,items:readonly PedagogicalLesson[],mode:"draft"|"publish",actorId?:string):Promise<TimetableRevision>{
 const response=await fetch(endpoint(scope),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(timetableRevisionPayload(scope,revision,items,mode,actorId))});
 const body=await response.json().catch(()=>null);
 if(!response.ok||body?.ok!==true||!revisionValid(body.data))throw new TimetableEditorError(body?.error||"Não foi possível guardar o quadro.",body?.code,response.status);
 return body.data;
}
export const timetableSource=(snapshot:TimetableRevision)=>snapshot.source_id===undefined?(snapshot.draft_id??snapshot.official_id):snapshot.source_id;

/** Quick assignment belongs to the published grid, never to an unpublished edit. */
export function canAssignInPublishedTimetable(snapshot:TimetableRevision|null,dirty:boolean):boolean{
 return !dirty&&!!snapshot?.official_id&&timetableSource(snapshot)===snapshot.official_id;
}

/** The scoped DP writer can sync a first assignment into a saved revision. */
export function canFirstAssignWithSavedDraft(snapshot:TimetableRevision|null,dirty:boolean):boolean{
 return !dirty&&!!snapshot?.draft_id&&timetableSource(snapshot)===snapshot.draft_id;
}

/** A first draft can replace an owner via the existing canonical writer. */
export function canReplaceInFirstDraft(snapshot:TimetableRevision|null,dirty:boolean):boolean{
 return !!snapshot&&!snapshot.official_id&&(dirty||canFirstAssignWithSavedDraft(snapshot,dirty));
}

/** The scoped writer updates the published projection without consuming the working draft. */
export function canReplaceWithSyncedDraft(snapshot:TimetableRevision|null,dirty:boolean,canSyncAssignments:boolean):boolean{
 if(!canSyncAssignments||!snapshot?.official_id)return false;
 const source=timetableSource(snapshot);
 return (!!snapshot.draft_id&&source===snapshot.draft_id)||(dirty&&source===snapshot.official_id);
}

/**
 * Read one exact version's lessons through the existing quadro reader.
 * Used to compare the editing grid with the published version before
 * confirming publication; it never writes and never substitutes versions.
 */
export async function readTimetableVersionItems(scope:TimetableScope,versaoId:string){
 const params=new URLSearchParams({turma_id:scope.turmaId,ano_letivo_id:scope.yearId,versao_id:versaoId});
 const response=await fetch(endpoint(scope)+"?"+params,{cache:"no-store"});
 const body=await response.json().catch(()=>null);
 if(!response.ok||body?.ok!==true||body.versao_id!==versaoId||!Array.isArray(body.items))
  throw new TimetableEditorError(body?.error||"Não foi possível consultar a versão publicada.",body?.code,response.status);
 return body.items as Array<{slot_id:string;disciplina_id:string;professor_id?:string|null;sala_id?:string|null;aula_conjunta_turma_id?:string|null}>;
}

/** Copy only a compatible official distribution, never staff/room identities. */
export async function copyTimetableDistribution(scope:TimetableScope,sourceId:string,slotLookup:Record<string,string>,subjectIds:readonly string[]){
 if(!sourceId||sourceId===scope.turmaId)throw new Error("Seleccione outra turma.");
 const source=await readTimetableEditor({...scope,turmaId:sourceId});
 if(!source.official_id)throw new Error("A turma de origem não tem um horário publicado.");
 const params=new URLSearchParams({turma_id:sourceId,ano_letivo_id:scope.yearId,versao_id:source.official_id});
 const response=await fetch(endpoint(scope)+"?"+params,{cache:"no-store"});
 const body=await response.json().catch(()=>null);
 if(!response.ok||body?.ok!==true||body.versao_id!==source.official_id||!Array.isArray(body.items)||!body.items.length)
  throw new Error(body?.error||"A turma de origem não tem um horário publicado.");
 return mapCopiedDistribution(body.items,slotLookup,subjectIds);
}

export function mapCopiedDistribution(items:readonly {slot_id:string;disciplina_id:string}[],slotLookup:Record<string,string>,subjectIds:readonly string[]){
 const reverse=new Map(Object.entries(slotLookup).map(([key,id])=>[id,key]));
 const subjects=new Set(subjectIds),grid:Record<string,string|null>={};
 for(const item of items){
  const key=reverse.get(item.slot_id);
  if(!key||!subjects.has(item.disciplina_id)||grid[key])throw new Error("A distribuição da origem não é compatível com os tempos ou disciplinas desta turma.");
  grid[key]=item.disciplina_id;
 }
 return grid;
}
export async function readTimetableCopyCandidates(scope:TimetableScope):Promise<{id:string;nome:string}[]>{
 const params=new URLSearchParams({copy_for:scope.turmaId,ano_letivo_id:scope.yearId});
 const response=await fetch(`/api/escolas/${encodeURIComponent(scope.schoolId)}/horarios/overview?`+params,{cache:"no-store"});
 const body=await response.json().catch(()=>null);
 if(!response.ok||body?.ok!==true||!Array.isArray(body.items)||body.year?.id!==scope.yearId)throw new Error(body?.error||"Não foi possível consultar horários compatíveis.");
 return body.items.filter((t:any)=>t.id!==scope.turmaId&&t.horario_status==="publicado").map((t:any)=>({id:t.id,nome:t.nome??"Turma"}));
}
