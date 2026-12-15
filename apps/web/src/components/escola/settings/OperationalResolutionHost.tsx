"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AmbientOperationalAssist } from "./AmbientOperationalAssist";
import { ModalShell } from "@/components/ui/ModalShell";
import { fetchSetupState, invalidateSetupStateCache, subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { pendingClassScope, type OperationalReadiness } from "@/lib/setupStateContract";
import { priceResolutionEvidence, priceDiagnosticConfirmed } from "@/lib/financeiro/pending-price-resolution";
import { createAssistSessionMetrics, type AssistSessionMetrics } from "@/lib/assistant/operational-assist-session";
import { authorizedContextualTarget, contextualSnapshotIsActive, contextualResolution, contextualFindingPresent } from "@/lib/setupContextualResolution";

const Resolver = dynamic(() => import("./ContextualResolution").then(m => m.ContextualResolution), { ssr:false, loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar configuração…</p> });
type Access = { available: boolean; canInlineForYear: (yearId: string | null | undefined) => boolean; open: (codes: readonly string[], options?: {queue?:boolean}) => boolean; getSessionMetrics: AssistSessionMetrics["snapshot"] };
type Request = { scope: string; school: string; actor: string; sessionId: string | null; codes: readonly string[]; queue:boolean; trigger: HTMLElement | null };
const ResolutionContext = createContext<Access | null>(null);
export const useOperationalResolution = () => useContext(ResolutionContext);

/** No eager reads, no second registry, no write authorization from presentation state. */
export function OperationalResolutionHost({ children, school, actor, sessionId, enabled, blocked, pathname }: {
  children: ReactNode; school: string | null; actor: string | null; sessionId: string | null; enabled: boolean; blocked: boolean; pathname: string;
}) {
  const epoch = useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const scope = enabled && school && actor ? JSON.stringify([actor,school,sessionId,epoch,pathname]) : null;
  const [request,setRequest] = useState<Request|null>(null);
  const [metrics]=useState(createAssistSessionMetrics);
  const [history]=useState(()=>new Set<string>());
  useEffect(()=>{metrics.reset();history.clear();},[actor,school,epoch,metrics,history]);
  const opening = useRef<Request|null>(null);
  const active = request && scope===request.scope ? request : null;
  // Reset only the dialog, never remount the portal's children on navigation.
  useEffect(()=>{
    if(opening.current && opening.current.scope!==scope)opening.current=null;
    setRequest(old=>old&&old.scope!==scope?null:old);
  },[scope]);
  function open(codes: readonly string[], options?:{queue?:boolean}) {
    if (!scope || !school || !actor || blocked || opening.current?.scope===scope ||
        !codes.length || codes.some(code=>!contextualResolution(code)) ||
        (new URLSearchParams(window.location.search).get("ano_letivo_id")||null)!==sessionId ||
        document.querySelector('[role="dialog"][data-state="open"], [data-balcao-workspace-modal]')) return false;
    const next:Request={scope,school,actor,sessionId,codes:[...new Set(codes)],queue:options?.queue===true,trigger:document.activeElement instanceof HTMLElement?document.activeElement:null};
    opening.current=next;setRequest(next);metrics.record("opened");return true;
  }
  function dismiss(which:Request) {
    if(opening.current===which)opening.current=null;
    setRequest(old=>old===which?null:old);
  }
  const canInlineForYear = (yearId: string | null | undefined) => scope!==null && !!yearId && (sessionId===null || sessionId.toLowerCase()===yearId.toLowerCase());
  return <ResolutionContext.Provider value={{available:scope!==null,canInlineForYear,open,getSessionMetrics:metrics.snapshot}}>
    {children}
    <AmbientOperationalAssist school={school} actor={actor} sessionId={sessionId} pathname={pathname} epoch={epoch} enabled={scope!==null} blocked={blocked||!!active} onOpen={open} metrics={metrics}/>
    {active&&<ResolutionDialog key={active.scope} request={active} onDismiss={()=>dismiss(active)} metrics={metrics} history={history}/>}
  </ResolutionContext.Provider>;
}

function ResolutionDialog({request,onDismiss,metrics,history}:{request:Request;onDismiss:()=>void;metrics:AssistSessionMetrics;history:Set<string>}) {
  const router=useRouter();
  const [target,setTarget]=useState<ReturnType<typeof authorizedContextualTarget>>(null);
  const [phase,setPhase]=useState<"loading"|"unavailable"|"resolved"|"ready">("loading");
  const [attempt,setAttempt]=useState(0);
  const [queueIndex,setQueueIndex]=useState(0);
  const [startedAt]=useState(()=>Date.now());
  const itemStarted=useRef(startedAt);
  const measuredAttempt=useRef("");
  const [followup,setFollowup]=useState("");
  const previousTarget=useRef<ReturnType<typeof authorizedContextualTarget>>(null);
  const lastReadiness=useRef<OperationalReadiness|null>(null);
  const previousReadiness=useRef<OperationalReadiness|null>(null);
  const pinnedYear=useRef<string|null>(request.sessionId);
  const [rechecked,setRechecked]=useState(false);
  const [evidence,setEvidence]=useState<string[]>([]);
  const [warning,setWarning]=useState(false);
  const guard=useRef<(()=>boolean)|null>(null);
  const live=useRef(true);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useEffect(()=>{
    let current=true;
    setPhase("loading");setTarget(null);
    const codes=request.queue?[request.codes[queueIndex]]:request.codes;
    const measure=(event:"verified"|"still_pending"|"unavailable")=>{
      const key=queueIndex+":"+attempt+":"+event;
      if(measuredAttempt.current===key)return;
      measuredAttempt.current=key;metrics.record(event,event==="verified"?Date.now()-itemStarted.current:undefined);
    };
    // Opening is explicit. Always check live server authority and current snapshot.
    invalidateSetupStateCache(request.school);
    fetchSetupState(request.school,pinnedYear.current).then(result=>{
      if(!current)return;
      if(!result.ok || result.data?.actor_id!==request.actor || !contextualSnapshotIsActive(result.data) ||
        (pinnedYear.current!==null&&result.data?.ano_letivo_id!==pinnedYear.current)) {
        measure("unavailable");setPhase("unavailable");return;
      }
      pinnedYear.current=result.data?.ano_letivo_id??null;
      const readiness=result.data?.operational_readiness??null;
      const proof=previousReadiness.current?priceResolutionEvidence(previousReadiness.current,readiness):null;
      setEvidence(proof?.cleared??[]);
      lastReadiness.current=readiness;
      const next=authorizedContextualTarget(result.data,codes);
      const previous=previousTarget.current;
      setFollowup("");
      if(next && previous && next.code===previous.code && next.kind==="prices" && typeof next.expectedCount==="number" && typeof previous.expectedCount==="number" && next.expectedCount<previous.expectedCount) {
        const scope=pendingClassScope((next.snapshot?.prices ?? []).filter(t=>t.reason===(next.code==="FINANCE_ZERO_PRICE_REVIEW"?"gratuidade":"preco")),next.expectedCount);
        const remaining=next.code==="FINANCE_ZERO_PRICE_REVIEW"?"confirmar a gratuitidade":"completar os preços";
        setFollowup(scope?`A configuração avançou. Ainda falta ${remaining} para: ${scope}.`:`A configuração avançou. Ainda falta ${remaining} neste ano lectivo.`);
      }
      const unavailable=!Array.isArray(readiness?.blockers)||(!next&&(contextualFindingPresent(result.data,codes)||!priceDiagnosticConfirmed(readiness,codes)));
      const phaseNext=unavailable?"unavailable":next?"ready":"resolved";
      const historyKey=JSON.stringify([pinnedYear.current,...codes]);
      if(phaseNext==="unavailable")measure("unavailable");
      else if(phaseNext==="ready"&&attempt>0&&previousTarget.current)measure("still_pending");
      else if(phaseNext==="resolved"&&previousTarget.current){measure("verified");history.add(historyKey);if(history.size>48)history.delete(history.values().next().value!);}
      if(phaseNext==="ready"&&history.delete(historyKey))metrics.record("recurred");
      setTarget(next);setPhase(phaseNext);
    }).catch(()=>{if(current){measure("unavailable");setPhase("unavailable");}});
    return()=>{current=false;};
  },[request,attempt,queueIndex,metrics,history]);
  function finish(refresh:boolean) {
    if(!live.current)return;
    onDismiss();
    if(refresh){invalidateSetupStateCache(request.school);router.refresh();}
  }
  function recheck(saved=true) {
    if(!live.current)return;
    if(saved){previousTarget.current=target;previousReadiness.current=target?.kind==="prices"?lastReadiness.current:null;setRechecked(true);}
    else {previousTarget.current=null;previousReadiness.current=null;setRechecked(false);}
    setWarning(false);setAttempt(n=>n+1);
  }
  function nextItem(skip=false) {
    if(guard.current?.()){setWarning(true);return;}
    if(skip)metrics.record("skipped");
    if(!request.queue||queueIndex+1>=request.codes.length){finish(true);return;}
    previousTarget.current=null;previousReadiness.current=null;setRechecked(false);setEvidence([]);setFollowup("");setWarning(false);
    itemStarted.current=Date.now();setPhase("loading");setTarget(null);setQueueIndex(i=>i+1);
  }
  function close() {
    if(guard.current?.()){setWarning(true);return;}
    if(phase==="ready")metrics.record("abandoned");
    finish(attempt>0||phase==="ready"||phase==="resolved"||queueIndex>0);
  }
  return <ModalShell open title={target?.policy.actionLabel??"Configuração"} size={target?.policy.presentation==="workspace"?"workspace":target?.policy.kind==="banking"?"default":"wide"} mobileFullscreen onClose={close}
    onRestoreFocus={()=>{if(request.trigger?.isConnected)request.trigger.focus({preventScroll:true});}}
    footer={warning?<p role="status" className="text-sm text-muted-foreground">Guarde ou cancele a edição antes de fechar.</p>:undefined}>
    {request.queue&&<p aria-live="polite" className="text-sm text-muted-foreground">{queueIndex+1} de {request.codes.length}</p>}
    {phase==="loading"?<p role="status" className="text-sm text-muted-foreground">A verificar…</p>
    :phase==="unavailable"?<div className="space-y-3"><p role="alert" className="text-sm">Não consegui confirmar o estado. Pode tentar novamente.</p><button type="button" className="rounded-xl border border-border px-4 py-2 text-sm font-medium" onClick={()=>setAttempt(n=>n+1)}>Tentar novamente</button></div>
    :phase==="resolved"?<div className="space-y-4">{evidence.length>0&&<PriceEvidence labels={evidence}/>}<p role="status" className="text-sm">{rechecked?"Já não encontro esta pendência. Pode continuar.":"Esta pendência já não consta da configuração actual."}</p><button type="button" className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900" onClick={()=>nextItem()}>{request.queue&&queueIndex+1<request.codes.length?"Próxima":"Continuar"}</button></div>
    :target?<div className="space-y-4">{evidence.length>0&&<PriceEvidence labels={evidence}/>} {followup&&<p role="status" className="text-sm text-foreground">{followup}</p>}<Resolver key={target.code+":"+attempt} {...target} closeGuardRef={guard} onSaved={()=>recheck()} onComplete={()=>recheck()} onRefresh={()=>recheck(false)}/></div>:null}
    {request.queue&&(phase==="ready"||phase==="unavailable")&&<div className="mt-4 flex justify-end"><button type="button" className="rounded-xl px-3 py-2 text-sm text-muted-foreground hover:text-foreground" onClick={()=>nextItem(true)}>Mais tarde</button></div>}
  </ModalShell>;
}


function PriceEvidence({labels}:{labels:string[]}) {
  return <details className="text-sm">
    <summary className="cursor-pointer font-medium text-foreground">Preçário verificado</summary>
    <p className="mt-2 text-muted-foreground">Estas classes já não constam das pendências de propina ou vencimento na nova verificação.</p>
    <ul className="mt-2 space-y-1">{labels.map((label,index)=><li key={label+":"+index}>{label}</li>)}</ul>
  </details>;
}
