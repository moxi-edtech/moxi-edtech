"use client";
import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, Check, X } from "lucide-react";
import { failureKind, failureMessage, staleProposalMessage } from "@/lib/academico/experience-presentation";

type Item = { id:string; created_at:string; message:string; status:"pending"|"accepted"|"rejected"; response:string|null; stale:boolean };
type Page = {ok:boolean; items:Item[]; has_more:boolean; published_version_id:string|null; published_at:string|null; can_submit:boolean; can_decide:boolean};
const labels={pending:"Por analisar",accepted:"Aceite para tratamento",rejected:"Recusada"};

export function TimetableProposals({school,year,turma,mode,versionId,publishedAt,onAccepted}:{
  school:string;year:string;turma:string;mode:"director"|"manager";versionId?:string;publishedAt?:string|null;
  onAccepted?:(item:{id:string;message:string})=>void;
}) {
  const [page,setPage]=useState<Page|null>(null);
  const [cursor,setCursor]=useState<{id:string;created_at:string}|null>(null);
  const [revision,setRevision]=useState(0);
  const [message,setMessage]=useState("");
  const [decision,setDecision]=useState<{id:string;value:"accepted"|"rejected"}|null>(null);
  const [responseText,setResponseText]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const pending=useRef<{signature:string;id:string}|null>(null);
  const writeLock=useRef(false);
  const writeAbort=useRef<AbortController|null>(null);
  const base=`/api/professor/turmas/${encodeURIComponent(turma)}/horario/propostas?escola_id=${encodeURIComponent(school)}&ano_letivo_id=${encodeURIComponent(year)}`;
  useEffect(()=>()=>writeAbort.current?.abort(),[]);
  useEffect(()=>{
    const c=new AbortController();
    setLoading(true);setError("");
    const url=cursor?base+"&before="+encodeURIComponent(cursor.created_at)+"&cursor="+encodeURIComponent(cursor.id):base;
    void (async()=>{
      try{
        const res=await fetch(url,{signal:c.signal,cache:"no-store"});
        const data=await res.json();
        if(!res.ok||!data.ok||!Array.isArray(data.items))throw new Error(failureKind(res.status)==="error"?(data.error||"Não foi possível consultar propostas."):failureMessage(res.status,"Não foi possível consultar propostas."));
        if(!c.signal.aborted)setPage(data);
      }catch(e){if(!c.signal.aborted){setPage(null);setError(e instanceof Error?e.message:"Não foi possível consultar propostas.");}}
      finally{if(!c.signal.aborted)setLoading(false);}
    })();
    return ()=>c.abort();
  },[base,cursor,revision]);
  const sameVersion=Boolean(versionId&&publishedAt&&page?.published_version_id===versionId&&page.published_at&&
    new Date(page.published_at).getTime()===new Date(publishedAt).getTime());
  const reload=()=>{setCursor(null);setRevision(r=>r+1);};
  async function mutate(body:object,acceptedItem?:{id:string;message:string}){
    if(writeLock.current)return;
    writeLock.current=true;setBusy(true);setError("");setNotice("");
    const c=new AbortController();writeAbort.current=c;
    try{
      const res=await fetch(base,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:c.signal});
      const data=await res.json();
      if(!res.ok||!data.ok)throw new Error(failureKind(res.status)==="error"?(data.error||"Não foi possível concluir a operação."):failureMessage(res.status,"Não foi possível concluir a operação."));
      if(c.signal.aborted)return;
      pending.current=null;setMessage("");setDecision(null);setResponseText("");
      setNotice(mode==="director"?"Proposta enviada para análise.":"Decisão registada. O horário oficial não foi alterado.");
      if(acceptedItem)onAccepted?.(acceptedItem);
      reload();
    }catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível concluir a operação.");}
    finally{writeLock.current=false;if(!c.signal.aborted)setBusy(false);}
  }
  function submit(){
    if(!sameVersion||!versionId||!publishedAt||message.trim().length<10||writeLock.current)return;
    const signature=JSON.stringify([versionId,publishedAt,message.trim()]);
    if(pending.current?.signature!==signature)pending.current={signature,id:crypto.randomUUID()};
    void mutate({action:"submit",id:pending.current.id,versionId,publishedAt,message:message.trim()});
  }
  return <section className="space-y-3 rounded-xl border border-border bg-card p-3" aria-label="Propostas de horário">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><MessageSquare className="h-4 w-4 text-muted-foreground"/>Propostas de alteração</h3>
    {mode==="director"&&page?.can_submit&&<div className="space-y-2">
      {sameVersion?<><label className="block text-sm font-medium">Alteração pretendida
        <textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={1500} rows={3} disabled={busy} placeholder="Ex.: trocar Matemática de terça-feira às 8h para quinta-feira às 10h. Indique o motivo." className="mt-1 w-full rounded-xl border border-border bg-background p-3 text-base"/></label>
        <button type="button" onClick={submit} disabled={busy||loading||message.trim().length<10} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50"><Send className="h-4 w-4"/>{busy?"A enviar…":"Enviar proposta"}</button></>:
        <p className="text-sm text-muted-foreground">Actualize o horário publicado para enviar uma proposta.</p>}
    </div>}
    {mode==="manager"&&page?.can_decide&&<p className="text-xs text-muted-foreground">Aceite ou recuse a proposta. Ao aceitar, a proposta fica visível no editor para fazer as alterações; publicar não fecha a proposta automaticamente.</p>}
    {notice&&<p role="status" className="text-sm text-primary">{notice}</p>}
    {error&&<div role="alert" className="text-sm text-destructive">{error} <button type="button" onClick={reload} disabled={busy} className="min-h-11 underline">Actualizar</button></div>}
    {loading?<p role="status" className="text-sm text-muted-foreground">A consultar propostas…</p>:page&&<>
      {page.items.length===0?<p className="text-sm text-muted-foreground">{mode==="director"&&!page.can_submit?"Sem propostas registadas. Neste momento não tem permissão para enviar propostas para esta turma.":mode==="manager"&&!page.can_decide?"Sem propostas registadas. Neste momento não tem permissão para decidir propostas desta turma.":"Nenhuma proposta registada."}</p>:<ul className="divide-y divide-border">{page.items.map(item=><li key={item.id} className="space-y-2 py-3">
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>{new Date(item.created_at).toLocaleDateString("pt-AO",{timeZone:"Africa/Luanda"})}</span><span className="font-semibold">{labels[item.status]}</span></div>
        <p className="whitespace-pre-wrap break-words text-sm">{item.message}</p>
        {item.stale&&item.status==="pending"&&<p className="rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground">{staleProposalMessage(mode)}</p>}
        {item.response&&<p className="break-words text-sm text-muted-foreground">Resposta: {item.response}</p>}
        {mode==="manager"&&page.can_decide&&item.status==="pending"&&<>
          {decision?.id===item.id?<div className="space-y-2">
            <label className="block text-sm font-medium">{decision.value==="rejected"?"Motivo da recusa":"Observação (opcional)"}<textarea value={responseText} onChange={e=>setResponseText(e.target.value)} maxLength={1500} disabled={busy} className="mt-1 w-full rounded-xl border border-border bg-background p-2 text-base"/></label>
            <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||(decision.value==="rejected"&&responseText.trim().length<3)||(decision.value==="accepted"&&item.stale)} onClick={()=>void mutate({action:"decide",id:item.id,decision:decision.value,message:responseText.trim()},decision.value==="accepted"?{id:item.id,message:item.message}:undefined)} className="min-h-11 rounded-xl bg-klasse-gold px-3 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">Confirmar</button><button type="button" disabled={busy} onClick={()=>setDecision(null)} className="min-h-11 rounded-xl border border-border px-3 text-sm">Cancelar</button></div>
          </div>:<div className="flex flex-wrap gap-2"><button type="button" disabled={busy||item.stale} onClick={()=>{setDecision({id:item.id,value:"accepted"});setResponseText("");}} className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-border px-3 text-sm font-medium disabled:opacity-50"><Check className="h-4 w-4"/>Aceitar</button><button type="button" disabled={busy} onClick={()=>{setDecision({id:item.id,value:"rejected"});setResponseText("");}} className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-border px-3 text-sm font-medium"><X className="h-4 w-4"/>Recusar</button></div>}
        </>}
      </li>)}</ul>}
      <div className="flex flex-wrap gap-2">{cursor&&<button type="button" onClick={()=>setCursor(null)} disabled={busy} className="min-h-11 text-sm underline">Primeira página</button>}
        {page.has_more&&page.items.length>0&&<button type="button" onClick={()=>setCursor(page.items[page.items.length-1])} disabled={busy} className="min-h-11 text-sm underline">Ver anteriores</button>}
        <button type="button" onClick={reload} disabled={busy} className="min-h-11 text-sm underline">Actualizar</button></div>
    </>}
  </section>;
}
