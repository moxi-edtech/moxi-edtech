"use client";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import type {PedagogicalLesson} from "@/lib/horarios/pedagogical-scheduler-adapter";
import type {TimetableEditorSnapshot,TimetableScope} from "@/lib/horarios/timetable-editor-contract";
import {checkpointFingerprint,lessonsFingerprint,makeDraftCheckpoint,readTimetableCheckpoint,timetableDraftKey,writeTimetableCheckpoint,type DraftCheckpoint} from "@/lib/horarios/timetable-draft-journal";

export const TIMETABLE_AUTOSAVE_DELAY=1500;
type Context={key:string;loaded:boolean;record:DraftCheckpoint|null;recovery:DraftCheckpoint|null;tail:Promise<void>;requested:string|null;error:string|null};
type Params={scope:TimetableScope|null;snapshot:TimetableEditorSnapshot|null;dirty:boolean;items:readonly PedagogicalLesson[];blocked:boolean;online:boolean;saveDraft:()=>Promise<boolean>};

/** Single persistence policy for both editors. No queue replay, polling, or publication. */
export function useTimetableDraftPersistence(params:Params){
 const {scope,snapshot,dirty,items,blocked,online}=params;
 const key=scope&&snapshot?timetableDraftKey(scope,snapshot):null;
 const ref=useRef<Context|null>(null);
 const latest=useRef(params);
 useLayoutEffect(()=>{latest.current=params;});
 const [tick,setTick]=useState(0);
 const [retry,setRetry]=useState(0);
 const signal=(ctx:Context)=>{if(ref.current===ctx)setTick(n=>n+1);};
 useEffect(()=>{
  if(!key){ref.current=null;return;}
  const ctx:Context={key,loaded:false,record:null,recovery:null,tail:Promise.resolve(),requested:null,error:null};
  ref.current=ctx;signal(ctx);
  void readTimetableCheckpoint(key).then(record=>{
   ctx.record=record;
   ctx.recovery=record&&snapshot&&lessonsFingerprint(record.items)===lessonsFingerprint(snapshot.items)?null:record;
  }).catch(e=>{ctx.error=e instanceof Error?e.message:"Não foi possível abrir o rascunho local.";})
   .finally(()=>{ctx.loaded=true;signal(ctx);});
  return ()=>{if(ref.current===ctx)ref.current=null;};
 },[key]);
 const ctx=ref.current?.key===key?ref.current:null;
 const ready=!!ctx?.loaded&&!ctx.recovery;
 const fingerprint=snapshot?checkpointFingerprint(snapshot.revision,items):null;
 // Persist the latest complete local state immediately after an edit is committed
 // to React. Serialise local transactions, and only acknowledge at IDB commit.
 useLayoutEffect(()=>{
  if(!ctx?.loaded||ctx.recovery||ctx.error||!snapshot||!fingerprint||!dirty)return;
  if(ctx.requested===fingerprint)return;
  ctx.requested=fingerprint;
  const record=makeDraftCheckpoint(snapshot,items);
  ctx.tail=ctx.tail.then(async()=>{
   if(ctx.error)return;
   if(!await writeTimetableCheckpoint(ctx.key,ctx.record?.token??null,record))throw new Error("Outro separador tem alterações por sincronizar. Guarde o quadro antes de fechar.");
   ctx.record=record;signal(ctx);
  }).catch(e=>{ctx.error=e instanceof Error?e.message:"Não foi possível guardar neste dispositivo.";signal(ctx);});
 },[ctx,ctx?.loaded,ctx?.recovery,ctx?.error,dirty,fingerprint]);
 // Only remove a checkpoint when the server snapshot proves it contains the
 // same state; a dirty flag changing on navigation is NOT an acknowledgement.
 useEffect(()=>{
  if(!ctx?.loaded||ctx.recovery||dirty||!snapshot||!ctx.record||ctx.error)return;
  if(lessonsFingerprint(snapshot.items)!==lessonsFingerprint(ctx.record.items))return;
  const token=ctx.record.token;
  ctx.tail=ctx.tail.then(async()=>{
   if(ctx.record?.token!==token)return;
   if(await writeTimetableCheckpoint(ctx.key,token,null)){ctx.record=null;ctx.requested=null;signal(ctx);}
   else{ctx.error="O rascunho local foi alterado noutro separador.";signal(ctx);}
  }).catch(e=>{ctx.error=e instanceof Error?e.message:"Não foi possível confirmar a gravação local.";signal(ctx);});
 },[ctx,ctx?.record,ctx?.recovery,dirty,snapshot?.revision,tick]);
 const durable=!!ctx?.record&&!!fingerprint&&checkpointFingerprint(ctx.record.revision,ctx.record.items)===fingerprint&&!ctx.error;
 const attempted=useRef<string|null>(null);
 const attemptKey=key+":"+fingerprint+":"+retry+":"+online;
 useEffect(()=>{if(!online)attempted.current=null;},[online]);
 useEffect(()=>{
  if(!ready||!dirty||!durable||blocked||!online||ctx?.error||attempted.current===attemptKey)return;
  const timer=window.setTimeout(()=>{
   const current=latest.current;
   if(current.blocked||!current.online||!current.dirty||ref.current!==ctx)return;
   attempted.current=attemptKey;
   void current.saveDraft().catch(()=>false);
  },TIMETABLE_AUTOSAVE_DELAY);
  return ()=>window.clearTimeout(timer);
 },[ready,dirty,durable,blocked,online,attemptKey,ctx,ctx?.error]);
 function clearResolvedCheckpoint(){
  if(!ctx||ctx.error)return;
  const requested=ctx.requested;
  ctx.tail=ctx.tail.then(async()=>{
   if(ctx.requested!==requested||!ctx.record)return;
   if(!await writeTimetableCheckpoint(ctx.key,ctx.record.token,null))throw new Error("O rascunho local foi alterado noutro separador.");
   ctx.record=null;ctx.requested=null;signal(ctx);
  }).catch(e=>{ctx.error=e instanceof Error?e.message:"Não foi possível concluir a recuperação local.";signal(ctx);});
 }
 return {ready,durable,recovery:ctx?.recovery??null,error:ctx?.error??(!key&&snapshot?"Não foi possível confirmar a identidade para guardar neste dispositivo.":null),
  acceptRecovery:(clean=false)=>{if(ctx?.recovery){ctx.recovery=null;ctx.requested=null;if(clean)clearResolvedCheckpoint();signal(ctx);}},
  clearResolvedCheckpoint,
  retry:()=>setRetry(n=>n+1),
  status:!ready?"A recuperar…":dirty?durable?"Por sincronizar":ctx?.error?"Por guardar":"A guardar neste dispositivo…":snapshot?.draft_id||snapshot?.official_id?"Guardado":"Sem alterações"};
}
