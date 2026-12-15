"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useOptionalFeedback } from "@/components/feedback/FeedbackSystem";
import { deriveOperationalAssistContext } from "@/lib/assistant/derive-widget-context";
import { ambientResolutionCandidate } from "@/lib/setupContextualResolution";
import { fetchSetupState, getSetupStateAuthEpoch, subscribeSetupStateRevision } from "@/lib/setupStateClient";

const IDLE_DELAY_MS=2400;
const READ_COOLDOWN_MS=5*60*1000;
const DISPLAY_COOLDOWN_MS=30*60*1000;
const MAX_SCOPES=48;

function remember(map:Map<string,number>,key:string,value:number) {
  map.delete(key);map.set(key,value);
  while(map.size>MAX_SCOPES)map.delete(map.keys().next().value!);
}
function hasActiveOperation() {
  const focus=document.activeElement;
  return document.visibilityState!=="visible" || !navigator.onLine ||
    !!focus?.closest("input,textarea,select,[contenteditable=true]") ||
    !!document.querySelector('[role="dialog"][data-state="open"],[aria-modal="true"],[data-balcao-workspace-modal],[data-sonner-toast]');
}

/** One delayed, deduplicated read per eligible context; never a polling loop.
 * No diagnostics, writes or new server authority in this component.
 */
export function AmbientOperationalAssist({school,actor,sessionId,pathname,epoch,enabled,blocked,onOpen}:{
  school:string|null;actor:string|null;sessionId:string|null;pathname:string;epoch:number;
  enabled:boolean;blocked:boolean;onOpen:(codes:readonly string[])=>boolean;
}) {
  const feedback=useOptionalFeedback();
  const toast=feedback?.toast,dismiss=feedback?.dismiss;
  const latest=useRef({feedback,blocked,onOpen});
  // Publish committed values before browser events, not during React render.
  useLayoutEffect(()=>{latest.current={feedback,blocked,onOpen};},[feedback,blocked,onOpen]);
  const reads=useRef(new Map<string,number>());
  const shown=useRef(new Map<string,number>());
  const seen=useRef(new Set<string>());
  const owner=useRef<string|null>(null);
  useEffect(()=>{
    if(owner.current!==actor){owner.current=actor;reads.current.clear();shown.current.clear();seen.current.clear();}
    const context=deriveOperationalAssistContext(pathname);
    if(!enabled||blocked||!school||!actor||!context||!toast||!dismiss)return;
    const contextKey=JSON.stringify([actor,school,sessionId,context]);
    const displayKey=JSON.stringify([actor,school,sessionId]);
    let cancelled=false;
    let toastId:string|null=null;
    const stop=()=>{cancelled=true;if(toastId){dismiss(toastId);toastId=null;}};
    const onActivity=(e:Event)=>{if(!(e.target instanceof Element&&e.target.closest("[data-ambient-assist]")))stop();};
    const onVisibility=()=>{if(document.visibilityState!=="visible")stop();};
    const valid=()=>!cancelled&&epoch===getSetupStateAuthEpoch()&&!latest.current.blocked&&
      window.location.pathname.replace(/\/$/,"")===pathname.replace(/\/$/,"")&&
      (new URLSearchParams(window.location.search).get("ano_letivo_id")?.toLowerCase()??null)===(sessionId?.toLowerCase()??null);
    const timer=window.setTimeout(async()=>{
      if(!valid()||hasActiveOperation()||latest.current.feedback?.toasts.length)return;
      const now=Date.now();
      if(now-(reads.current.get(contextKey)??0)<READ_COOLDOWN_MS||
         now-(shown.current.get(displayKey)??0)<DISPLAY_COOLDOWN_MS)return;
      remember(reads.current,contextKey,now);
      try{
        const result=await fetchSetupState(school,sessionId);
        if(!valid()||hasActiveOperation()||latest.current.feedback?.toasts.length||!result.ok||result.data?.actor_id!==actor)return;
        const candidate=ambientResolutionCandidate(result.data,pathname);
        if(!candidate)return;
        const findingKey=JSON.stringify([actor,result.data.escola_id,result.data.ano_letivo_id,candidate.code]);
        if(seen.current.has(findingKey))return;
        seen.current.add(findingKey);
        if(seen.current.size>MAX_SCOPES)seen.current.delete(seen.current.values().next().value!);
        remember(shown.current,displayKey,Date.now());
        toastId=toast({ambient:true,variant:"info",duration:0,title:candidate.title,message:candidate.detail,
          action:{label:candidate.actionLabel,onClick:()=>{
            if(!valid()||hasActiveOperation()){stop();return;}
            const open=latest.current.onOpen;
            // Clear suggestion before the existing host performs live revalidation.
            stop();open([candidate.code]);
          }}});
      }catch{/* Optional assistance must never interrupt the page. */}
    },IDLE_DELAY_MS);
    const unsubscribe=subscribeSetupStateRevision(stop);
    document.addEventListener("pointerdown",onActivity,true);
    document.addEventListener("keydown",onActivity,true);
    document.addEventListener("focusin",onActivity,true);
    document.addEventListener("input",onActivity,true);
    document.addEventListener("visibilitychange",onVisibility);
    window.addEventListener("offline",stop);
    return()=>{window.clearTimeout(timer);unsubscribe();stop();
      document.removeEventListener("pointerdown",onActivity,true);
      document.removeEventListener("keydown",onActivity,true);
      document.removeEventListener("focusin",onActivity,true);
      document.removeEventListener("input",onActivity,true);
      document.removeEventListener("visibilitychange",onVisibility);
      window.removeEventListener("offline",stop);
    };
  },[school,actor,sessionId,pathname,epoch,enabled,blocked,toast,dismiss]);
  return null;
}
