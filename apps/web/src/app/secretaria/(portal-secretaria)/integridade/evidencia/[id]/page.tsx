"use client";
import { useParams } from "next/navigation";
import { useEffect,useState } from "react";
import { Check,Loader2 } from "lucide-react";
type Item={id:string;kind:"identity"|"academic";status:"requested"|"received";processes:(string|null)[];response:string|null;document_reference:string|null};
export default function EvidencePage(){
 const params=useParams<{id:string}>();
 const id=params?.id;
 const [item,setItem]=useState<Item|null>(null),[loading,setLoading]=useState(true),[sending,setSending]=useState(false),[error,setError]=useState(""),[response,setResponse]=useState(""),[reference,setReference]=useState("");
 useEffect(()=>{
  if(!id){setLoading(false);setItem(null);return;}
  const abort=new AbortController();setLoading(true);setItem(null);setError("");setResponse("");setReference("");
  void fetch("/api/secretaria/integridade/evidencia?id="+encodeURIComponent(id),{cache:"no-store",signal:abort.signal}).then(async r=>{
   const data=await r.json();if(!r.ok||!data.ok)throw new Error(data.error??"Pedido indisponível.");
   if(!abort.signal.aborted){setItem(data.item);setResponse(data.item.response??"");setReference(data.item.document_reference??"");}
  }).catch(e=>{if(!abort.signal.aborted)setError(e instanceof Error?e.message:"Pedido indisponível.");}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
  return()=>abort.abort();
 },[id]);
 async function submit(e:React.FormEvent){e.preventDefault();if(!id||sending||!item||item.status==="received")return;setSending(true);setError("");
  try{const r=await fetch("/api/secretaria/integridade/evidencia",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,response,documentReference:reference})});const data=await r.json();if(!r.ok||!data.ok)throw new Error(data.error??"Não foi possível enviar.");setItem(v=>v?{...v,status:"received"}:v);}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível enviar.");}finally{setSending(false);}
 }
 return <main className="mx-auto max-w-xl space-y-4 px-4 py-6"><h1 className="text-xl font-semibold text-klasse-green">Confirmação de dados</h1>
 {loading?<div role="status" className="flex items-center gap-2 text-sm"><Loader2 size={16} className="animate-spin"/> A carregar</div>:null}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 {item?.status==="received"?<div role="status" className="flex items-center gap-2 rounded-xl border border-border bg-card p-4"><Check size={18} className="text-klasse-green"/> Confirmação recebida pelo KLASSE.</div>:item&&<form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-card p-4">
 <p className="text-sm font-medium">Processos: {item.processes.filter(Boolean).join(" · ")}</p>
 <p className="text-sm">{item.kind==="identity"?"Confirme se os processos correspondem à mesma pessoa, com base no documento oficial.":"Confirme quais são as notas constantes da pauta original homologada."}</p>
 <label className="block space-y-1 text-sm"><span>Confirmação</span><textarea required minLength={5} maxLength={2000} rows={4} value={response} onChange={e=>setResponse(e.target.value)} className="w-full rounded-xl border border-border bg-background p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
 <label className="block space-y-1 text-sm"><span>Referência do documento ou da pauta</span><input required minLength={3} maxLength={300} value={reference} onChange={e=>setReference(e.target.value)} className="w-full rounded-xl border border-border bg-background p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
 <button type="submit" disabled={sending} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{sending?<Loader2 size={16} className="animate-spin"/>:<Check size={16}/>} Enviar confirmação</button></form>}</main>;
}
