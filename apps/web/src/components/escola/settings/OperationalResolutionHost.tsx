"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AmbientOperationalAssist } from "./AmbientOperationalAssist";
import { ModalShell } from "@/components/ui/ModalShell";
import { fetchSetupState, invalidateSetupStateCache, subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { pendingClassScope, type OperationalReadiness } from "@/lib/setupStateContract";
import { priceResolutionEvidence, priceDiagnosticConfirmed } from "@/lib/financeiro/pending-price-resolution";
import { authorizedContextualTarget, contextualSnapshotIsActive, contextualResolution, contextualFindingPresent } from "@/lib/setupContextualResolution";
import { AssistConfirmation, AssistErrorState, AssistLoading, AssistQueueHeader } from "@/components/assist/AssistExperience";

const Resolver = dynamic(() => import("./ContextualResolution").then(m => m.ContextualResolution), { ssr:false, loading:()=> <AssistLoading message="A preparar…" /> });
type Access = { available: boolean; canInlineForYear: (yearId: string | null | undefined) => boolean; open: (codes: readonly string[]) => boolean };
type Request = { scope: string; school: string; actor: string; sessionId: string | null; codes: readonly string[]; trigger: HTMLElement | null };
const ResolutionContext = createContext<Access | null>(null);
export const useOperationalResolution = () => useContext(ResolutionContext);

/** No eager reads, no second registry, no write authorization from presentation state. */
export function OperationalResolutionHost({ children, school, actor, sessionId, enabled, blocked, pathname }: {
  children: ReactNode; school: string | null; actor: string | null; sessionId: string | null; enabled: boolean; blocked: boolean; pathname: string;
}) {
  const epoch = useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const scope = enabled && school && actor ? JSON.stringify([actor,school,sessionId,epoch,pathname]) : null;
  const [request,setRequest] = useState<Request|null>(null);
  const opening = useRef<Request|null>(null);
  const active = request && scope===request.scope ? request : null;
  // Reset only the dialog, never remount the portal's children on navigation.
  useEffect(()=>{
    if(opening.current && opening.current.scope!==scope)opening.current=null;
    setRequest(old=>old&&old.scope!==scope?null:old);
  },[scope]);
  function open(codes: readonly string[]) {
    if (!scope || !school || !actor || blocked || opening.current?.scope===scope ||
        !codes.length || codes.some(code=>!contextualResolution(code)) ||
        (new URLSearchParams(window.location.search).get("ano_letivo_id")||null)!==sessionId ||
        document.querySelector('[role="dialog"][data-state="open"], [data-balcao-workspace-modal]')) return false;
    const next:Request={scope,school,actor,sessionId,codes:[...new Set(codes)],trigger:document.activeElement instanceof HTMLElement?document.activeElement:null};
    opening.current=next;setRequest(next);return true;
  }
  function dismiss(which:Request) {
    if(opening.current===which)opening.current=null;
    setRequest(old=>old===which?null:old);
  }
  const canInlineForYear = (yearId: string | null | undefined) => scope!==null && !!yearId && (sessionId===null || sessionId.toLowerCase()===yearId.toLowerCase());
  return <ResolutionContext.Provider value={{available:scope!==null,canInlineForYear,open}}>
    {children}
    <AmbientOperationalAssist school={school} actor={actor} sessionId={sessionId} pathname={pathname} epoch={epoch} enabled={scope!==null} blocked={blocked||!!active} onOpen={open}/>
    {active&&<ResolutionDialog key={active.scope} request={active} onDismiss={()=>dismiss(active)}/>}
  </ResolutionContext.Provider>;
}

function ResolutionDialog({request,onDismiss}:{request:Request;onDismiss:()=>void}) {
  const router=useRouter();
  const [target,setTarget]=useState<ReturnType<typeof authorizedContextualTarget>>(null);
  const [phase,setPhase]=useState<"loading"|"unavailable"|"resolved"|"ready">("loading");
  const [attempt,setAttempt]=useState(0);
  const [followup,setFollowup]=useState("");
  // Presentation-only queue state: which of the requested codes to show
  // first, and which ones revalidation has already confirmed as resolved.
  // The host still revalidates against the server before every step.
  const [cursor,setCursor]=useState(0);
  const [resolvedCodes,setResolvedCodes]=useState<readonly string[]>([]);
  const [confirmation,setConfirmation]=useState<{message:string;remaining:number}|null>(null);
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
    // Opening is explicit. Always check live server authority and current snapshot.
    invalidateSetupStateCache(request.school);
    fetchSetupState(request.school,pinnedYear.current).then(result=>{
      if(!current)return;
      if(!result.ok || result.data?.actor_id!==request.actor || !contextualSnapshotIsActive(result.data) ||
        (pinnedYear.current!==null&&result.data?.ano_letivo_id!==pinnedYear.current)) {
        setPhase("unavailable");return;
      }
      pinnedYear.current=result.data?.ano_letivo_id??null;
      const readiness=result.data?.operational_readiness??null;
      const proof=previousReadiness.current?priceResolutionEvidence(previousReadiness.current,readiness):null;
      setEvidence(proof?.cleared??[]);
      lastReadiness.current=readiness;
      const queueCodes=request.codes.slice(cursor);
      const next=authorizedContextualTarget(result.data,queueCodes.length?queueCodes:request.codes);
      const previous=previousTarget.current;
      setFollowup("");
      if(next && previous && next.code===previous.code && next.kind==="prices" && typeof next.expectedCount==="number" && typeof previous.expectedCount==="number" && next.expectedCount<previous.expectedCount) {
        const scope=pendingClassScope((next.snapshot?.prices ?? []).filter(t=>t.reason===(next.code==="FINANCE_ZERO_PRICE_REVIEW"?"gratuidade":"preco")),next.expectedCount);
        const remaining=next.code==="FINANCE_ZERO_PRICE_REVIEW"?"confirmar a gratuitidade":"completar os preços";
        setFollowup(scope?`Já avancei consigo. Ainda falta ${remaining} para: ${scope}.`:`Já avancei consigo. Ainda falta ${remaining} neste ano lectivo.`);
      }
      // A step only counts as resolved when revalidation no longer returns
      // it. Confirm that here, in place, before showing the next item.
      if(previous && attempt>0 && (!next || next.code!==previous.code) &&
        !contextualFindingPresent(result.data,[previous.code])) {
        setResolvedCodes(old=>old.includes(previous.code)?old:[...old,previous.code]);
        setConfirmation({
          message:"Resolvido. Confirmei a nova configuração.",
          remaining:Math.max(0,request.codes.length-resolvedCodes.length-(resolvedCodes.includes(previous.code)?0:1)),
        });
      }
      setTarget(next);setPhase(next?"ready":contextualFindingPresent(result.data,request.codes)||!priceDiagnosticConfirmed(readiness,request.codes)?"unavailable":"resolved");
    }).catch(()=>{if(current)setPhase("unavailable");});
    return()=>{current=false;};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[request,attempt,cursor]);
  function finish(refresh:boolean) {
    if(!live.current)return;
    onDismiss();
    if(refresh){invalidateSetupStateCache(request.school);router.refresh();}
  }
  function recheck() {
    if(!live.current)return;
    previousTarget.current=target;
    previousReadiness.current=target?.kind==="prices"?lastReadiness.current:null;
    setRechecked(true);
    setWarning(false);setAttempt(n=>n+1);
  }
  function moveInQueue(nextCursor:number) {
    if(guard.current?.()){setWarning(true);return;}
    previousTarget.current=null;
    previousReadiness.current=null;
    setConfirmation(null);
    setWarning(false);
    setCursor(Math.min(Math.max(0,nextCursor),request.codes.length-1));
    setAttempt(n=>n+1);
  }
  function close() {
    if(guard.current?.()){setWarning(true);return;}
    finish(attempt>0||phase==="ready"||phase==="resolved");
  }
  const queuePosition=target?Math.max(1,request.codes.indexOf(target.code)+1):cursor+1;
  const queue={position:queuePosition,total:request.codes.length,resolved:resolvedCodes.length};
  return <ModalShell open title={target?.title??"Resolver pendência"} description={target?.detail} size={target?.policy.presentation==="workspace"?"workspace":target?.policy.kind==="banking"||target?.policy.presentation==="popover"||target?.policy.presentation==="inline"?"default":"wide"} mobileFullscreen onClose={close}
    onRestoreFocus={()=>{if(request.trigger?.isConnected)request.trigger.focus({preventScroll:true});}}
    footer={warning?<p role="status" className="text-sm text-muted-foreground">Guarde ou cancele a edição antes de fechar.</p>:undefined}>
    <div className="space-y-4" onKeyDown={event=>{
      if(!event.altKey||event.defaultPrevented)return;
      const editable=(event.target as HTMLElement|null)?.closest?.("input,textarea,select,[contenteditable=true]");
      if(editable)return;
      if(event.key==="ArrowRight"&&cursor<request.codes.length-1){event.preventDefault();moveInQueue(cursor+1);}
      if(event.key==="ArrowLeft"&&cursor>0){event.preventDefault();moveInQueue(cursor-1);}
    }}>
    {phase==="ready"&&target&&!confirmation&&<AssistQueueHeader queue={queue}
      onPrevious={cursor>0?()=>moveInQueue(cursor-1):undefined}
      onNext={cursor<request.codes.length-1?()=>moveInQueue(cursor+1):undefined}
      onDefer={cursor<request.codes.length-1?()=>moveInQueue(cursor+1):undefined}/>}
    {phase==="loading"?<AssistLoading message="A verificar como está a configuração…"/>
    :phase==="unavailable"?<AssistErrorState message="Não consegui confirmar o estado agora. A sua configuração não foi alterada." onRetry={()=>setAttempt(n=>n+1)}/>
    :confirmation?<AssistConfirmation message={confirmation.message} evidence={evidence} remaining={confirmation.remaining}
        primaryLabel={phase==="resolved"?"Continuar":"Ver a próxima"}
        onPrimary={()=>{if(phase==="resolved")finish(true);else setConfirmation(null);}}
        secondaryLabel={phase==="ready"?"Terminar por agora":undefined}
        onSecondary={phase==="ready"?()=>finish(true):undefined}/>
    :phase==="resolved"?<AssistConfirmation evidence={evidence}
        message={rechecked?"Já não encontro esta pendência. Pode continuar.":"Esta pendência já não consta da configuração actual."}
        primaryLabel="Continuar" onPrimary={()=>finish(true)}/>
    :target?<div className="space-y-4">{followup&&<p role="status" aria-live="polite" className="text-sm text-foreground">{followup}</p>}<Resolver key={target.code+":"+attempt} {...target} closeGuardRef={guard} onSaved={recheck} onComplete={recheck}/></div>:null}
    </div>
  </ModalShell>;
}
