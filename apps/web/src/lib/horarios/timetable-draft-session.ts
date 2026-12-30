import {createUuid} from "../browser-compat";
import type {PedagogicalLesson} from "./pedagogical-scheduler-adapter";
import type {TimetableEditorSnapshot} from "./timetable-editor-contract";
import {checkpointFingerprint,lessonsFingerprint,makeDraftCheckpoint,listTimetableCheckpoints,readTimetableCheckpoint,writeTimetableCheckpoint,type DraftCheckpoint,type ScopedCheckpoint} from "./timetable-draft-journal";

export type DraftSessionView={prefix:string;loaded:boolean;record:DraftCheckpoint|null;recovery:DraftCheckpoint|null;error:string|null};
/** Each mounted editor owns a different journal key. Only an exact token may
 * be removed; opening another tab cannot erase either tab's pending work. */
export class TimetableDraftSession{
 private readonly key:string;
 private record:DraftCheckpoint|null=null;
 private pending:ScopedCheckpoint[]=[];
 private adopted:ScopedCheckpoint|null=null;
 private loaded=false;
 private error:string|null=null;
 private requested:string|null=null;
 private tail:Promise<void>=Promise.resolve();
 constructor(private readonly prefix:string,private readonly notify:(view:DraftSessionView)=>void){
  this.key=prefix+":"+createUuid();
 }
 private emit(){
  this.notify({prefix:this.prefix,loaded:this.loaded,record:this.record,recovery:this.adopted||this.record?null:this.pending[0]?.record??null,error:this.error});
 }
 private enqueue(operation:()=>Promise<void>){
  this.tail=this.tail.then(operation).catch(e=>{this.error=e instanceof Error?e.message:"Não foi possível guardar neste dispositivo.";this.emit();});
  return this.tail;
 }
 async initialize(snapshot:TimetableEditorSnapshot){
  await this.enqueue(async()=>{
   const rows=await listTimetableCheckpoints(this.prefix);
   for(const row of rows){
    if(lessonsFingerprint(row.record.items)===lessonsFingerprint(snapshot.items))await writeTimetableCheckpoint(row.key,row.record.token,null);
    else this.pending.push(row);
   }
  });
  this.loaded=true;this.emit();
 }
 write(snapshot:TimetableEditorSnapshot,items:readonly PedagogicalLesson[]){
  if(!this.loaded||this.error||(!this.adopted&&!this.record&&this.pending.length))return;
  const fingerprint=checkpointFingerprint(snapshot.revision,items);
  if(this.requested===fingerprint)return;
  const record=makeDraftCheckpoint(snapshot,items);
  this.requested=fingerprint;
  void this.enqueue(async()=>{
   if(this.error)return;
   const token=this.record?.token??null;
   if(!await writeTimetableCheckpoint(this.key,token,record)){
    // Another tab may have recovered and acknowledged our previous journal.
    // Recreate only if that exact private key is now absent.
    if(await readTimetableCheckpoint(this.key)||!await writeTimetableCheckpoint(this.key,null,record))throw new Error("Não foi possível confirmar a gravação local.");
   }
   this.record=record;
   if(this.adopted){
    // The local replacement is committed before clearing the adopted copy.
    await writeTimetableCheckpoint(this.adopted.key,this.adopted.record.token,null);
    this.adopted=null;
   }
   this.emit();
  });
 }
 acknowledge(snapshot:TimetableEditorSnapshot){
  const token=this.record?.token;
  if(!token||this.error||lessonsFingerprint(snapshot.items)!==lessonsFingerprint(this.record!.items))return;
  void this.enqueue(async()=>{
   if(this.record?.token!==token)return;
   if(!await writeTimetableCheckpoint(this.key,token,null)&&await readTimetableCheckpoint(this.key))throw new Error("O rascunho local foi alterado.");
   this.record=null;this.requested=null;this.emit();
  });
 }
 acceptRecovery(clean=false){
  if(this.adopted||this.record||!this.pending.length)return;
  this.adopted=this.pending.shift()!;
  if(clean){
   const adopted=this.adopted;
   void this.enqueue(async()=>{
    await writeTimetableCheckpoint(adopted.key,adopted.record.token,null);
    if(this.adopted===adopted)this.adopted=null;
    this.emit();
   });
  }
  this.emit();
 }
 clearResolvedCheckpoint(){
  const requested=this.requested;
  void this.enqueue(async()=>{
   if(this.requested!==requested||!this.record)return;
   const token=this.record.token;
   if(!await writeTimetableCheckpoint(this.key,token,null)&&await readTimetableCheckpoint(this.key))throw new Error("Não foi possível concluir a recuperação local.");
   this.record=null;this.requested=null;this.emit();
  });
 }
}
