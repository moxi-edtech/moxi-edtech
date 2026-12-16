"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useOptionalFeedback } from "@/components/feedback/FeedbackSystem";
import { deriveOperationalAssistContext } from "@/lib/assistant/derive-widget-context";
import { nextAssistDeferral, type AssistSessionMetrics } from "@/lib/assistant/operational-assist-session";
import { ambientResolutionCandidate } from "@/lib/setupContextualResolution";
import { readAssistDeferral, writeAssistDeferral, pruneAssistDeferrals } from "@/lib/assist-deferral-storage";
import { fetchSetupState, getSetupStateAuthEpoch, subscribeSetupStateRevision } from "@/lib/setupStateClient";

const IDLE_DELAY_MS=2400;
const READ_COOLDOWN_MS=5*60*1000;
const DISPLAY_COOLDOWN_MS=30*60*1000;
const MAX_SCOPES=48;


// Presentation preference only: never alters a finding or domain authority.
// Explicit defer is distinct from navigation, activity, refresh or successful resolution.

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
export function AmbientOperationalAssist({school,actor,sessionId,pathname,epoch,enabled,blocked,onOpen,metrics}:{
  school:string|null;actor:string|null;sessionId:string|null;pathname:string;epoch:number;
  enabled:boolean;blocked:boolean;onOpen:(codes:readonly string[],options?:{source:"ambient"})=>boolean;metrics:AssistSessionMetrics;
}) {
  const feedback=useOptionalFeedback();
  const toast=feedback?.toast,dismiss=feedback?.dismiss;
  const latest=useRef({feedback,blocked,onOpen});
  // Publish committed values before browser events, not during React render.
  useLayoutEffect(()=>{latest.current={feedback,blocked,onOpen};},[feedback,blocked,onOpen]);
  const reads=useRef(new Map<string,number>());
  const shown=useRef(new Map<string,number>());
  const seen=useRef(new Set<string>());
  const deferred=useRef(new Map<string,number>());
  const owner=useRef<string|null>(null);
  const deferCount=useRef(new Map<string,number>());
  useEffect(()=>{
    const ownerKey=JSON.stringify([actor,school,epoch]);
    if(owner.current!==ownerKey){owner.current=ownerKey;reads.current.clear();shown.current.clear();seen.current.clear();deferred.current.clear();deferCount.current.clear();}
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
        const findingKeyFor=(code:string)=>JSON.stringify([actor,result.data?.escola_id,result.data?.ano_letivo_id,code]);
        pruneAssistDeferrals();
        const candidate=ambientResolutionCandidate(result.data,pathname,code=>{
          // O painel de preços do Financeiro (MissingPricingAlert) já mostra
          // esta pendência no lugar, com evidência por classe/curso e o mesmo
          // host. Sugerir também em ambiente duplicaria a faixa; sem painel
          // visível (adiado, indisponível ou outra superfície), o ambiente
          // continua a ser a rede de segurança.
          if((code==="FINANCE_PRICING_MISSING"||code==="FINANCE_ZERO_PRICE_REVIEW")&&document.querySelector("[data-assist-pricing-panel]"))return false;
          const key=findingKeyFor(code);
          // Persistent deferral survives refresh (same browser, scoped).
          // Chave do snapshot e chave de escrita (escola/ano da rota, usada pelo
          // painel de preços e pelo host) podem divergir slug/UUID ou ano
          // implícito: respeitar qualquer adiamento válido das duas.
          const persisted=readAssistDeferral(actor,result.data?.escola_id??school,result.data?.ano_letivo_id??sessionId,code)
            ??readAssistDeferral(actor,school,sessionId,code);
          if(persisted){deferred.current.set(key,persisted.until);deferCount.current.set(key,persisted.count);}
          const until=deferred.current.get(key);
          // A deferred finding can return after its cooldown; other shown
          // findings stay quiet for this mounted session. Select the next
          // eligible finding rather than starving it behind the first one.
          return until!==undefined?Date.now()>=until:!seen.current.has(key);
        });
        if(!candidate)return;
        const findingKey=findingKeyFor(candidate.code);
        deferred.current.delete(findingKey);
        seen.current.add(findingKey);
        if(seen.current.size>MAX_SCOPES)seen.current.delete(seen.current.values().next().value!);
        remember(shown.current,displayKey,Date.now());
        metrics.record("shown",undefined,{presentation:"ambient",source:"ambient"});
        toastId=toast({ambient:true,variant:"info",duration:0,title:candidate.title,message:candidate.detail,
          onDefer:()=>{
            if(!valid())return;
            const next=nextAssistDeferral(deferCount.current.get(findingKey)??0,Date.now());
            remember(deferCount.current,findingKey,next.count);
            remember(deferred.current,findingKey,next.until);
            // Same canonical scope the read above uses, so the deferral
            // survives refresh even with a slug route / unselected year.
            writeAssistDeferral(actor,result.data?.escola_id??school,result.data?.ano_letivo_id??sessionId,candidate.code,next);
            metrics.record("deferred",undefined,{presentation:"ambient",source:"ambient"});
            stop();
          },
          action:{label:candidate.actionLabel,onClick:()=>{
            if(!valid()||hasActiveOperation()){stop();return;}
            const open=latest.current.onOpen;
            // Clear suggestion before the existing host performs live revalidation.
            stop();open([candidate.code],{source:"ambient"});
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
  },[school,actor,sessionId,pathname,epoch,enabled,blocked,toast,dismiss,metrics]);
  return null;
}
