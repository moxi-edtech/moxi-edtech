"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AmbientOperationalAssist } from "./AmbientOperationalAssist";
import { ModalShell } from "@/components/ui/ModalShell";
import { fetchSetupState, invalidateSetupStateCache, subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { authorizedContextualTarget, contextualSnapshotIsActive, contextualResolution, contextualFindingPresent } from "@/lib/setupContextualResolution";

const Resolver = dynamic(() => import("./ContextualResolution").then(m => m.ContextualResolution), { ssr:false, loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar configuração…</p> });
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
  const [warning,setWarning]=useState(false);
  const guard=useRef<(()=>boolean)|null>(null);
  const live=useRef(true);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useEffect(()=>{
    let current=true;
    setPhase("loading");setTarget(null);
    // Opening is explicit. Always check live server authority and current snapshot.
    invalidateSetupStateCache(request.school);
    fetchSetupState(request.school,request.sessionId).then(result=>{
      if(!current)return;
      if(!result.ok || result.data?.actor_id!==request.actor || !contextualSnapshotIsActive(result.data) ||
        (request.sessionId!==null&&result.data?.ano_letivo_id!==request.sessionId)) {
        setPhase("unavailable");return;
      }
      const next=authorizedContextualTarget(result.data,request.codes);
      setTarget(next);setPhase(next?"ready":contextualFindingPresent(result.data,request.codes)?"unavailable":"resolved");
    }).catch(()=>{if(current)setPhase("unavailable");});
    return()=>{current=false;};
  },[request,attempt]);
  function finish(refresh:boolean) {
    if(!live.current)return;
    onDismiss();
    if(refresh){invalidateSetupStateCache(request.school);router.refresh();}
  }
  function close() {
    if(guard.current?.()){setWarning(true);return;}
    finish(phase==="ready"||phase==="resolved");
  }
  return <ModalShell open title={target?.title??"Resolver pendência"} description="Configuração do ano lectivo seleccionado." size={target?.policy.presentation==="workspace"?"workspace":target?.policy.kind==="banking"?"default":"wide"} mobileFullscreen onClose={close}
    onRestoreFocus={()=>{if(request.trigger?.isConnected)request.trigger.focus({preventScroll:true});}}
    footer={warning?<p role="status" className="text-sm text-muted-foreground">Guarde ou cancele a edição antes de fechar.</p>:undefined}>
    {phase==="loading"?<p role="status" className="text-sm text-muted-foreground">A verificar a pendência…</p>
    :phase==="unavailable"?<div className="space-y-3"><p role="alert" className="text-sm">Não foi possível confirmar a pendência neste contexto.</p><button type="button" className="rounded-xl border border-border px-4 py-2 text-sm font-medium" onClick={()=>setAttempt(n=>n+1)}>Tentar novamente</button></div>
    :phase==="resolved"?<p role="status" className="text-sm">Esta pendência já não consta do diagnóstico disponível. Actualize o painel para confirmar o estado.</p>
    :target?<Resolver key={target.code} {...target} closeGuardRef={guard} onSaved={()=>finish(true)} onComplete={()=>finish(true)}/>:null}
  </ModalShell>;
}
