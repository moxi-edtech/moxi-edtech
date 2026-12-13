"use client";

import { academicDecisionQuery } from "@/lib/portal-actions/academic";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronLeft, Eye, RefreshCw, RotateCcw } from "lucide-react";

const CONTENT_FIELDS = [
  ["subtema","Subtema"],["objetivos","Objectivos"],["competencias","Competências"],
  ["conteudos","Conteúdos"],["metodologia","Metodologia"],["recursos","Recursos"],
  ["atividades","Actividades"],["avaliacao","Avaliação"],["tarefa_casa","Tarefa de casa"],
  ["anotacoes_alunos_avaliados","Anotações sobre alunos avaliados"],["observacoes","Observações"],
] as const;
type ReviewPlan = {
  id:string;data:string;status:string;tema:string;returned_reason:string|null;updated_at:string;
  professor_nome:string|null;turma_nome:string|null;disciplina_nome:string|null;turno:string|null;
  submitted_at:string|null;approved_at:string|null;created_at:string|null;can_review:boolean;arquivo_url?:string|null;
} & Partial<Record<typeof CONTENT_FIELDS[number][0],string|null>>;
const statusLabels:Record<string,string>={enviado:"Por rever",devolvido:"Devolvido",aprovado:"Aprovado",arquivado:"Arquivado"};
const formatDate=(value:string|null)=>value?new Date(value.length===10?value+"T12:00:00Z":value).toLocaleString("pt-PT",{timeZone:"Africa/Luanda",day:"2-digit",month:"2-digit",year:"numeric",...(value.length===10?{}:{hour:"2-digit",minute:"2-digit"})}):"—";
const safeLink=(value:string|null|undefined)=>{try{const url=new URL(value??"");return ["http:","https:"].includes(url.protocol)?url.href:null;}catch{return null;}};
const buttonClass="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50";
type Props={escolaId?:string;userId?:string;pendingOnly?:boolean;requestId?:string};

