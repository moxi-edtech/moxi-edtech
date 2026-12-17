"use client";
import { useRef,useState } from "react";
import {useMessageInbox} from "@/components/onboarding/useMessageInbox";
import {unreadLabel} from "@/lib/crm/message-inbox";
import { Send,RefreshCw,Check } from "lucide-react";
import CrmEmailHistory from "./CrmEmailHistory";
export default function SchoolMessages({id,onRead}:{id:string;onRead?:()=>void}){
 const [message,setMessage]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 const endpoint="/api/super-admin/onboarding/"+encodeURIComponent(id)+"/messages";
 const inbox=useMessageInbox(endpoint);
 const messages=inbox.data?.messages??[],status=inbox.data?.status??"",unread=inbox.data?.unread??0;
 return <section className="space-y-3 rounded-xl border border-border p-4">
  <div className="flex justify-between gap-2"><h3 className="font-semibold text-klasse-green">Mensagens da escola</h3><button type="button" disabled={busy} className="inline-flex items-center gap-2 text-sm" onClick={()=>void inbox.refresh(true)}><RefreshCw size={16}/>Actualizar</button></div>
  {(error||inbox.error)&&<p role="alert" className="text-sm text-red-600">{error||inbox.error}</p>}
  {unread>0&&<div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold">{unreadLabel(unread)}</span><button type="button" className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm" disabled={inbox.marking||!messages.some(m=>m.unread)} onClick={async()=>{if(await inbox.markRead())onRead?.();}}><Check size={16}/>Marcar como lidas</button></div>}
  {!messages.length&&!error&&<p className="text-sm text-muted-foreground">Ainda não há mensagens.</p>}
  <div className="max-h-80 space-y-2 overflow-y-auto">{messages.map(m=><article key={m.id} className={"rounded-xl border p-3 text-sm "+(m.unread?"border-klasse-gold/50 bg-klasse-gold/5":"border-border bg-card")}><div className="flex justify-between gap-2"><strong>{m.sender_type==="escola"?m.sender_name:"Equipa KLASSE"}{m.unread&&<span className="ml-2 text-xs font-semibold">Nova</span>}</strong><span className="text-xs text-muted-foreground">{m.created_at?new Date(m.created_at).toLocaleString("pt-AO"):""}</span></div><p className="whitespace-pre-wrap break-words">{m.message}</p></article>)}</div>
  {status&&status!=="cancelado"&&<form className="space-y-2" onSubmit={async e=>{e.preventDefault();if(lock.current||message.trim().length<2)return;lock.current=true;setBusy(true);setError("");try{const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message}),cache:"no-store"});const p=await r.json();if(!r.ok)throw Error(p.error);setMessage("");await inbox.refresh(true);}catch(e){setError(e instanceof Error?e.message:"Não foi possível enviar.");}finally{lock.current=false;setBusy(false);}}}><label className="block text-sm">Responder<textarea value={message} onChange={e=>setMessage(e.target.value)} disabled={busy} className="mt-1 block w-full rounded-xl border border-border bg-background p-3 text-sm focus:ring-4 focus:ring-klasse-gold/20" maxLength={4000} required/></label><button type="submit" disabled={busy||message.trim().length<2} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Send size={16}/>Enviar resposta</button></form>}
  <CrmEmailHistory key={id} id={id}/>
 </section>;
}
