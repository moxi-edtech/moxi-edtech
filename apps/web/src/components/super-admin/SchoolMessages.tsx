"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { Send,RefreshCw } from "lucide-react";
type Message={id:string;sender_type:string;sender_name:string;message:string;created_at:string|null};
export default function SchoolMessages({id}:{id:string}){
 const [messages,setMessages]=useState<Message[]>([]);
 const [status,setStatus]=useState("");
 const [message,setMessage]=useState("");
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const version=useRef(0);
 const endpoint="/api/super-admin/onboarding/"+encodeURIComponent(id)+"/messages";
 const load=useCallback(async(signal?:AbortSignal)=>{
  const v=++version.current;
  try{const res=await fetch(endpoint,{cache:"no-store",signal});const data=await res.json();if(signal?.aborted||v!==version.current)return;
  if(!res.ok)throw Error(data.error??"Não foi possível carregar.");setMessages(data.messages);setStatus(data.status);setError("");}
  catch(e){if(!signal?.aborted&&v===version.current){setMessages([]);setStatus("");setError(e instanceof Error?e.message:"Não foi possível carregar.");}}
 },[endpoint]);
 useEffect(()=>{setMessages([]);setStatus("");setMessage("");const ctrl=new AbortController();void load(ctrl.signal);return()=>ctrl.abort();},[load]);
 return <section className="space-y-3 rounded-xl border border-border p-4">
  <div className="flex justify-between gap-2"><h3 className="font-semibold text-klasse-green">Mensagens da escola</h3><button type="button" disabled={busy} className="inline-flex items-center gap-2 text-sm" onClick={()=>void load()}><RefreshCw size={16}/>Actualizar</button></div>
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
  {!messages.length&&!error&&<p className="text-sm text-muted-foreground">Ainda não há mensagens.</p>}
  <div className="max-h-80 space-y-2 overflow-y-auto">{messages.map(m=><article key={m.id} className="rounded-xl border border-border bg-card p-3 text-sm"><div className="flex justify-between gap-2"><strong>{m.sender_type==="escola"?m.sender_name:"Equipa KLASSE"}</strong><span className="text-xs text-muted-foreground">{m.created_at?new Date(m.created_at).toLocaleString("pt-AO"):""}</span></div><p className="whitespace-pre-wrap break-words">{m.message}</p></article>)}</div>
  {status&&status!=="cancelado"&&<form className="space-y-2" onSubmit={async e=>{e.preventDefault();if(lock.current||message.trim().length<2)return;lock.current=true;setBusy(true);setError("");try{const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message}),cache:"no-store"});const p=await r.json();if(!r.ok)throw Error(p.error);setMessage("");await load();}catch(e){setError(e instanceof Error?e.message:"Não foi possível enviar.");}finally{lock.current=false;setBusy(false);}}}><label className="block text-sm">Responder<textarea value={message} onChange={e=>setMessage(e.target.value)} disabled={busy} className="mt-1 block w-full rounded-xl border border-border bg-background p-3 text-sm focus:ring-4 focus:ring-klasse-gold/20" maxLength={4000} required/></label><button type="submit" disabled={busy||message.trim().length<2} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Send size={16}/>Enviar resposta</button></form>}
 </section>;
}
