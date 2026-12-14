"use client";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import type {PedagogicalLesson} from "@/lib/horarios/pedagogical-scheduler-adapter";
import type {TimetableEditorSnapshot,TimetableScope} from "@/lib/horarios/timetable-editor-contract";
import {checkpointFingerprint,timetableDraftKey} from "@/lib/horarios/timetable-draft-journal";
import {TimetableDraftSession,type DraftSessionView} from "@/lib/horarios/timetable-draft-session";

export const TIMETABLE_AUTOSAVE_DELAY=1500;
type Params={scope:TimetableScope|null;snapshot:TimetableEditorSnapshot|null;dirty:boolean;items:readonly PedagogicalLesson[];blocked:boolean;online:boolean;saveDraft:()=>Promise<boolean>};

/** Shared draft-only autosave. React observes immutable journal views. */
export function useTimetableDraftPersistence(params:Params){
 const {scope,snapshot,dirty,items,blocked,online}=params;
 const key=scope&&snapshot?timetableDraftKey(scope,snapshot):null;
 const session=useRef<TimetableDraftSession|null>(null);
 const latest=useRef(params);
 const [view,setView]=useState<DraftSessionView|null>(null);
 const [retry,setRetry]=useState(0);
 useLayoutEffect(()=>{latest.current=params;});
 useEffect(()=>{
  const current=latest.current.snapshot;
  if(!key||!current){session.current=null;setView(null);return;}
  const manager=new TimetableDraftSession(key,next=>{if(session.current===manager)setView(next);});
  session.current=manager;
  setView(null);
  void manager.initialize(current);
  return ()=>{if(session.current===manager)session.current=null;};
 },[key]);
 const state=view?.prefix===key?view:null;
 const ready=!!state?.loaded&&!state.recovery;
 const fingerprint=snapshot?checkpointFingerprint(snapshot.revision,items):null;
 useLayoutEffect(()=>{
  if(!ready||!snapshot||!dirty||state?.error)return;
  session.current?.write(snapshot,items);
 },[ready,snapshot,items,dirty,fingerprint,state?.error]);
 useEffect(()=>{
  if(!ready||dirty||!snapshot||!state?.record)return;
  session.current?.acknowledge(snapshot);
 },[ready,dirty,snapshot,state?.record]);
 const durable=!!state?.record&&!!fingerprint&&checkpointFingerprint(state.record.revision,state.record.items)===fingerprint&&!state.error;
 const attempted=useRef<string|null>(null);
 const attemptKey=key+":"+fingerprint+":"+retry+":"+online;
 useEffect(()=>{if(!online)attempted.current=null;},[online]);
 useEffect(()=>{
  if(!ready||!dirty||!durable||blocked||!online||state?.error||attempted.current===attemptKey)return;
  const manager=session.current;
  const timer=window.setTimeout(()=>{
   const current=latest.current;
   if(current.blocked||!current.online||!current.dirty||session.current!==manager||!current.snapshot||checkpointFingerprint(current.snapshot.revision,current.items)!==fingerprint)return;
   attempted.current=attemptKey;
   void current.saveDraft().catch(()=>false);
  },TIMETABLE_AUTOSAVE_DELAY);
  return ()=>window.clearTimeout(timer);
 },[ready,dirty,durable,blocked,online,attemptKey,fingerprint,state?.error]);
 return {ready,durable,recovery:state?.recovery??null,error:state?.error??(!key&&snapshot?"Não foi possível confirmar a identidade para guardar neste dispositivo.":null),
  acceptRecovery:(clean=false)=>session.current?.acceptRecovery(clean),
  clearResolvedCheckpoint:()=>session.current?.clearResolvedCheckpoint(),
  retry:()=>setRetry(n=>n+1),
  status:!ready?"A recuperar…":dirty?durable?"Por sincronizar":state?.error?"Por guardar":"A guardar neste dispositivo…":snapshot?.draft_id||snapshot?.official_id?"Guardado":"Sem alterações"};
}