export default function PlanosAulaReviewPanel(props:Props={}) {
  return <ScopedReview key={JSON.stringify([props.escolaId,props.userId,props.pendingOnly,props.requestId])} {...props}/>;
}
function ScopedReview({escolaId,userId,pendingOnly=false,requestId}:Props) {
  const scopeQuery=academicDecisionQuery(escolaId,userId,pendingOnly).toString();
  const [items,setItems]=useState<ReviewPlan[]>([]);
  const [total,setTotal]=useState(0);
  const [page,setPage]=useState(1);
  const [next,setNext]=useState(false);
  const [status,setStatus]=useState("enviado");
  const [detail,setDetail]=useState<ReviewPlan|null>(null);
  const [selected,setSelected]=useState<string|null>(requestId??null);
  const [message,setMessage]=useState<string|null>(null);
  const [loadError,setLoadError]=useState<string|null>(null);
  const [detailError,setDetailError]=useState<string|null>(null);
  const [loading,setLoading]=useState(true);
  const [detailLoading,setDetailLoading]=useState(false);
  const [acting,setActing]=useState(false);
  const [returning,setReturning]=useState(false);
  const [reason,setReason]=useState("");
  const [retry,setRetry]=useState(0);
  const writeLock=useRef(false);
  const listRequest=useRef<AbortController|null>(null);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const load=useCallback(async()=>{
    listRequest.current?.abort();
    const controller=new AbortController();listRequest.current=controller;
    const timeout=window.setTimeout(()=>controller.abort(),15000);
    setLoading(true);setLoadError(null);
    try{
      const params=new URLSearchParams(scopeQuery);params.set("page",String(page));params.set("status",status);
      const response=await fetch("/api/secretaria/planos-aula?"+params,{cache:"no-store",signal:controller.signal});
      const payload=await response.json();
      if(!response.ok||!payload.ok||!Array.isArray(payload.items)||!Number.isSafeInteger(payload.total))throw new Error(payload.error??"Planos indisponíveis.");
      if(listRequest.current!==controller||controller.signal.aborted)return;
      if(page>1&&!payload.items.length){setPage(p=>Math.max(1,p-1));return;}
      setItems(payload.items);setTotal(payload.total);setNext(payload.page?.nextOffset!=null);
    }catch(cause){if(listRequest.current===controller){setItems([]);setLoadError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Consulta indisponível.");}}
    finally{window.clearTimeout(timeout);if(listRequest.current===controller){listRequest.current=null;setLoading(false);}}
  },[scopeQuery,page,status]);
  useEffect(()=>{
    if(selected)return;
    void load();
    const timer=window.setInterval(()=>{if(document.visibilityState==="visible"&&!writeLock.current&&!listRequest.current)void load();},120000);
    return()=>{window.clearInterval(timer);const old=listRequest.current;listRequest.current=null;old?.abort();};
  },[load,selected]);
  useEffect(()=>{
    if(!selected)return;
    const controller=new AbortController();let active=true;
    const timeout=window.setTimeout(()=>controller.abort(),15000);
    setDetail(null);setDetailError(null);setDetailLoading(true);
    const params=new URLSearchParams(scopeQuery);params.set("requestId",selected);params.set("detail","1");
    void(async()=>{
      try{
        const response=await fetch("/api/secretaria/planos-aula?"+params,{cache:"no-store",signal:controller.signal});
        const payload=await response.json();
        if(!response.ok||!payload.ok||payload.items?.length!==1||payload.items[0].id!==selected)throw new Error(payload.error??"Plano indisponível.");
        if(active&&!controller.signal.aborted)setDetail(payload.items[0]);
      }catch(cause){if(active)setDetailError(controller.signal.aborted?"A consulta excedeu o tempo limite.":cause instanceof Error?cause.message:"Plano indisponível.");}
      finally{window.clearTimeout(timeout);if(active)setDetailLoading(false);}
    })();
    return()=>{active=false;controller.abort();window.clearTimeout(timeout);};
  },[scopeQuery,selected,retry]);
  const open=(id:string)=>{setMessage(null);setReturning(false);setReason("");setDetail(null);setSelected(id);};
  const back=()=>{if(writeLock.current)return;setSelected(null);setDetail(null);setReturning(false);setReason("");setDetailError(null);};
  const review=async(decision:"aprovado"|"devolvido")=>{
    if(!detail||!detail.can_review||detail.status!=="enviado"||writeLock.current)return;
    const reviewReason=decision==="devolvido"?reason.trim():null;
    if(decision==="devolvido"&&!reviewReason){setMessage("Informe o motivo da devolução.");return;}
    writeLock.current=true;setActing(true);setMessage(null);
    try{
      const params=new URLSearchParams(scopeQuery);params.set("id",detail.id);
      const response=await fetch("/api/secretaria/planos-aula?"+params,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:decision,returned_reason:reviewReason,expected_updated_at:detail.updated_at})});
      const payload=await response.json().catch(()=>null);
      if(!mounted.current)return;
      if(!response.ok||!payload?.ok){
        setMessage(payload?.error??"Não foi possível confirmar a decisão.");
        if(response.status===409){setDetail(null);setReturning(false);setRetry(v=>v+1);}
        return;
      }
      setMessage(decision==="aprovado"?"Plano aprovado.":"Plano devolvido para ajustes.");
      setDetail(prev=>prev?{...prev,...payload.item,can_review:false}:prev);
      setReturning(false);setReason("");
      window.dispatchEvent(new Event("klasse:plano-aula-atualizado"));
    }catch{if(mounted.current){setMessage("Não foi possível confirmar a decisão. Consulte novamente o plano.");setDetail(null);setRetry(v=>v+1);}}
    finally{writeLock.current=false;if(mounted.current)setActing(false);}
  };
  if(selected){
    const attachment=safeLink(detail?.arquivo_url);
    return <section className="min-w-0 space-y-4">
      {!requestId&&<button type="button" disabled={acting} className={buttonClass} onClick={back}><ChevronLeft size={16}/>Voltar aos planos</button>}
      {message&&<p role="status" className="rounded-xl bg-muted p-3 text-sm">{message}</p>}
      {detailLoading?<p role="status" className="text-sm text-muted-foreground">A carregar plano completo…</p>:detailError?<div role="alert" className="rounded-xl border border-border p-3 text-sm">{detailError}<button type="button" className="ml-3 font-medium text-klasse-green" onClick={()=>setRetry(v=>v+1)}>Consultar novamente</button></div>:detail&&<>
        <header className="rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="text-lg font-semibold text-klasse-green">{detail.tema}</h3><span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">{statusLabels[detail.status]??detail.status}</span></div>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {([["Professor",detail.professor_nome],["Turma",detail.turma_nome],["Disciplina",detail.disciplina_nome],["Turno",detail.turno],["Data da aula",formatDate(detail.data)],["Última alteração",formatDate(detail.updated_at)]] as const).map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value??"Indisponível"}</dd></div>)}
          </dl>
        </header>
        <section className="grid gap-3 sm:grid-cols-2" aria-label="Conteúdo do plano">
          {CONTENT_FIELDS.map(([field,label])=><div key={field} className="min-w-0 rounded-xl border border-border p-3"><h4 className="text-sm font-semibold">{label}</h4><p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{detail[field]?.trim()||"Não preenchido"}</p></div>)}
          <div className="rounded-xl border border-border p-3"><h4 className="text-sm font-semibold">Material / anexo</h4>{attachment?<a href={attachment} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all text-sm font-medium text-klasse-green underline">Abrir material associado</a>:<p className="mt-1 text-sm text-muted-foreground">{detail.arquivo_url?"Link indisponível":"Não associado"}</p>}</div>
        </section>
        <section className="rounded-xl border border-border p-3 text-sm" aria-label="Estado do plano"><h4 className="font-semibold">Registo da versão actual</h4><p className="mt-2 text-muted-foreground">Criado: {formatDate(detail.created_at)} · Enviado: {formatDate(detail.submitted_at)}{detail.approved_at&&" · Aprovado: "+formatDate(detail.approved_at)}</p>{detail.returned_reason&&<p className="mt-2 whitespace-pre-wrap break-words text-amber-700">Motivo da devolução: {detail.returned_reason}</p>}</section>
        {detail.can_review&&detail.status==="enviado"?<section className="space-y-3 border-t border-border pt-3">
          {returning?<><label className="block text-sm font-medium">Motivo da devolução<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={2000} rows={4} className="mt-1 block w-full rounded-xl border border-border bg-card p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" disabled={acting}/></label><div className="flex flex-wrap gap-2"><button className={buttonClass} type="button" disabled={acting||!reason.trim()} onClick={()=>void review("devolvido")}>Confirmar devolução</button><button className={buttonClass} type="button" disabled={acting} onClick={()=>setReturning(false)}>Cancelar</button></div></>:<div className="flex flex-wrap justify-end gap-2"><button className={buttonClass} type="button" disabled={acting} onClick={()=>setReturning(true)}><RotateCcw size={16}/>Devolver para ajustes</button><button className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-[#020617] disabled:opacity-50" type="button" disabled={acting} onClick={()=>void review("aprovado")}><CheckCircle2 size={16}/>{acting?"A guardar…":"Aprovar plano"}</button></div>}
        </section>:detail.status==="enviado"?<p className="text-sm text-muted-foreground">Decisão indisponível para este plano ou contexto.</p>:null}
      </>}
    </section>;
  }
  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="text-sm">Estado <select value={status} disabled={pendingOnly} onChange={e=>{setPage(1);setStatus(e.target.value);}} className="ml-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">{Object.entries(statusLabels).filter(([id])=>!pendingOnly||id==="enviado").map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <button type="button" className={buttonClass} disabled={loading} onClick={()=>void load()}><RefreshCw size={16}/>Actualizar</button>
    </div>
    {message&&<p role="status" className="text-sm">{message}</p>}
    {loading?<p role="status" className="py-4 text-sm text-muted-foreground">A carregar planos…</p>:loadError?<p role="alert" className="text-sm text-rose-700">{loadError}</p>:items.length===0?<p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum plano neste estado.</p>:<div className="space-y-2">{items.map(plan=><div key={plan.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3"><div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold">{plan.tema}</p><p className="text-xs text-muted-foreground">{[plan.professor_nome,plan.turma_nome,plan.disciplina_nome,plan.turno].filter(Boolean).join(" · ")||"Contexto por reconciliar"}</p><p className="text-xs text-muted-foreground">{formatDate(plan.data)} · {statusLabels[plan.status]??plan.status}</p></div><button type="button" className={buttonClass} onClick={()=>open(plan.id)}><Eye size={16}/>Abrir plano</button></div>)}</div>}
    {!loading&&!loadError&&<footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{total} planos · Página {page}</span><div className="flex gap-2"><button type="button" className={buttonClass} disabled={page===1} onClick={()=>setPage(p=>p-1)}>Anterior</button><button type="button" className={buttonClass} disabled={!next} onClick={()=>setPage(p=>p+1)}>Seguinte</button></div></footer>}
  </section>;
}
