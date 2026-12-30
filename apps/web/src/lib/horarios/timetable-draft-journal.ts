import {createUuid} from "@/lib/browser-compat";
import type {PedagogicalLesson} from "./pedagogical-scheduler-adapter";
import type {TimetableEditorSnapshot,TimetableScope} from "./timetable-editor-contract";
import {compareAndSwapSnapshot,readSnapshotStrict,listTimetableSnapshots} from "@/lib/offline/store";

export type DraftCheckpoint={token:string;revision:string;base:PedagogicalLesson[];items:PedagogicalLesson[]};
export function timetableDraftKey(scope:TimetableScope,snapshot:TimetableEditorSnapshot){
 if(!snapshot.actor_id||!snapshot.school_id)return null;
 return "timetable-draft:v1:"+JSON.stringify([snapshot.actor_id,snapshot.school_id,scope.yearId,scope.turmaId]);
}
export function lessonsFingerprint(rows:readonly PedagogicalLesson[]){
 return JSON.stringify(rows.map(r=>[r.slot_id,r.disciplina_id,r.professor_id??null,r.sala_id??null]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
}
export function checkpointFingerprint(revision:string,rows:readonly PedagogicalLesson[]){
 return revision+":"+lessonsFingerprint(rows);
}
export function makeDraftCheckpoint(snapshot:TimetableEditorSnapshot,items:readonly PedagogicalLesson[]):DraftCheckpoint{
 return {token:createUuid(),revision:snapshot.revision,base:snapshot.items.map(row=>({...row})),items:items.map(row=>({...row}))};
}
function validRows(rows:unknown):rows is PedagogicalLesson[]{
 return Array.isArray(rows)&&rows.length<=500&&new Set(rows.map(row=>row?.slot_id)).size===rows.length&&rows.every(r=>r&&typeof r.slot_id==="string"&&typeof r.disciplina_id==="string"&&(r.professor_id===null||typeof r.professor_id==="string")&&(r.sala_id===null||typeof r.sala_id==="string"));
}
function validateCheckpoint(p:DraftCheckpoint):DraftCheckpoint{
 if(!p||typeof p.token!=="string"||!/^[a-f0-9]{32}$/.test(p.revision)||!validRows(p.base)||!validRows(p.items))throw new Error("Não foi possível confirmar o rascunho local.");
 return p;
}
export async function readTimetableCheckpoint(key:string):Promise<DraftCheckpoint|null>{
 const stored=await readSnapshotStrict<DraftCheckpoint>(key);
 return stored?validateCheckpoint(stored.payload):null;
}
export type ScopedCheckpoint={key:string;record:DraftCheckpoint};
export async function listTimetableCheckpoints(prefix:string):Promise<ScopedCheckpoint[]>{
 const rows=await listTimetableSnapshots<DraftCheckpoint>(prefix);
 return rows.filter(row=>row.key===prefix||row.key.startsWith(prefix+":")).sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt)||a.key.localeCompare(b.key)).map(row=>({key:row.key,record:validateCheckpoint(row.payload)}));
}
export const writeTimetableCheckpoint=(key:string,expected:string|null,record:DraftCheckpoint|null)=>compareAndSwapSnapshot(key,expected,record);
