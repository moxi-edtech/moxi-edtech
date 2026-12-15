"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ModalShell } from "@/components/ui/ModalShell";
import { fetchSetupState, invalidateSetupStateCache, subscribeSetupStateAuthEpoch, getSetupStateAuthEpoch } from "@/lib/setupStateClient";
import { authorizedContextualTarget } from "@/lib/setupContextualResolution";

const Resolver = dynamic(() => import("./ContextualResolution").then(m => m.ContextualResolution), { ssr:false, loading:()=> <p role="status" className="text-sm text-muted-foreground">A carregar configuração…</p> });
type Access = { available: boolean; open: (codes: readonly string[]) => boolean };
const ResolutionContext = createContext<Access | null>(null);
export const useOperationalResolution = () => useContext(ResolutionContext);

/** No eager reads, no second registry, no write authorization from presentation state. */
export function OperationalResolutionHost({ children, school, actor, sessionId, enabled, blocked, pathname }: {
  children: ReactNode; school: string | null; actor: string | null; sessionId: string | null; enabled: boolean; blocked: boolean; pathname: string;
}) {
  const epoch = useSyncExternalStore(subscribeSetupStateAuthEpoch,getSetupStateAuthEpoch,()=>0);
  const scope = enabled && school && actor ? JSON.stringify([actor,school,sessionId,epoch,pathname]) : null;
  return <ResolutionScope key={scope ?? "disabled"} school={scope ? school : null} actor={actor} sessionId={sessionId} blocked={blocked}>{children}</ResolutionScope>;
}
function ResolutionScope({ children, school, actor, sessionId, blocked }: {
  children: ReactNode; school: string | null; actor: string | null; sessionId: string | null; blocked: boolean;
}) {
  const router = useRouter();
  const [request,setRequest] = useState<readonly string[] | null>(null);
  const [target,setTarget] = useState<ReturnType<typeof authorizedContextualTarget>>(null);
  const [phase,setPhase] = useState<"loading"|"unavailable"|"resolved"|"ready">("loading");
  const [attempt,setAttempt] = useState(0);
  const [warning,setWarning] = useState(false);
  const guard = useRef<(()=>boolean)|null>(null);
  const trigger = useRef<HTMLElement|null>(null);
  const opening = useRef(false);
  function open(codes: readonly string[]) {
    if (!school || !actor || blocked || opening.current || !codes.length ||
        document.querySelector('[role="dialog"][data-state="open"], [data-balcao-workspace-modal]')) return false;
    opening.current = true;
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setWarning(false);setTarget(null);setPhase("loading");setRequest([...codes]);
    return true;
  }
  useEffect(()=>{
    if (!request || !school || !actor) return;
    let live=true;
    setPhase("loading");setTarget(null);
    // A user-initiated resolution always checks live authority and the latest snapshot.
    invalidateSetupStateCache(school);
    fetchSetupState(school,sessionId).then(result=>{
      if(!live)return;
      if(!result.ok || !result.data || result.data.actor_id!==actor || result.data.ano_letivo_ativo!==true ||
        (sessionId!==null&&result.data.ano_letivo_id!==sessionId) || result.data.operational_readiness?.ok!==true) {
        setPhase("unavailable");return;
      }
      const next=authorizedContextualTarget(result.data,request);
      setTarget(next);setPhase(next?"ready":"resolved");
    }).catch(()=>{if(live)setPhase("unavailable");});
    return()=>{live=false;};
  },[request,school,actor,sessionId,attempt]);
  function finish(refresh: boolean) {
    setRequest(null);setTarget(null);setWarning(false);opening.current=false;
    if(refresh&&school){invalidateSetupStateCache(school);router.refresh();}
  }
  function close() {
    if(guard.current?.()){setWarning(true);return;}
    finish(phase==="ready"||phase==="resolved");
  }
  return <ResolutionContext.Provider value={{available:!!school&&!!actor,open}}>
    {children}
    {request&&<ModalShell open title={target?.title??"Resolver pendência"} description="Estado confirmado para o ano lectivo seleccionado." size="wide" mobileFullscreen onClose={close}
      onRestoreFocus={()=>{if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});}}
      footer={warning?<p role="status" className="text-sm text-muted-foreground">Guarde ou cancele a edição antes de fechar.</p>:undefined}>
      {phase==="loading"?<p role="status" className="text-sm text-muted-foreground">A verificar a pendência…</p>
      :phase==="unavailable"?<div className="space-y-3"><p role="alert" className="text-sm">Não foi possível confirmar a pendência neste contexto.</p><button type="button" className="rounded-xl border border-border px-4 py-2 text-sm font-medium" onClick={()=>setAttempt(n=>n+1)}>Tentar novamente</button></div>
      :phase==="resolved"?<p role="status" className="text-sm">Esta pendência já não consta do diagnóstico disponível. Actualize o painel para confirmar o estado.</p>
      :target?<Resolver key={target.code} {...target} closeGuardRef={guard} onSaved={()=>finish(true)} onComplete={()=>finish(true)}/>:null}
    </ModalShell>}
  </ResolutionContext.Provider>;
}
