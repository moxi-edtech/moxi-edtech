"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Paperclip, RefreshCw, Send, RotateCcw } from "lucide-react";
import { supportStatusLabels } from "@/lib/support/report-contract";
type Status=keyof typeof supportStatusLabels;
type Ticket={id:string;status:Status;revision:number};
type Message={id:string;side:"school"|"operator";kind:"reply"|"reopened"|"status";body:string;attachment_name:string|null;has_attachment:boolean;created_at:string};
const secondary="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50";
export default function SupportThread({side,school,reporter,report,onTicket}:{side:"school"|"operator";school?:string;reporter?:string;report:string;onTicket?:(ticket:Ticket)=>void}) {
  const endpoint=side==="school"?"/api/support/thread":"/api/super-admin/support/thread";
  const [ticket,setTicket]=useState<Ticket|null>(null);
  const [items,setItems]=useState<Message[]>([]);
  const [page,setPage]=useState(0);
  const [more,setMore]=useState(false);
  const [body,setBody]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [readFailed,setReadFailed]=useState(false);
  const id=useRef<string|null>(null);
  const lock=useRef(false);
  const sequence=useRef(0);
  const input=useRef<HTMLInputElement>(null);
  const callback=useRef(onTicket);callback.current=onTicket;
  const identity={school,reporter,report};
  const query=new URLSearchParams({report,...(school?{school}:{}),...(reporter?{reporter}:{})}).toString();
  const load=useCallback(async(signal?:AbortSignal)=>{
    const request=++sequence.current;
    try {
      const response=await fetch(endpoint+"?"+query+"&page="+page,{cache:"no-store",signal});
      const data=await response.json();
      if(!response.ok||!data.ok)throw Error();
      if(signal?.aborted||request!==sequence.current)return;
      setTicket(data.ticket);setItems(data.messages);setMore(data.more);callback.current?.(data.ticket);
      if(page===0) {
        const ack=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...(school?{school}:{}),...(reporter?{reporter}:{}),report,id:crypto.randomUUID(),revision:data.ticket.revision,action:"read",body:""}),signal});
        if(!signal?.aborted&&request===sequence.current){setReadFailed(!ack.ok);if(ack.ok)window.dispatchEvent(new Event("klasse:support-updated"));}
      }
    } catch {if(!signal?.aborted&&request===sequence.current)setError("Não foi possível actualizar a conversa.");}
    finally{if(!signal?.aborted&&request===sequence.current)setLoading(false);}
  },[endpoint,query,page,school,reporter,report]);
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setError("");void load(controller.signal);
    const timer=window.setInterval(()=>{if(!document.hidden&&!lock.current&&page===0)void load(controller.signal);},30000);
    return()=>{controller.abort();window.clearInterval(timer);};
  },[load,page]);
  async function send(action:"reply"|"reopen"){
    if(!ticket||lock.current||(!body.trim()&&!file))return;
    lock.current=true;setBusy(true);setError("");
    if(!id.current)id.current=crypto.randomUUID();
    const payload={...identity,id:id.current,revision:ticket.revision,action,body:body.trim()};
    try{
      let options:RequestInit={method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)};
      if(file&&action==="reply"){const form=new FormData();form.set("payload",JSON.stringify(payload));form.set("attachment",file);options={method:"POST",body:form};}
      const response=await fetch(endpoint,options);
      if(!response.ok){if(response.status===409){setError("O pedido foi actualizado. Reveja a conversa e tente novamente.");await load();return;}if(response.status===429){setError("Limite de mensagens atingido. Tente novamente mais tarde.");return;}throw Error();}
      id.current=null;setBody("");setFile(null);if(input.current)input.current.value="";
      if(page!==0)setPage(0);else await load();
      window.dispatchEvent(new Event("klasse:support-updated"));
    }catch{setError("Não foi possível enviar. Tente novamente.");}finally{lock.current=false;setBusy(false);}
  }
  const reopen=side==="school"&&ticket?.status==="resolved";
  const canReply=!!ticket&&ticket.status!=="resolved";
  return <section className="space-y-3 border-t border-border pt-4">
    <div className="flex items-center justify-between gap-2"><h3 className="font-sora text-sm font-semibold text-klasse-green">Conversa</h3><button type="button" className={secondary} onClick={()=>{setError("");void load();}} disabled={busy}><RefreshCw size={16}/>Actualizar</button></div>
    {ticket&&<p className="text-xs text-muted-foreground">{supportStatusLabels[ticket.status]}</p>}
    {readFailed&&<p className="text-xs text-muted-foreground">Não foi possível marcar como lido.</p>}
    {loading?<p role="status" className="text-sm">A carregar…</p>:items.length===0?<p className="text-sm text-muted-foreground">Ainda não há respostas.</p>:<div className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-border p-3">{items.map(m=><div key={m.id} className={"rounded-xl p-3 text-sm "+(m.kind==="status"?"bg-muted/50 text-muted-foreground":m.side===side?"ml-5 bg-klasse-gold/10":"mr-5 bg-muted")}><p className="text-xs font-medium">{m.kind==="status"?"Actualização":m.side==="operator"?"Equipa KLASSE":"Escola"} · {new Date(m.created_at).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</p><p className="mt-1 whitespace-pre-wrap break-words">{m.body}</p>{m.has_attachment&&<a href={endpoint+"?"+query+"&attachment="+encodeURIComponent(m.id)} download className="mt-2 inline-flex items-center gap-2 break-all text-sm font-medium underline"><Download size={16}/>{m.attachment_name??"Anexo"}</a>}</div>)}</div>}
    <div className="flex gap-2"><button type="button" className={secondary} disabled={page===0||busy} onClick={()=>setPage(p=>p-1)}>Mais recentes</button><button type="button" className={secondary} disabled={!more||busy} onClick={()=>setPage(p=>p+1)}>Mais antigas</button></div>
    {(canReply||reopen)&&<div className="grid gap-2">
      <label className="grid gap-1 text-sm font-medium">{reopen?"Porque pretende reabrir?":"Mensagem"}<textarea rows={3} maxLength={2000} disabled={busy} value={body} onChange={e=>{setBody(e.target.value);id.current=null;}} className="w-full rounded-xl border border-input bg-background p-3 focus:ring-4 focus:ring-klasse-gold/20" placeholder={reopen?"O problema persiste…":"Escreva uma mensagem"}/></label>
      {canReply&&<label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Paperclip size={16}/>Anexo (PDF, JPG ou PNG, até 3 MB)<input ref={input} type="file" accept="application/pdf,image/png,image/jpeg" disabled={busy} onChange={e=>{id.current=null;const f=e.target.files?.[0]??null;if(f&&f.size>3145728){setError("O anexo excede 3 MB.");setFile(null);e.target.value="";}else{setFile(f);setError("");}}}/></label>}
      <button type="button" disabled={busy||(!body.trim()&&(!file||reopen))} onClick={()=>void send(reopen?"reopen":"reply")} className="inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-3 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{reopen?<RotateCcw size={16}/>:<Send size={16}/>} {reopen?"Reabrir pedido":"Enviar mensagem"}</button>
    </div>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
