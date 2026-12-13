import type {PedagogicalSlot,PedagogicalSubject,PedagogicalLesson} from "./pedagogical-scheduler-adapter";

export type TimetableRevision={revision:string;official_id:string|null;draft_id:string|null;source_id?:string|null;items:PedagogicalLesson[]};
export type TimetableHistoryEntry={id:string;status:string;created_at?:string|null;publicado_em?:string|null};
export type TimetableEditorSnapshot=TimetableRevision&{slots:PedagogicalSlot[];subjects:PedagogicalSubject[];rooms:{id:string;nome:string}[];versions?:TimetableHistoryEntry[]};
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
export function timetableRevisionPayload(scope:TimetableScope,revision:string,items:readonly PedagogicalLesson[],mode:"draft"|"publish"){
 return {turma_id:scope.turmaId,ano_letivo_id:scope.yearId,expected_revision:revision,items,mode};
}
export async function saveTimetableRevision(scope:TimetableScope,revision:string,items:readonly PedagogicalLesson[],mode:"draft"|"publish"):Promise<TimetableRevision>{
 const response=await fetch(endpoint(scope),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(timetableRevisionPayload(scope,revision,items,mode))});
 const body=await response.json().catch(()=>null);
 if(!response.ok||body?.ok!==true||!revisionValid(body.data))throw new TimetableEditorError(body?.error||"Não foi possível guardar o quadro.",body?.code,response.status);
 return body.data;
}
export const timetableSource=(snapshot:TimetableRevision)=>snapshot.source_id===undefined?(snapshot.draft_id??snapshot.official_id):snapshot.source_id;
