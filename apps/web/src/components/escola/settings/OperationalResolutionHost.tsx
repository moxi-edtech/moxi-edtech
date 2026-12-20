"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AmbientOperationalAssist } from "./AmbientOperationalAssist";
import { AssistConfirmation, AssistErrorState, AssistEvidence, AssistImpactPreview, AssistLoading, AssistQueueHeader } from "@/components/assist/AssistExperience";
import { ModalShell } from "@/components/ui/ModalShell";
import { fetchSetupState, invalidateSetupStateCache, subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { pendingClassScope, type OperationalReadiness } from "@/lib/setupStateContract";
import { priceDiagnosticConfirmed, priceResolutionEvidence } from "@/lib/financeiro/pending-price-resolution";
import { assistResolutionFacts, assistResolutionProof } from "@/lib/assist-resolution-evidence";
import { writeAssistDeferral, clearAssistDeferral, readAssistDeferral } from "@/lib/assist-deferral-storage";
import { nextAssistDeferral } from "@/lib/assistant/operational-assist-session";
import { createAssistSessionMetrics, type AssistSessionMetrics, type AssistSource } from "@/lib/assistant/operational-assist-session";
import { authorizedContextualTarget, contextualSnapshotIsActive, contextualResolution, contextualResolutionPolicy, contextualFindingPresent, assistAssignmentTarget, ASSIST_ASSIGNMENT_LABELS } from "@/lib/setupContextualResolution";
import { parseAssistDeepLink, stripAssistDeepLink } from "@/lib/notificacoes/assistNotificationLink";

const Resolver = dynamic(() => import("./ContextualResolution").then(m => m.ContextualResolution), { ssr:false, loading:()=> <AssistLoading message="A preparar…" /> });
type Access = { available: boolean; deferralScope: { actor: string; school: string; sessionId: string | null } | null; canInlineForYear: (yearId: string | null | undefined) => boolean; open: (codes: readonly string[], options?: {queue?:boolean; source?:AssistSource}) => boolean; getSessionMetrics: AssistSessionMetrics["snapshot"] };
type Request = { scope: string; school: string; actor: string; sessionId: string | null; codes: readonly string[]; queue:boolean; source:AssistSource; trigger: HTMLElement | null };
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
  function open(codes: readonly string[], options?:{queue?:boolean; source?:AssistSource}) {
    if (!scope || !school || !actor || blocked || opening.current?.scope===scope ||
        !codes.length || codes.some(code=>!contextualResolution(code)) ||
        (new URLSearchParams(window.location.search).get("ano_letivo_id")||null)!==sessionId ||
        document.querySelector('[role="dialog"][data-state="open"], [data-balcao-workspace-modal]')) return false;
    const next:Request={scope,school,actor,sessionId,codes:[...new Set(codes)],queue:options?.queue===true,source:options?.source??"host",trigger:document.activeElement instanceof HTMLElement?document.activeElement:null};
    // "opened" is recorded by the dialog once per finding actually
    // presented (queue items only when reached), with real dimensions.
    opening.current=next;setRequest(next);return true;
  }
  function dismiss(which:Request) {
    if(opening.current===which)opening.current=null;
    setRequest(old=>old===which?null:old);
  }
  // Notification deep-link (?assist=<code>): the code is only a request.
  // The dialog revalidates it against the authorized snapshot for this
  // actor/school/year; the parameter is stripped either way, preserving
  // year/polo/filters, and closing returns focus to the notification bell.
  const deepLinkHandled = useRef<string|null>(null);
  useEffect(()=>{
    if(!scope || blocked) return;
    const link = parseAssistDeepLink(window.location.search);
    if(!link) return;
    const key = scope + ":" + link.code;
    if(deepLinkHandled.current === key) return;
    const strip = () => window.history.replaceState(null, "", window.location.pathname + stripAssistDeepLink(window.location.search) + window.location.hash);
    const attempt = () => {
      // Never pull focus to the bell while another dialog owns it, and
      // only claim the link once the host actually accepted it: a failed
      // attempt keeps ?assist= so a later scope change can retry instead
      // of silently dropping the notification click.
      if(document.querySelector('[role="dialog"][data-state="open"], [data-balcao-workspace-modal]')) return false;
      document.querySelector<HTMLElement>("[data-assist-notification-trigger]")?.focus({preventScroll:true});
      return open([link.code], {source:"alerta"});
    };
    if(attempt()){ deepLinkHandled.current = key; strip(); return; }
    // The notification sheet may still be closing (Radix exit animation
    // outlives one frame): retry briefly, then leave the parameter in
    // place for the next scope/blocked change rather than losing it.
    let frames = 0;
    let frame = 0;
    const retry = () => {
      if(deepLinkHandled.current === key) return;
      if(attempt()){ deepLinkHandled.current = key; strip(); return; }
      if(++frames < 90) frame = requestAnimationFrame(retry);
    };
    frame = requestAnimationFrame(retry);
    return ()=>cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[scope,blocked]);
  const canInlineForYear = (yearId: string | null | undefined) => scope!==null && !!yearId && (sessionId===null || sessionId.toLowerCase()===yearId.toLowerCase());
  return <ResolutionContext.Provider value={{available:scope!==null,deferralScope:scope!==null&&actor&&school?{actor,school,sessionId}:null,canInlineForYear,open,getSessionMetrics:metrics.snapshot}}>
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
  const [confirmedCodes,setConfirmedCodes]=useState<string[]>([]);
  const [startedAt]=useState(()=>Date.now());
  const itemStarted=useRef(startedAt);
  const measuredAttempt=useRef("");
  const measuredOnce=useRef(new Set<string>());
  const actedOnItem=useRef(false);
  const deferredHere=useRef(new Set<string>());
  const [followup,setFollowup]=useState("");
  const previousTarget=useRef<ReturnType<typeof authorizedContextualTarget>>(null);
  const [lastReadiness,setLastReadiness]=useState<OperationalReadiness|null>(null);
  const previousReadiness=useRef<OperationalReadiness|null>(null);
  const pinnedYear=useRef<string|null>(request.sessionId);
  // Deferral storage is read back by the ambient layer under the canonical
  // school/year from the authorized snapshot; write/clear under the same
  // scope (the route param may be a slug and the year may be unselected).
  const canonicalSchool=useRef<string>(request.school);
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
    const source:AssistSource=request.queue?"queue":request.source;
    // Presentation/kind come from the authorized target when there is one,
    // otherwise from the same policy the target would have used — never a
    // modal default for a workspace finding (or vice versa).
    const dims=(target:ReturnType<typeof authorizedContextualTarget>)=>{
      const policy=target?.policy??contextualResolutionPolicy(codes[0]);
      return {presentation:policy?.presentation,kind:target?.kind??policy?.kind,source};
    };
    const measureOnce=(event:"opened"|"false_alert"|"recurred"|"recurred_after_deferral",target:ReturnType<typeof authorizedContextualTarget>)=>{
      const key=queueIndex+":"+event;
      if(measuredOnce.current.has(key))return;
      measuredOnce.current.add(key);metrics.record(event,undefined,dims(target));
    };
    measureOnce("opened",null);
    const measure=(event:"verified"|"still_pending"|"unavailable")=>{
      const key=queueIndex+":"+attempt+":"+event;
      if(measuredAttempt.current===key)return;
      measuredAttempt.current=key;metrics.record(event,event==="verified"?Date.now()-itemStarted.current:undefined,dims(previousTarget.current));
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
      if(result.data?.escola_id)canonicalSchool.current=result.data.escola_id;
      const readiness=result.data?.operational_readiness??null;
      const proofKind=previousTarget.current?.kind;
      const proof=previousReadiness.current&&proofKind
        ? (proofKind==="prices"
          ? (()=>{const p=priceResolutionEvidence(previousReadiness.current,readiness);return p?{cleared:p.cleared,remaining:p.remaining,before:null,after:null}:null;})()
          : assistResolutionProof(proofKind,codes[0],previousReadiness.current,readiness))
        : null;
      setEvidence(proof?.cleared??[]);
      setLastReadiness(readiness);
      const next=authorizedContextualTarget(result.data,codes);
      const previous=previousTarget.current;
      setFollowup("");
      if(next && previous && next.code===previous.code && next.kind!=="prices" && proof && proof.before!==null && proof.after!==null && proof.after<proof.before) {
        setFollowup(`A configuração avançou: de ${proof.before} para ${proof.after} por concluir.`);
      }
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
      else if(phaseNext==="resolved"&&previousTarget.current){measure("verified");clearAssistDeferral(request.actor,canonicalSchool.current,pinnedYear.current,codes[0]);history.add(historyKey);if(history.size>48)history.delete(history.values().next().value!);}
      else if(phaseNext==="resolved"&&!actedOnItem.current&&!history.has(historyKey)&&!(request.queue&&confirmedCodes.length>0)){
        // Revalidation confirms the finding is gone and the user did not
        // resolve it in this session (queue: an earlier item may have
        // cleared it, so that case stays unattributed): a false alert,
        // not a verified.
        measureOnce("false_alert",null);
        clearAssistDeferral(request.actor,canonicalSchool.current,pinnedYear.current,codes[0]);
      }
      if(phaseNext==="ready"&&history.delete(historyKey))measureOnce("recurred",next);
      else if(phaseNext==="ready"&&!deferredHere.current.has(codes[0])&&readAssistDeferral(request.actor,canonicalSchool.current,pinnedYear.current,codes[0])){
        // A previously deferred finding is present again and was opened.
        // (Expiry-return while only shown is the ambient layer's to record:
        // the expired deferral entry no longer exists for the host to see.)
        measureOnce("recurred_after_deferral",next);
      }
      if(request.queue && phaseNext==="resolved")setConfirmedCodes(old=>old.includes(codes[0])?old:[...old,codes[0]]);
      if(request.queue && phaseNext==="ready")setConfirmedCodes(old=>old.filter(code=>code!==codes[0]));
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
    if(saved){actedOnItem.current=true;previousTarget.current=target;previousReadiness.current=lastReadiness;setRechecked(true);}
    else {previousTarget.current=null;previousReadiness.current=null;setRechecked(false);}
    setWarning(false);setAttempt(n=>n+1);
  }
  function moveItem(index:number,skip=false) {
    if(guard.current?.()){setWarning(true);return;}
    if(skip){
      const dimensions={presentation:target?.policy.presentation,kind:target?.kind,source:"queue" as const};
      metrics.record("skipped",undefined,dimensions);
      metrics.record("deferred",undefined,dimensions);
      const code=request.codes[queueIndex];
      const prior=readAssistDeferral(request.actor,canonicalSchool.current,pinnedYear.current,code);
      const next=nextAssistDeferral(prior?.count??0,Date.now());
      writeAssistDeferral(request.actor,canonicalSchool.current,pinnedYear.current,code,next);
      deferredHere.current.add(code);
      // Second deferral without a verified in between crosses into
      // abandonment; recorded once, at the crossing (not again at 3).
      if(next.count===2)metrics.record("repeated_deferral",undefined,dimensions);
    }
    if(!request.queue||index>=request.codes.length){finish(true);return;}
    if(index<0||index===queueIndex)return;
    previousTarget.current=null;previousReadiness.current=null;actedOnItem.current=false;setRechecked(false);setEvidence([]);setFollowup("");setWarning(false);
    itemStarted.current=Date.now();setPhase("loading");setTarget(null);setQueueIndex(index);
  }
  function nextItem(skip=false){moveItem(queueIndex+1,skip);}
  function close() {
    if(guard.current?.()){setWarning(true);return;}
    if(phase==="ready")metrics.record("abandoned",undefined,{presentation:target?.policy.presentation,kind:target?.kind,source:request.queue?"queue":request.source});
    finish(attempt>0||phase==="ready"||phase==="resolved"||queueIndex>0);
  }
  return <ModalShell open title={target?.policy.actionLabel??"Configuração"} size={target?.policy.presentation==="workspace"?"workspace":target?.policy.kind==="banking"?"default":"wide"} mobileFullscreen onClose={close}
    onRestoreFocus={()=>{if(request.trigger?.isConnected)request.trigger.focus({preventScroll:true});}}
    footer={warning?<p role="status" className="text-sm text-muted-foreground">Guarde ou cancele a edição antes de fechar.</p>:undefined}>
    <div className="space-y-4" onKeyDown={event=>{
      if(!request.queue||phase==="loading"||!event.altKey||event.defaultPrevented)return;
      if((event.target as HTMLElement|null)?.closest?.("input,textarea,select,[contenteditable=true]"))return;
      if(event.key==="ArrowLeft"&&queueIndex>0){event.preventDefault();moveItem(queueIndex-1);}
      if(event.key==="ArrowRight"&&queueIndex+1<request.codes.length){event.preventDefault();nextItem(phase!=="resolved");}
    }}>
      {request.queue&&<AssistQueueHeader queue={{position:queueIndex+1,total:request.codes.length,resolved:confirmedCodes.length}}
        busy={phase==="loading"} nextLabel={phase==="resolved"?"Pendência seguinte":"Adiar esta e ver a seguinte"} onPrevious={queueIndex>0?()=>moveItem(queueIndex-1):undefined}
        onNext={queueIndex+1<request.codes.length?()=>nextItem(phase!=="resolved"):undefined}
        onDefer={phase==="ready"||phase==="unavailable"?()=>nextItem(true):undefined}/>}
      {phase==="loading"?<AssistLoading message="A verificar…"/>
      :phase==="unavailable"?<AssistErrorState message="Não consegui confirmar o estado agora. Pode tentar novamente." onRetry={()=>setAttempt(n=>n+1)}/>
      :phase==="resolved"?<AssistConfirmation evidence={evidence} evidenceIntro="Já não constam das pendências na nova verificação:"
        message={rechecked?"Já não encontro esta pendência. Pode continuar.":"Esta pendência já não consta da configuração actual."}
        primaryLabel={request.queue&&queueIndex+1<request.codes.length?"Próxima":"Continuar"} onPrimary={()=>nextItem()}/>
      :target?<div className="space-y-4">{target.detail?<p className="text-sm text-muted-foreground">{target.detail}</p>:null}
        {target.kind!=="prices"&&<ResolutionFacts kind={target.kind} code={target.code} readiness={lastReadiness}/>}
        <AssignFinding key={target.code+":"+target.snapshot?.session_id} request={request} sessionId={target.snapshot?.session_id??null} code={target.code} metrics={metrics}/>
        {evidence.length>0&&<PriceEvidence labels={evidence}/>}
        {followup&&<p role="status" className="text-sm text-foreground">{followup}</p>}
        <Resolver key={target.code+":"+attempt} {...target} closeGuardRef={guard} onSaved={()=>recheck()} onComplete={()=>recheck()} onRefresh={()=>recheck(false)}/></div>:null}
    </div>
  </ModalShell>;
}


function PriceEvidence({labels}:{labels:string[]}) {
  return <details className="text-sm">
    <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-xl px-1 font-medium text-foreground transition hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none [&::-webkit-details-marker]:hidden">Preçário verificado</summary>
    <p className="mt-2 text-muted-foreground">Estas classes já não constam das pendências de propina ou vencimento na nova verificação.</p>
    <ul className="mt-2 space-y-1">{labels.map((label,index)=><li key={label+":"+index}>{label}</li>)}</ul>
  </details>;
}

function ResolutionFacts({kind,code,readiness}:{kind:Parameters<typeof assistResolutionFacts>[0];code:string;readiness:OperationalReadiness|null}) {
  const facts=assistResolutionFacts(kind,code,readiness);
  if(!facts.evidence.length&&!facts.impact)return null;
  return <div className="space-y-2">
    {facts.impact&&<AssistImpactPreview impact={facts.impact} pendingIntro="Continuam por concluir:"/>}
    <AssistEvidence items={facts.evidence} intro="O que a configuração actual mostra:"/>
  </div>;
}

/** Hand the finding to the responsible role without leaving this place.
 * The server re-derives recipients from the code and revalidates the
 * finding; this button only reports intent. */
function AssignFinding({request,sessionId,code,metrics}:{request:Request;sessionId:string|null;code:string;metrics:AssistSessionMetrics}) {
  const target=assistAssignmentTarget(code);
  const [state,setState]=useState<"idle"|"busy"|"done"|"none"|"error">("idle");
  const busy=useRef(false);
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++;},[]);
  if(!target||!sessionId)return null;
  const label=ASSIST_ASSIGNMENT_LABELS[target];
  async function assign(){
    if(busy.current||state==="done"||!sessionId)return;
    const epoch=getSetupStateAuthEpoch(),token=++generation.current;
    busy.current=true;setState("busy");
    try{
      const response=await fetch(`/api/escola/${encodeURIComponent(request.school)}/admin/setup/assign`,{
        method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({code,ano_letivo_id:sessionId}),
      });
      const payload=await response.json().catch(()=>null) as {ok?:boolean;notified?:number;target?:string}|null;
      if(token!==generation.current||epoch!==getSetupStateAuthEpoch())return;
      if(!response.ok||payload?.ok!==true||payload.target!==target||typeof payload.notified!=="number"||!Number.isSafeInteger(payload.notified)||payload.notified<0)throw new Error("assign_failed");
      if(payload.notified===0){setState("none");return;}
      const policy=contextualResolutionPolicy(code);
      metrics.record("assigned",undefined,{presentation:policy?.presentation,kind:policy?.kind,source:"host"});
      setState("done");
    }catch{if(token===generation.current&&epoch===getSetupStateAuthEpoch())setState("error");}
    finally{busy.current=false;}
  }
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" disabled={state==="busy"||state==="done"} onClick={()=>void assign()}
      className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50 motion-reduce:transition-none">
      {state==="done"?`Passado para ${label}`:`Passar para ${label}`}
    </button>
    {state==="error"&&<p role="alert" className="text-sm text-muted-foreground">Não consegui passar esta pendência agora. Pode tentar novamente.</p>}
    {state==="none"&&<p role="status" className="text-sm text-muted-foreground">Não foram enviados novos avisos. A pendência continua por resolver.</p>}
    {state==="done"&&<p role="status" className="text-sm text-muted-foreground">A equipa de {label} foi avisada; a pendência continua aqui até ser resolvida.</p>}
  </div>;
}
